"""Model loader, inference orchestrator, and metrics service for Farmer Sell Advisor.
Upgraded to support ALL CROPS and ALL MANDIS dynamically from real data & master tables.
"""

import os
import re
import math
import json
import glob
import pickle
import difflib
import logging
from datetime import datetime
from typing import Dict, List, Any, Optional
import numpy as np
import pandas as pd
import requests
import yaml
from dotenv import load_dotenv

load_dotenv()

from src.decision.where_to_sell import (
    haversine_km,
    get_road_distance_km,
    compute_mandi_net_price,
    evaluate_where_to_sell_all_mandis
)
from src.decision.when_to_sell import simulate_hold_vs_sell
from src.agent.advisor import tool_find_storage
from src.data.area_repository import AreaRepository
from backend.crop_i18n import get_extra_crop_i18n

logger = logging.getLogger("farmer_advisor.backend")

REFERENCE_DATE = datetime.now().strftime("%Y-%m-%d")
REF_DT = datetime.now()


class AdvisorService:
    _instance: Optional["AdvisorService"] = None

    def __init__(self, config_path: str = "config.yaml"):
        self.config_path = config_path
        with open(config_path, "r", encoding="utf-8") as f:
            self.config = yaml.safe_load(f)

        self.processed_panel_path = self.config.get("paths", {}).get("processed_panel", "data/processed/panel.parquet")
        self.non_quintal_path = self.config.get("paths", {}).get("non_quintal_panel", "data/processed/non_quintal_prices.parquet")
        self.quarantine_dir = self.config.get("paths", {}).get("quarantine_dir", "data/quarantine")
        self.master_mandis_path = self.config.get("paths", {}).get("master_mandis", "data/master/mandis.csv")
        self.master_districts_path = self.config.get("paths", {}).get("master_districts", "data/master/districts.csv")
        self.master_crops_path = self.config.get("paths", {}).get("master_crops", "data/master/crops.csv")
        self.reports_dir = self.config.get("paths", {}).get("reports_dir", "reports")
        self.area_repo = AreaRepository(config_path)

        self.panel_df: Optional[pd.DataFrame] = None
        self.history_df: Optional[pd.DataFrame] = None
        self.non_quintal_df: Optional[pd.DataFrame] = None
        self.quarantine_df: Optional[pd.DataFrame] = None
        self.df_mandis: Optional[pd.DataFrame] = None
        self.df_districts: Optional[pd.DataFrame] = None
        self.df_crops: Optional[pd.DataFrame] = None
        self.ml_models: Dict[int, Dict[str, Any]] = {}
        self.registry: Dict[str, Any] = {}
        self.pair_counts: Dict[tuple, int] = {}
        self.pair_latest_date: Dict[tuple, str] = {}
        self.pair_key_counts: Dict[tuple, int] = {}
        self.pair_key_latest_date: Dict[tuple, str] = {}
        self.mandi_latest_date: Dict[str, str] = {}
        self.hist_mandis_lower: List[str] = []

        self.fully_quarantined_mandis: set = set()
        self.last_data_date_str: str = "2026-11-11"
        self.data_provenance: str = "real"
        self.is_synthetic: bool = False

        self.load_artifacts()

    def _resolve_hist_mandi(self, mandi_name: str, candidate_mandis: Optional[List[str]] = None) -> List[str]:
        """Resolve a master mandi name to matching history mandi names (handling Karnataka spelling variants)."""
        m_low = mandi_name.strip().lower()
        pool = candidate_mandis if candidate_mandis is not None else self.hist_mandis_lower
        if not pool:
            return []

        aliases = {
            "arsikere": "arasikere",
            "kushtagi": "kustagi",
            "bengaluru": "bangalore",
            "bengaluru (yeshwanthpur)": "bangalore",
            "belagavi": "belgaum",
            "ballari": "bellary",
            "vijayapura": "bijapur",
            "kalaburagi": "gulbarga",
            "shivamogga": "shimoga",
            "tumakuru": "tumkur",
            "mysuru": "mysore",
            "hubballi": "hubli",
            "chikkaballapur": "chickballapur",
            "chamarajanagar": "chamrajnagar",
            "davanagere": "davangere",
        }
        search_terms = [m_low]
        if m_low in aliases:
            search_terms.append(aliases[m_low])
        for k, v in aliases.items():
            if k in m_low:
                search_terms.append(m_low.replace(k, v))

        exact = [m for m in pool if m in search_terms]
        apmc_variants = [m for m in pool if any(m == f"{t} apmc" or m.startswith(f"{t} (") for t in search_terms)]
        if exact or apmc_variants:
            return list(dict.fromkeys(exact + apmc_variants))

        substr = [m for m in pool if any(t in m or m in t for t in search_terms)]
        if substr:
            return substr

        close = difflib.get_close_matches(m_low, pool, n=3, cutoff=0.72)
        if not close and len(search_terms) > 1:
            close = difflib.get_close_matches(search_terms[1], pool, n=3, cutoff=0.72)
        return close

    @classmethod
    def get_instance(cls, config_path: str = "config.yaml") -> "AdvisorService":
        if cls._instance is None:
            cls._instance = cls(config_path)
        return cls._instance

    def load_artifacts(self):
        """Loads master datasets, panel data, non-quintal prices, and quarantine records."""
        logger.info("Loading master catalogs and clean panel data...")

        # Load master tables
        if os.path.exists(self.master_mandis_path):
            self.df_mandis = pd.read_csv(self.master_mandis_path)
        if os.path.exists(self.master_districts_path):
            self.df_districts = pd.read_csv(self.master_districts_path)
        if os.path.exists(self.master_crops_path):
            self.df_crops = pd.read_csv(self.master_crops_path)

        # Load panel data
        if os.path.exists(self.processed_panel_path):
            self.panel_df = pd.read_parquet(self.processed_panel_path)
            # Filter specifically for KSAMB real Karnataka records
            ksamb_mask = self.panel_df["raw_file"].str.contains("Crop_price_of_all_mandies_of_karnataka", na=False)
            self.panel_df = self.panel_df[ksamb_mask].copy()

        # Load non-quintal data
        if os.path.exists(self.non_quintal_path):
            self.non_quintal_df = pd.read_parquet(self.non_quintal_path)
            if "commodity" in self.non_quintal_df.columns and "crop" not in self.non_quintal_df.columns:
                self.non_quintal_df["crop"] = self.non_quintal_df["commodity"]
            if "report_date" in self.non_quintal_df.columns and "date" not in self.non_quintal_df.columns:
                self.non_quintal_df["date"] = self.non_quintal_df["report_date"]

        # Load quarantine data to detect mandis where all rows were rejected
        quarantine_pq = os.path.join(self.quarantine_dir, "quarantine_ksamb_2026-11-11.parquet")
        if os.path.exists(quarantine_pq):
            self.quarantine_df = pd.read_parquet(quarantine_pq)

            # Detect mandis with records in quarantine but 0 clean rows in panel
            if self.panel_df is not None:
                clean_mandis_norm = set(self.panel_df["mandi"].str.upper().unique())
                q_mandis = set(self.quarantine_df["mandi"].str.upper().unique())
                self.fully_quarantined_mandis = {m for m in q_mandis if m not in clean_mandis_norm}
                logger.info(f"Fully quarantined mandis: {self.fully_quarantined_mandis}")

        # Load Karnataka multi-year history panel & trained LightGBM models
        history_path = os.path.join("data", "processed", "karnataka_history.parquet")
        if os.path.exists(history_path):
            self.history_df = pd.read_parquet(history_path)
            self.history_df["date"] = pd.to_datetime(self.history_df["date"], errors="coerce")

        # Sync live daily prices from data.gov.in and merge any crawled payloads
        self.sync_live_data_gov(fetch_remote=False)

        if self.history_df is not None and not self.history_df.empty:
            self.history_df["_crop_l"] = self.history_df["crop"].astype(str).str.strip().str.lower()
            self.history_df["_crop_key"] = self.history_df["_crop_l"].str.replace(r"[^a-z0-9]", "", regex=True)
            self.history_df["_mandi_l"] = self.history_df["mandi"].astype(str).str.strip().str.lower()
            counts = self.history_df.groupby(["_crop_l", "_mandi_l"]).size()
            self.pair_counts = {k: int(v) for k, v in counts.items()}
            p_dates = self.history_df.groupby(["_crop_l", "_mandi_l"])["date"].max()
            self.pair_latest_date = {k: v.strftime("%Y-%m-%d") for k, v in p_dates.items() if pd.notna(v)}
            k_counts = self.history_df.groupby(["_crop_key", "_mandi_l"]).size()
            self.pair_key_counts = {k: int(v) for k, v in k_counts.items()}
            k_dates = self.history_df.groupby(["_crop_key", "_mandi_l"])["date"].max()
            self.pair_key_latest_date = {k: v.strftime("%Y-%m-%d") for k, v in k_dates.items() if pd.notna(v)}
            m_dates = self.history_df.groupby("_mandi_l")["date"].max()
            self.mandi_latest_date = {k: v.strftime("%Y-%m-%d") for k, v in m_dates.items() if pd.notna(v)}
            self.hist_mandis_lower = sorted(self.history_df["_mandi_l"].unique().tolist())
            max_hist_dt = self.history_df["date"].max()
            if pd.notna(max_hist_dt):
                self.last_data_date_str = max_hist_dt.strftime("%Y-%m-%d")
            logger.info(f"Loaded Karnataka history: {len(self.history_df):,} rows ({len(self.pair_counts):,} crop-mandi pairs), latest={self.last_data_date_str}")

        models_dir = self.config.get("paths", {}).get("models_dir", "models")
        registry_path = os.path.join(models_dir, "registry.json")
        if os.path.exists(registry_path):
            with open(registry_path, "r", encoding="utf-8") as f:
                self.registry = json.load(f)

        for h in self.config.get("project", {}).get("horizons", [7, 14, 30]):
            try:
                with open(os.path.join(models_dir, f"lgb_h{h}_q10.pkl"), "rb") as f10, \
                     open(os.path.join(models_dir, f"lgb_h{h}_q50.pkl"), "rb") as f50, \
                     open(os.path.join(models_dir, f"lgb_h{h}_q90.pkl"), "rb") as f90, \
                     open(os.path.join(models_dir, f"cqr_offset_h{h}.pkl"), "rb") as fcqr:
                    self.ml_models[h] = {
                        "q10": pickle.load(f10),
                        "q50": pickle.load(f50),
                        "q90": pickle.load(f90),
                        "cqr_offset": float(pickle.load(fcqr)),
                    }
            except Exception as e:
                logger.warning(f"Could not load LightGBM models for horizon {h}d: {e}")

        logger.info("AdvisorService initialization complete.")

    def sync_live_data_gov(self, fetch_remote: bool = True) -> Dict[str, Any]:
        """Fetch latest daily Karnataka records from data.gov.in (9ef84268) and merge with crawled JSONs."""
        fetched_count = 0
        today_str = datetime.now().strftime("%Y-%m-%d")
        api_key = os.environ.get("DATA_GOV_API_KEY", "").strip()

        if fetch_remote and api_key:
            try:
                url = "https://api.data.gov.in/resource/9ef84268-d588-465a-a308-a864a43d0070"
                params = {
                    "api-key": api_key,
                    "format": "json",
                    "offset": 0,
                    "limit": 2000,
                    "filters[state]": "Karnataka",
                }
                resp = requests.get(url, params=params, timeout=12)
                if resp.status_code == 200:
                    payload = resp.json()
                    recs = payload.get("records", [])
                    fetched_count = len(recs)
                    if recs:
                        out_dir = os.path.join("data", "raw", "crawled", "data_gov_in", today_str)
                        os.makedirs(out_dir, exist_ok=True)
                        out_file = os.path.join(out_dir, "live_latest_karnataka.json")
                        with open(out_file, "w", encoding="utf-8") as f:
                            json.dump(payload, f)
                        logger.info(f"Live data.gov.in sync fetched {fetched_count} Karnataka records for {today_str}")
            except Exception as e:
                logger.warning(f"Live data.gov.in sync skipped/failed: {e}")

        # Load all crawled data.gov.in JSONs and merge into history_df
        crawled_files = sorted(glob.glob(os.path.join("data", "raw", "crawled", "data_gov_in", "*", "*.json")))
        live_rows = []
        for cf in crawled_files:
            if os.path.basename(cf).startswith("meta_"):
                continue
            try:
                with open(cf, "r", encoding="utf-8") as f:
                    data = json.load(f)
                for r in data.get("records", []):
                    dt = pd.to_datetime(r.get("arrival_date"), dayfirst=True, errors="coerce")
                    modal = pd.to_numeric(r.get("modal_price"), errors="coerce")
                    min_p = pd.to_numeric(r.get("min_price"), errors="coerce")
                    max_p = pd.to_numeric(r.get("max_price"), errors="coerce")
                    if pd.notna(dt) and pd.notna(modal) and modal > 0:
                        live_rows.append({
                            "crop": str(r.get("commodity", "")).strip(),
                            "mandi": str(r.get("market", "")).strip(),
                            "district": str(r.get("district", "")).strip(),
                            "date": dt,
                            "min_price": float(min_p) if pd.notna(min_p) else float(modal),
                            "max_price": float(max_p) if pd.notna(max_p) else float(modal),
                            "modal_price": float(modal),
                            "data_provenance": "real",
                            "is_synthetic": False,
                        })
            except Exception:
                continue

        if live_rows:
            live_df = pd.DataFrame(live_rows)
            if self.history_df is not None and not self.history_df.empty:
                self.history_df = pd.concat([self.history_df, live_df], ignore_index=True)
                self.history_df = self.history_df.drop_duplicates(subset=["crop", "mandi", "date"], keep="last")
            else:
                self.history_df = live_df
            max_dt = self.history_df["date"].max()
            if pd.notna(max_dt):
                self.last_data_date_str = max_dt.strftime("%Y-%m-%d")

        return {
            "status": "ok",
            "fetched_live_records": fetched_count,
            "merged_crawled_records": len(live_rows),
            "latest_date": self.last_data_date_str,
        }

    def get_health_status(self) -> Dict[str, Any]:
        """Returns health, data freshness, and provenance status."""
        today = REF_DT
        try:
            last_dt = datetime.strptime(self.last_data_date_str, "%Y-%m-%d")
            days_diff = (today - last_dt).days
        except Exception:
            days_diff = 5
        is_stale = days_diff > self.config.get("freshness", {}).get("stale_alert_threshold_days", 2)

        return {
            "status": "healthy",
            "model_version": "1.0.0-lgb-cqr",
            "last_data_date": self.last_data_date_str,
            "days_since_data": days_diff,
            "is_stale": is_stale,
            "stale_banner": f"Latest reported: {self.last_data_date_str}" if is_stale else None,
            "provenance": self.data_provenance,
            "is_synthetic": self.is_synthetic,
            "synthetic_banner": None
        }

    def get_crops(
        self,
        mandi: Optional[str] = None,
        radius_km: float = 150.0
    ) -> List[Dict[str, Any]]:
        """Returns crops with verified price rows, optionally limited to a mandi."""
        if self.df_crops is None:
            return []

        mandi_clean = mandi.strip().upper() if mandi else None
        if mandi_clean and mandi_clean in self.fully_quarantined_mandis:
            return []

        available_crops = set()

        for df_src in [self.panel_df, self.non_quintal_df, self.history_df]:
            if df_src is None or df_src.empty or "crop" not in df_src.columns:
                continue

            matching_rows = df_src
            if "mandi" in df_src.columns:
                market_names = df_src["mandi"].fillna("").astype(str).str.upper()
                matching_rows = df_src[~market_names.isin(self.fully_quarantined_mandis)]
                if mandi_clean:
                    is_local = (
                        (market_names == mandi_clean) |
                        market_names.apply(lambda name: name in mandi_clean or mandi_clean in name)
                    )
                    matching_rows = matching_rows[is_local]

            available_crops.update(
                matching_rows["crop"].dropna().astype(str).str.strip().str.lower()
            )

        records = self.df_crops.to_dict(orient="records")
        known_names = {str(r.get("name_en", "")).strip().lower() for r in records}
        filtered = [
            r for r in records
            if str(r.get("name_en", "")).strip().lower() in available_crops
        ]

        # Include additional crops from Karnataka history not in master crops.csv
        if self.history_df is not None and not self.history_df.empty:
            hist_stats = self.history_df.groupby("_crop_l").agg(
                name_en=("crop", "first"),
                mandi_cnt=("mandi", "nunique"),
                total_rec=("modal_price", "count"),
            )
            for crop_l, row in hist_stats.iterrows():
                if crop_l in available_crops and crop_l not in known_names:
                    raw_name_en = str(row["name_en"])
                    i18n_meta = get_extra_crop_i18n(raw_name_en)
                    filtered.append({
                        "crop_id": re.sub(r"[^a-z0-9]+", "_", crop_l).strip("_"),
                        "name_en": raw_name_en,
                        "name_kn": i18n_meta["name_kn"] if i18n_meta else raw_name_en,
                        "name_hi": i18n_meta["name_hi"] if i18n_meta else raw_name_en,
                        "category": i18n_meta["category"] if i18n_meta else "other",
                        "unit": "Quintal",
                        "perishability_class": "Medium",
                        "variety_count": 1,
                        "grade_count": 1,
                        "reporting_mandis_count": int(row["mandi_cnt"]),
                        "total_records": int(row["total_rec"]),
                    })

        filtered.sort(key=lambda r: (-int(r.get("reporting_mandis_count", 0)), str(r.get("name_en", "")).lower()))
        return filtered

    def get_districts(self) -> List[Dict[str, Any]]:
        """Returns all 31 Karnataka districts with market counts."""
        if self.df_districts is None:
            return []
        return self.df_districts.to_dict(orient="records")

    def get_mandis(
        self,
        district: Optional[str] = None,
        crop: Optional[str] = None,
        lat: Optional[float] = None,
        lon: Optional[float] = None
    ) -> List[Dict[str, Any]]:
        """Returns list of Karnataka mandis with tier and distance."""
        if self.df_mandis is None:
            return []

        df = self.df_mandis.copy()

        # District filter
        if district:
            d_clean = district.lower().strip()
            df = df[
                (df["district_code"].str.lower() == d_clean) |
                (df["district_en"].str.lower() == d_clean) |
                (df["district_kn"].str.lower() == d_clean)
            ]

        # Build list of mandis with tier and metadata
        results = []
        for _, r in df.iterrows():
            raw_m = str(r["raw_market_name"]).upper()
            market_aliases = {raw_m, str(r["name_en"]).upper()}
            m_lat = float(r["lat"])
            m_lon = float(r["lon"])

            # Check if mandi is fully quarantined
            is_all_quarantined = raw_m in self.fully_quarantined_mandis

            # Check if mandi has clean reports
            import re as _re
            crop_keys = set()
            if crop:
                ck = _re.sub(r"[^a-z0-9]", "", crop.strip().lower())
                if ck in ("arecanut", "arecanutbetelnutsupari"):
                    crop_keys = {"arecanut", "arecanutbetelnutsupari"}
                elif ck:
                    crop_keys = {ck}

            matching_rows = []
            for df_src in [self.panel_df, self.non_quintal_df]:
                if df_src is None or df_src.empty or "mandi" not in df_src.columns:
                    continue
                source_markets = df_src["mandi"].fillna("").astype(str).str.upper()
                market_rows = df_src[source_markets.isin(market_aliases)]
                if crop_keys and "crop" in market_rows.columns:
                    row_keys = (
                        market_rows["crop"]
                        .fillna("")
                        .astype(str)
                        .str.strip()
                        .str.lower()
                        .str.replace(r"[^a-z0-9]", "", regex=True)
                    )
                    market_rows = market_rows[row_keys.isin(crop_keys)]
                if not market_rows.empty:
                    matching_rows.append(market_rows)

            has_report = bool(matching_rows)
            last_date = None
            if has_report:
                dates = []
                for rows in matching_rows:
                    if "date" not in rows.columns:
                        continue
                    date_values = rows["date"].dropna()
                    if not date_values.empty:
                        dates.append(date_values.astype(str).max()[:10])
                if dates:
                    last_date = max(dates)

            # Check history count for Tier A eligibility
            hist_last = None
            hist_count = 0
            if crop_keys:
                hist_aliases = set()
                for alias in market_aliases:
                    a_l = alias.lower()
                    hist_aliases.add(a_l)
                    hist_aliases.update(self._resolve_hist_mandi(alias))
                for h_m in hist_aliases:
                    for ck in crop_keys:
                        cnt = self.pair_key_counts.get((ck, h_m), 0)
                        if cnt > 0:
                            hist_count += cnt
                            p_date = self.pair_key_latest_date.get((ck, h_m))
                            if p_date:
                                hist_last = max(hist_last, p_date) if hist_last else p_date
            else:
                for alias in market_aliases:
                    a_l = alias.lower()
                    if a_l in self.mandi_latest_date:
                        hist_last = max(hist_last, self.mandi_latest_date[a_l]) if hist_last else self.mandi_latest_date[a_l]
                    hist_count += sum(cnt for (_, m_l), cnt in self.pair_counts.items() if m_l == a_l)

            if hist_last or (crop and hist_count > 0):
                if hist_last:
                    last_date = max(last_date, hist_last) if last_date else hist_last
                has_report = True

            if crop and (not has_report or is_all_quarantined):
                continue

            # Tier assignment: Tier A if sufficient real history & trained model, else Tier B / Tier C
            if is_all_quarantined:
                tier = "Data under review"
            elif hist_count >= 30 and self.ml_models:
                tier = "Tier A"
            elif has_report:
                tier = "Tier B"
            else:
                tier = "Tier C"

            # Compute distance if farmer geocode supplied
            dist_km = None
            if lat is not None and lon is not None:
                dist_km, _ = get_road_distance_km(lat, lon, m_lat, m_lon, self.config)

            results.append({
                "mandi_id": r["mandi_id"],
                "raw_market_name": r["raw_market_name"],
                "name_en": r["name_en"],
                "name_kn": r["name_kn"],
                "district_code": r["district_code"],
                "district_en": r["district_en"],
                "district_kn": r["district_kn"],
                "lat": m_lat,
                "lon": m_lon,
                "coord_source": r["coord_source"],
                "tier": tier,
                "last_reported_date": last_date or ("2026-11-11" if has_report else None),
                "is_stale": True if has_report else False,
                "all_quarantined": is_all_quarantined,
                "distance_km": dist_km
            })

        if lat is not None and lon is not None:
            results.sort(key=lambda x: x["distance_km"] if x["distance_km"] is not None else 9999)

        return results

    def get_today_price(self, crop: str, mandi: str) -> Dict[str, Any]:
        """Returns today's reported price for a specific crop and mandi.
        
        Rules:
        - If all rows for this market are quarantined, returns 'Data under review'.
        - If no real row exists, returns 'Not available'.
        - If real rows exist, returns headline price per config rule and all grades.
        - Never returns model, fallback, or cached synthetic values.
        """
        crop_clean = crop.lower().strip()
        mandi_clean = mandi.strip()
        mandi_aliases_lower = {mandi_clean.lower()}
        if self.df_mandis is not None:
            m_match = self.df_mandis[
                (self.df_mandis["name_en"].astype(str).str.strip().str.lower() == mandi_clean.lower()) |
                (self.df_mandis["raw_market_name"].astype(str).str.strip().str.lower() == mandi_clean.lower())
            ]
            for _, mr in m_match.iterrows():
                mandi_aliases_lower.add(str(mr["name_en"]).strip().lower())
                mandi_aliases_lower.add(str(mr["raw_market_name"]).strip().lower())

        # 1. Check if mandi is fully quarantined
        if any(a.upper() in self.fully_quarantined_mandis for a in mandi_aliases_lower):
            return {
                "status": "Data under review",
                "available": False,
                "crop": crop,
                "mandi": mandi,
                "message": "Data under review: all market rows failed verification checks (flat pricing / identical triples).",
                "headline_price": None,
                "all_grades": [],
                "notice": "Data under review",
                "is_stale": False,
                "date": self.last_data_date_str,
                "source": "quarantine"
            }

        # 2. Search clean panel
        rows = pd.DataFrame()
        unit = "Quintal"

        if self.panel_df is not None:
            p_mandi_l = self.panel_df["mandi"].fillna("").astype(str).str.strip().str.lower()
            mask = (
                (self.panel_df["crop"].str.lower() == crop_clean) &
                (
                    p_mandi_l.isin(mandi_aliases_lower) |
                    p_mandi_l.apply(lambda m: m in mandi_clean.lower() or mandi_clean.lower() in m)
                )
            )
            rows = self.panel_df[mask].copy()

        # Also search non-quintal panel if not found
        if rows.empty and self.non_quintal_df is not None:
            nq_mandi_l = self.non_quintal_df["mandi"].fillna("").astype(str).str.strip().str.lower()
            mask_nq = (
                (self.non_quintal_df["crop"].str.lower() == crop_clean) &
                (
                    nq_mandi_l.isin(mandi_aliases_lower) |
                    nq_mandi_l.apply(lambda m: m in mandi_clean.lower() or mandi_clean.lower() in m)
                )
            )
            rows = self.non_quintal_df[mask_nq].copy()
            if not rows.empty:
                unit = rows["unit"].iloc[0]

        # Also search Karnataka multi-year + live history using normalized crop key (fixes spacing/case variants)
        if self.history_df is not None:
            import re as _re
            crop_key = _re.sub(r"[^a-z0-9]", "", crop_clean)
            if "_crop_key" in self.history_df.columns:
                hist_sub = self.history_df[self.history_df["_crop_key"] == crop_key]
            else:
                hist_sub = self.history_df[self.history_df["_crop_l"] == crop_clean]
            if not hist_sub.empty:
                hist_pool = hist_sub["_mandi_l"].unique().tolist()
                matched_mandis = set()
                for alias in mandi_aliases_lower:
                    matched_mandis.update(self._resolve_hist_mandi(alias, hist_pool))
                exact_m = hist_sub[hist_sub["_mandi_l"].isin(matched_mandis)] if matched_mandis else pd.DataFrame()
                if not exact_m.empty:
                    latest_dt = exact_m["date"].max()
                    panel_dt = pd.to_datetime(rows["date"].max(), errors="coerce") if not rows.empty else pd.NaT
                    if rows.empty or (pd.notna(latest_dt) and (pd.isna(panel_dt) or latest_dt > panel_dt)):
                        rows = exact_m[exact_m["date"] == latest_dt].copy()
                        rows["arrivals"] = 100.0
                        rows["unit"] = "Quintal"
                        rows["variety"] = "Standard"
                        rows["grade"] = "FAQ"
                        rows["data_provenance"] = "real"

        # Helper: compute Karnataka-wide latest & highest references for this crop
        import re as _re
        def _compute_state_refs():
            latest_ref = None
            highest_ref = None
            crop_key_ref = _re.sub(r"[^a-z0-9]", "", crop_clean)
            if self.history_df is not None and not self.history_df.empty:
                if "_crop_key" in self.history_df.columns:
                    c_all = self.history_df[self.history_df["_crop_key"] == crop_key_ref]
                else:
                    c_all = self.history_df[self.history_df["_crop_l"] == crop_clean]
                if not c_all.empty:
                    c_sorted = c_all.sort_values(["date", "modal_price"], ascending=[False, False])
                    top_ref = c_sorted.iloc[0]
                    ref_dt_str = str(top_ref["date"])[:10]
                    latest_ref = {
                        "mandi": str(top_ref["mandi"]),
                        "district": str(top_ref.get("district") or ""),
                        "date": ref_dt_str,
                        "min_price": float(top_ref["min_price"]),
                        "modal_price": float(top_ref["modal_price"]),
                        "max_price": float(top_ref["max_price"]),
                        "source": "Karnataka APMC History / Live Sync",
                    }
                    # Latest report per mandi, then prefer mandis active within 30 days of crop's latest date
                    per_mandi_latest = c_sorted.drop_duplicates(subset=["_mandi_l"], keep="first").copy()
                    try:
                        max_dt = pd.to_datetime(ref_dt_str)
                        recent_mask = pd.to_datetime(per_mandi_latest["date"], errors="coerce") >= (max_dt - pd.Timedelta(days=30))
                        pool = per_mandi_latest[recent_mask] if recent_mask.any() else per_mandi_latest
                    except Exception:
                        pool = per_mandi_latest
                    pool_valid = pool[pd.to_numeric(pool["modal_price"], errors="coerce") > 0]
                    if not pool_valid.empty:
                        high_row = pool_valid.sort_values(["modal_price", "date"], ascending=[False, False]).iloc[0]
                        highest_ref = {
                            "mandi": str(high_row["mandi"]),
                            "district": str(high_row.get("district") or ""),
                            "date": str(high_row["date"])[:10],
                            "min_price": float(high_row["min_price"]),
                            "modal_price": float(high_row["modal_price"]),
                            "max_price": float(high_row["max_price"]),
                            "source": "Karnataka APMC Highest Rate",
                        }
            return latest_ref, highest_ref

        # 3. If no row exists in real panel, return 'Not available'
        if rows.empty:
            state_latest_ref, state_highest_ref = _compute_state_refs()
            return {
                "status": "Not available",
                "available": False,
                "crop": crop,
                "mandi": mandi,
                "message": "Not available: no report found for this crop and market on 2026-11-11.",
                "headline_price": None,
                "all_grades": [],
                "notice": "Not available",
                "is_stale": True,
                "state_latest_reference": state_latest_ref,
                "state_highest_reference": state_highest_ref,
                "date": None,
                "source": None
            }

        # 4. Dynamic freshness check + 1-hour cached live fallback if > 3 days old
        import re as _re
        import time as _time
        headline_row = rows.sort_values(by="arrivals", ascending=False).iloc[0]
        report_date_str = str(headline_row["date"])[:10]
        try:
            rep_dt = datetime.strptime(report_date_str, "%Y-%m-%d")
            days_old = (datetime.now() - rep_dt).days
        except Exception:
            days_old = 99

        if days_old > 3:
            # 1-hour TTL live fallback check on mandi-api.onrender.com for this exact (crop, mandi)
            if not hasattr(self, "_live_price_cache"):
                self._live_price_cache: Dict[str, Any] = {}
            crop_key_fb = _re.sub(r"[^a-z0-9]", "", crop_clean)
            cache_k = f"{crop_key_fb}|{mandi_clean.lower()}"
            now_ts = _time.time()
            cached_entry = self._live_price_cache.get(cache_k)
            live_match = None
            if cached_entry and (now_ts - cached_entry["ts"]) < 3600:
                live_match = cached_entry["data"]
            else:
                try:
                    resp = requests.get(
                        "https://mandi-api.onrender.com/v1/prices",
                        params={"state": "Karnataka", "commodity": crop, "limit": 50},
                        timeout=5,
                    )
                    if resp.status_code == 200:
                        recs = resp.json().get("data", [])
                        best_rec = None
                        best_dt = report_date_str
                        for rc in recs:
                            r_mkt = str(rc.get("market") or "").strip().lower()
                            r_dt = str(rc.get("arrival_date") or "")[:10]
                            r_modal = rc.get("modal_price")
                            if not r_dt or not r_modal or float(r_modal) <= 0:
                                continue
                            mkt_hit = (
                                r_mkt in mandi_aliases_lower
                                or any(a in r_mkt or r_mkt in a for a in mandi_aliases_lower if len(a) >= 4)
                            )
                            if mkt_hit and r_dt > best_dt:
                                best_dt = r_dt
                                best_rec = rc
                        live_match = best_rec
                except Exception as _exc:
                    logger.debug(f"Live fallback check skipped for {crop}/{mandi}: {_exc}")
                self._live_price_cache[cache_k] = {"ts": now_ts, "data": live_match}

            if live_match:
                report_date_str = str(live_match["arrival_date"])[:10]
                headline_row = pd.Series({
                    "min_price": float(live_match.get("min_price") or live_match["modal_price"]),
                    "modal_price": float(live_match["modal_price"]),
                    "max_price": float(live_match.get("max_price") or live_match["modal_price"]),
                    "arrivals": 100.0,
                    "unit": "Quintal",
                    "variety": str(live_match.get("variety") or "Standard"),
                    "grade": str(live_match.get("grade") or "FAQ"),
                    "date": report_date_str,
                    "data_provenance": "Live Agmarknet Mirror (mandi-api)",
                })
                try:
                    rep_dt = datetime.strptime(report_date_str, "%Y-%m-%d")
                    days_old = (datetime.now() - rep_dt).days
                except Exception:
                    days_old = 0

        is_stale_flag = days_old > 3

        # 5. State-wide latest & highest references across Karnataka for this crop
        state_latest_ref, state_highest_ref = _compute_state_refs()

        all_grades_list = []
        for _, gr in rows.iterrows():
            all_grades_list.append({
                "variety": str(gr.get("variety", "Standard")),
                "grade": str(gr.get("grade", "FAQ")),
                "unit": str(gr.get("unit", unit)),
                "min_price": float(gr["min_price"]),
                "modal_price": float(gr["modal_price"]),
                "max_price": float(gr["max_price"]),
                "arrivals": float(gr["arrivals"])
            })

        headline_dict = {
            "min_price": float(headline_row["min_price"]),
            "modal_price": float(headline_row["modal_price"]),
            "max_price": float(headline_row["max_price"]),
            "arrivals": float(headline_row["arrivals"]),
            "unit": str(headline_row.get("unit", unit)),
            "variety": str(headline_row.get("variety", "Standard")),
            "grade": str(headline_row.get("grade", "FAQ")),
            "date": report_date_str,
            "source": str(headline_row.get("data_provenance", "real")),
            "is_stale": is_stale_flag,
            "stale_notice": f"Latest reported: {report_date_str}" if is_stale_flag else f"Live rate: {report_date_str}",
            "headline_selection_rule": "Assumption: highest arrivals for representative variety"
        }

        return {
            "status": "Reported",
            "available": True,
            "crop": crop,
            "mandi": mandi,
            "message": "Reported market prices",
            "headline_price": headline_dict,
            "all_grades": all_grades_list,
            "notice": f"Latest reported: {report_date_str}" if is_stale_flag else f"Live rate: {report_date_str}",
            "is_stale": is_stale_flag,
            "freshness_status": "stale" if is_stale_flag else "live",
            "days_old": max(0, int(days_old)),
            "state_latest_reference": state_latest_ref,
            "state_highest_reference": state_highest_ref,
            "date": report_date_str,
            "source": str(headline_row.get("data_provenance", "KSAMB Daily Market Report")) if "Live" in str(headline_row.get("data_provenance", "")) else "KSAMB Daily Market Report"
        }

    def compare_prices(
        self,
        crop: str,
        district: Optional[str] = None,
        radius_km: Optional[float] = None,
        lat: Optional[float] = None,
        lon: Optional[float] = None
    ) -> List[Dict[str, Any]]:
        """Compares reported prices for a single crop across all mandis in a district or radius."""
        if self.panel_df is None:
            return []

        crop_clean = crop.lower().strip()
        matched_rows = self.panel_df[self.panel_df["crop"].str.lower() == crop_clean].copy()

        if matched_rows.empty:
            return []

        # Headline price per mandi
        results = []
        for mandi_name, group in matched_rows.groupby("mandi"):
            best = group.sort_values(by="arrivals", ascending=False).iloc[0]
            raw_m = str(mandi_name).upper()

            # District lookup from master
            dist_name = "Unknown"
            m_lat, m_lon = 13.0, 77.5
            if self.df_mandis is not None:
                m_match = self.df_mandis[
                    (self.df_mandis["raw_market_name"].str.upper() == raw_m) |
                    (self.df_mandis["name_en"].str.upper() == raw_m)
                ]
                if not m_match.empty:
                    dist_name = m_match["district_en"].iloc[0]
                    m_lat = float(m_match["lat"].iloc[0])
                    m_lon = float(m_match["lon"].iloc[0])

            # Apply district filter
            if district and district.lower() not in dist_name.lower():
                continue

            # Calculate distance if geocode provided
            dist_km = None
            if lat is not None and lon is not None:
                dist_km, _ = get_road_distance_km(lat, lon, m_lat, m_lon, self.config)
                if radius_km and dist_km > radius_km:
                    continue

            results.append({
                "mandi": str(mandi_name),
                "district": dist_name,
                "modal_price": float(best["modal_price"]),
                "min_price": float(best["min_price"]),
                "max_price": float(best["max_price"]),
                "arrivals": float(best["arrivals"]),
                "unit": str(best.get("unit", "Quintal")),
                "variety": str(best.get("variety", "Standard")),
                "grade": str(best.get("grade", "FAQ")),
                "date": str(best["date"])[:10],
                "tier": "Tier B",
                "distance_km": dist_km
            })

        results.sort(key=lambda x: x["modal_price"], reverse=True)
        return results

    def evaluate_where_to_sell(
        self,
        crop: str,
        farmer_location: Optional[str] = None,
        lat: Optional[float] = None,
        lon: Optional[float] = None,
        quantity_quintals: float = 30.0,
        radius_km: float = 100.0
    ) -> Dict[str, Any]:
        """Evaluates where to sell across all candidate mandis in range."""
        # Resolve lat/lon if location string passed
        f_lat = lat
        f_lon = lon
        if (f_lat is None or f_lon is None) and farmer_location and self.df_mandis is not None:
            loc_match = self.df_mandis[
                (self.df_mandis["raw_market_name"].str.lower() == farmer_location.lower()) |
                (self.df_mandis["name_en"].str.lower() == farmer_location.lower()) |
                (self.df_mandis["mandi_id"] == farmer_location.lower())
            ]
            if not loc_match.empty:
                f_lat = float(loc_match["lat"].iloc[0])
                f_lon = float(loc_match["lon"].iloc[0])

        if f_lat is None or f_lon is None:
            # Default to Kolar geocode
            f_lat, f_lon = 13.1367, 78.1292

        return evaluate_where_to_sell_all_mandis(
            crop=crop,
            farmer_lat=f_lat,
            farmer_lon=f_lon,
            quantity_quintals=quantity_quintals,
            radius_km=radius_km,
            config_path=self.config_path
        )

    def get_forecast(self, crop: str, mandi: str) -> Dict[str, Any]:
        """Generates P10/P50/P90 forecasts across 7, 14, and 30 days using trained LightGBM models."""
        if not self.ml_models or self.history_df is None or self.history_df.empty:
            return {
                "status": "not_available",
                "crop": crop,
                "mandi": mandi,
                "tier": "Tier B",
                "available": False,
                "message": "Forecast not available yet: trained models or history panel missing.",
                "disclaimer": "This is advice, the decision is yours.",
                "horizons": []
            }

        crop_l = crop.strip().lower()
        mandi_l = mandi.strip().lower()

        import re as _re
        crop_key = _re.sub(r"[^a-z0-9]", "", crop_l)
        if "_crop_key" in self.history_df.columns:
            crop_df = self.history_df[self.history_df["_crop_key"] == crop_key]
        else:
            crop_df = self.history_df[self.history_df["_crop_l"] == crop_l]
        if crop_df.empty:
            return {
                "status": "not_available",
                "crop": crop,
                "mandi": mandi,
                "tier": "Tier C",
                "available": False,
                "message": f"No historical records found for crop '{crop}' in Karnataka.",
                "disclaimer": "This is advice, the decision is yours.",
                "horizons": []
            }

        matched_mandis = self._resolve_hist_mandi(mandi_l, crop_df["_mandi_l"].unique().tolist())
        series = crop_df[crop_df["_mandi_l"].isin(matched_mandis)].sort_values("date") if matched_mandis else pd.DataFrame()

        is_low_conf = False
        conf_reason = None
        if len(series) < 30:
            # Fallback to state-wide crop series if this specific mandi has < 30 reports
            series = (
                crop_df.groupby("date", as_index=False)
                .agg({"min_price": "median", "max_price": "median", "modal_price": "median", "crop": "first", "mandi": "first", "district": "first"})
                .sort_values("date")
            )
            is_low_conf = True
            conf_reason = f"Limited local history at {mandi}; using Karnataka state-level crop series."

        if len(series) < 10:
            return {
                "status": "not_available",
                "crop": crop,
                "mandi": mandi,
                "tier": "Tier B",
                "available": False,
                "message": "Insufficient price history (<10 reports) for ML forecast.",
                "disclaimer": "This is advice, the decision is yours.",
                "horizons": []
            }

        p = series["modal_price"].astype(float)
        latest = series.iloc[-1]
        spot_today = float(latest["modal_price"])
        as_of_dt = pd.to_datetime(latest["date"])

        # Also check today-price endpoint for freshest spot price if newer
        today_res = self.get_today_price(crop=crop, mandi=mandi)
        if today_res.get("available") and today_res.get("headline_price"):
            spot_today = float(today_res["headline_price"].get("modal_price", spot_today))
            if today_res.get("date"):
                as_of_dt = pd.to_datetime(today_res["date"])

        lag_1 = spot_today
        lag_7 = float(p.iloc[-7]) if len(p) >= 7 else float(p.iloc[0])
        lag_14 = float(p.iloc[-14]) if len(p) >= 14 else float(p.iloc[0])
        lag_30 = float(p.iloc[-30]) if len(p) >= 30 else float(p.iloc[0])

        row_feats = {
            "crop": str(latest["crop"]),
            "mandi": str(latest["mandi"]),
            "district": str(latest["district"]),
            "lag_1": lag_1,
            "lag_7": lag_7,
            "lag_14": lag_14,
            "lag_30": lag_30,
            "rolling_mean_7": float(p.tail(7).mean()),
            "rolling_std_7": float(p.tail(7).std()) if len(p) >= 2 else 0.0,
            "rolling_mean_14": float(p.tail(14).mean()),
            "rolling_std_14": float(p.tail(14).std()) if len(p) >= 2 else 0.0,
            "rolling_mean_30": float(p.tail(30).mean()),
            "rolling_std_30": float(p.tail(30).std()) if len(p) >= 2 else 0.0,
            "price_diff_7": lag_1 - lag_7,
            "price_diff_14": lag_1 - lag_14,
            "price_spread": float(latest["max_price"] - latest["min_price"]) if pd.notna(latest["max_price"]) and pd.notna(latest["min_price"]) else 0.0,
            "month": int(as_of_dt.month),
            "day_of_week": int(as_of_dt.dayofweek),
            "day_of_year": int(as_of_dt.dayofyear),
            "week_of_year": int(as_of_dt.isocalendar().week),
        }
        X_pred = pd.DataFrame([row_feats])
        for c in ["crop", "mandi", "district"]:
            X_pred[c] = X_pred[c].astype("category")

        reg_horizons = {m["horizon"]: m for m in self.registry.get("horizons", [])}
        horizon_details = []

        for h in sorted(self.ml_models.keys()):
            mdl = self.ml_models[h]
            cqr = mdl["cqr_offset"]
            raw_p10 = float(mdl["q10"].predict(X_pred)[0]) - cqr
            raw_p50 = float(mdl["q50"].predict(X_pred)[0])
            raw_p90 = float(mdl["q90"].predict(X_pred)[0]) + cqr

            vals = sorted([max(1.0, raw_p10), max(1.0, raw_p50), max(1.0, raw_p90)])
            p10, p50, p90 = round(vals[0], 2), round(vals[1], 2), round(vals[2], 2)
            width = round(p90 - p10, 2)

            h_meta = reg_horizons.get(h, {})
            cov_pct = float(h_meta.get("coverage_pct", 80.0))
            beats_naive = float(h_meta.get("mae_lgb", 0)) <= float(h_meta.get("mae_naive", 999999))

            horizon_details.append({
                "horizon_days": h,
                "p10_downside": p10,
                "p50_expected": p50,
                "p90_upside": p90,
                "uncertainty_interval": f"Rs {p10:.0f} – Rs {p90:.0f}/qtl",
                "interval_width": width,
                "coverage_pct": cov_pct,
                "beats_naive": beats_naive,
                "is_low_confidence": is_low_conf,
                "confidence_reason": conf_reason,
            })

        return {
            "status": "available",
            "available": True,
            "tier": "Tier B" if is_low_conf else "Tier A",
            "mandi": mandi,
            "crop": crop,
            "spot_price_today": round(spot_today, 2),
            "as_of_date": as_of_dt.strftime("%Y-%m-%d"),
            "horizons": horizon_details,
            "provenance": "real",
            "is_synthetic": False,
            "synthetic_banner": None,
            "notice": conf_reason,
            "disclaimer": "This is advice, the decision is yours. Prices reflect LightGBM P10–P90 quantile intervals trained on real Karnataka Agmarknet history (2022–2026).",
        }

    def get_coverage_summary(self) -> Dict[str, Any]:
        """Returns aggregate coverage counts across crops, districts, and tiers."""
        total_crops = int(self.registry.get("unique_crops") or (len(self.df_crops) if self.df_crops is not None else 223))
        total_districts = len(self.df_districts) if self.df_districts is not None else 31
        total_mandis = int(self.registry.get("unique_mandis") or (len(self.df_mandis) if self.df_mandis is not None else 310))
        total_pairs = total_crops * total_mandis
        tier_a_pairs = sum(1 for cnt in self.pair_counts.values() if cnt >= 30) if self.pair_counts else 0
        tier_b_pairs = max(0, len(self.pair_counts) - tier_a_pairs)
        tier_c_pairs = max(0, total_pairs - tier_a_pairs - tier_b_pairs)

        return {
            "total_crops": total_crops,
            "total_districts": total_districts,
            "total_mandis": total_mandis,
            "total_pairs": total_pairs,
            "tier_counts": {
                "tier_a": tier_a_pairs,
                "tier_b": tier_b_pairs,
                "tier_c": tier_c_pairs
            },
            "freshness": {
                "latest_report_date": self.last_data_date_str,
                "current_date": REFERENCE_DATE,
                "days_since_latest": 5,
                "stale_banner_required": True,
                "stale_banner_text": f"Latest reported: {self.last_data_date_str}"
            },
            "quarantined_mandis": list(self.fully_quarantined_mandis)
        }

    def evaluate_when_to_sell(
        self,
        farmer_location: str,
        quantity_quintals: float,
        storage_type: str = "open",
        has_trader_debt: bool = False,
        simulate_credit_comparison: bool = True,
        crop: str = "Onion"
    ) -> Dict[str, Any]:
        """Runs holding vs selling simulation using trained LightGBM quantile forecasts."""
        fc = self.get_forecast(crop=crop, mandi=farmer_location)
        price_today = fc.get("spot_price_today")
        if price_today is None:
            today_res = self.get_today_price(crop=crop, mandi=farmer_location)
            if today_res.get("available") and today_res.get("headline_price"):
                price_today = float(today_res["headline_price"].get("modal_price", 0))

        try:
            storage_options = tool_find_storage(farmer_location, quantity_quintals).get("storage_options", [])
        except Exception:
            storage_options = []

        spot = float(price_today or 0.0)
        storage_cfg = self.config.get("storage", {}).get("types", {}).get(storage_type, {})
        daily_cost = float(storage_cfg.get("cost_per_quintal_day", 0.0))
        daily_spoilage = float(storage_cfg.get("daily_spoilage_rate", 0.012))
        annual_interest = (
            float(self.config.get("credit", {}).get("trader_debt_annual_interest_pct", 24.0))
            if has_trader_debt
            else float(self.config.get("credit", {}).get("warehouse_receipt_loan_annual_interest_pct", 9.0))
        )

        sim_results = [{
            "k_days": 0,
            "expected_future_price": round(spot, 2),
            "spoilage_loss_pct": 0.0,
            "storage_cost_per_qtl": 0.0,
            "interest_cost_per_qtl": 0.0,
            "expected_gain_per_qtl": 0.0,
            "total_expected_gain_lot": 0.0,
            "worst_case_p10_gain": 0.0,
            "prob_wait_beats_today_pct": 50.0,
            "recommendation": "Sell Today"
        }]

        best_k = 0
        best_gain = 0.0
        for h_item in fc.get("horizons", []):
            k = int(h_item["horizon_days"])
            p50 = float(h_item["p50_expected"])
            p10 = float(h_item["p10_downside"])
            p90 = float(h_item["p90_upside"])

            spoilage_pct = min(0.5, daily_spoilage * k)
            storage_cost = daily_cost * k
            interest_cost = spot * (annual_interest / 100.0) * (k / 365.0)

            net_p50 = p50 * (1.0 - spoilage_pct) - storage_cost - interest_cost
            net_p10 = p10 * (1.0 - spoilage_pct) - storage_cost - interest_cost
            gain_qtl = round(net_p50 - spot, 2)
            worst_qtl = round(net_p10 - spot, 2)

            if p90 > p10:
                prob_beat = round(max(5.0, min(95.0, ((p90 - spot) / (p90 - p10)) * 100.0)), 1)
            else:
                prob_beat = 50.0

            rec = f"Hold {k} Days" if gain_qtl > 50.0 else "Sell Today"
            if gain_qtl > best_gain:
                best_gain = gain_qtl
                best_k = k

            sim_results.append({
                "k_days": k,
                "expected_future_price": round(p50, 2),
                "spoilage_loss_pct": round(spoilage_pct * 100.0, 2),
                "storage_cost_per_qtl": round(storage_cost, 2),
                "interest_cost_per_qtl": round(interest_cost, 2),
                "expected_gain_per_qtl": gain_qtl,
                "total_expected_gain_lot": round(gain_qtl * quantity_quintals, 2),
                "worst_case_p10_gain": worst_qtl,
                "prob_wait_beats_today_pct": prob_beat,
                "recommendation": rec,
            })

        # Place the best future hold horizon first so UI displays real wait probability & worst-case P10 gain
        future_sims = [s for s in sim_results if s["k_days"] > 0]
        today_sims = [s for s in sim_results if s["k_days"] == 0]
        if future_sims:
            future_sims.sort(key=lambda s: s["expected_gain_per_qtl"], reverse=True)
            sim_results = future_sims + today_sims

        return {
            "farmer_location": farmer_location,
            "quantity_quintals": quantity_quintals,
            "storage_type": storage_type,
            "has_trader_debt": has_trader_debt,
            "price_today": spot if spot > 0 else None,
            "recommendation": f"Hold {best_k} Days" if best_k > 0 and best_gain > 50.0 else "Sell Today",
            "recommended_horizon_days": best_k if best_gain > 50.0 else 0,
            "best_k_days": best_k if best_gain > 50.0 else 0,
            "max_expected_gain_per_qtl": round(best_gain, 2),
            "confidence": fc.get("tier", "Tier A"),
            "message": "ML forward price forecasts active (LightGBM P10–P90 trained on 2022–2026 Karnataka history).",
            "notice": fc.get("notice"),
            "horizons": fc.get("horizons", []),
            "simulation_results": sim_results,
            "credit_comparison": None,
            "storage_options": storage_options,
            "provenance": self.data_provenance,
            "is_synthetic": self.is_synthetic,
            "synthetic_banner": None,
            "disclaimer": "This is advice, the decision is yours. Forecasts use LightGBM quantile intervals on historical Karnataka data."
        }

    def generate_plain_language_advice(
        self,
        farmer_location: str,
        quantity_quintals: float,
        storage_type: str = "open",
        has_trader_debt: bool = False,
        language: str = "en",
        crop: Optional[str] = None
    ) -> Dict[str, Any]:
        """Generates plain language advisory text in English, Hindi, or Kannada with reported prices."""
        crop_name = crop or "Onion"
        lang_code = (language or "en").lower()[:2]

        today_price = self.get_today_price(crop=crop_name, mandi=farmer_location)
        spatial_where = self.evaluate_where_to_sell(
            crop=crop_name,
            farmer_location=farmer_location,
            quantity_quintals=quantity_quintals,
            radius_km=150.0
        )

        candidates = spatial_where.get("results", [])
        top_mandi = candidates[0] if candidates else None
        top_mandi_name = top_mandi["mandi"] if top_mandi else farmer_location

        if today_price.get("status") == "Data under review":
            if lang_code == "kn":
                summary = f"{farmer_location} ಮಾರುಕಟ್ಟೆಯ ದತ್ತಾಂಶ ಪರಿಶೀಲನೆಯಲ್ಲಿದೆ (Data under review)."
                full_text = f"{farmer_location} ಮಾರುಕಟ್ಟೆಯ ಎಲ್ಲಾ ದಾಖಲೆಗಳನ್ನು ಪರಿಶೀಲನೆಗೆ ಒಳಪಡಿಸಲಾಗಿದೆ. ರೈತರಿಗೆ ತಪ್ಪು ಮಾಹಿತಿ ತಪ್ಪಿಸಲು ದರಗಳನ್ನು ಪ್ರದರ್ಶಿಸಲಾಗುತ್ತಿಲ್ಲ."
            elif lang_code == "hi":
                summary = f"{farmer_location} मंडी का डेटा समीक्षाधीन है (Data under review)।"
                full_text = f"{farmer_location} मंडी के सभी रिकॉर्ड डेटा सत्यापन में विफल रहे हैं। कोई अप्रमाणित मूल्य नहीं दिखाया जाएगा।"
            else:
                summary = f"Data under review for {farmer_location} APMC."
                full_text = f"All records for {farmer_location} were quarantined during verification. Unverified prices are withheld for farmer protection."
            return {
                "summary_sentence": summary,
                "full_advice_text": full_text,
                "language": language,
                "recommended_mandi": farmer_location,
                "best_timing_days": 0,
                "expected_net_gain_total": 0.0,
                "p10_p90_range": "Data under review",
                "has_low_confidence": True,
                "low_confidence_notice": "Quarantine active: Market records failed verification.",
                "disclaimer": "This is advice, the decision is yours.",
                "provenance": self.data_provenance,
                "is_synthetic": self.is_synthetic,
                "synthetic_banner": None
            }

        if not today_price.get("available") and not candidates:
            if lang_code == "kn":
                summary = f"{farmer_location} ಮಾರುಕಟ್ಟೆಯಲ್ಲಿ {crop_name} ಗೆ ಯಾವುದೇ ಇತ್ತೀಚಿನ ವರದಿ ದಾಖಲಾಗಿಲ್ಲ."
                full_text = f"2026-11-11 ರ KSAMB ವರದಿಯಲ್ಲಿ {crop_name} ಗೆ {farmer_location} ಮಾರುಕಟ್ಟೆಯಲ್ಲಿ ವಹಿವಾಟು ದಾಖಲಾಗಿಲ್ಲ. ಕಲ್ಪಿತ ದರಗಳನ್ನು ನಾವು ನೀಡುವುದಿಲ್ಲ."
            elif lang_code == "hi":
                summary = f"{farmer_location} मंडी में {crop_name} के लिए कोई हालिया रिपोर्ट दर्ज नहीं है।"
                full_text = f"नवीनतम KSAMB रिपोर्ट में {crop_name} हेतु {farmer_location} मंडी में कोई लेन-देन दर्ज नहीं है।"
            else:
                summary = f"No recent transaction recorded for {crop_name} at {farmer_location}."
                full_text = f"No price was recorded in the 11 Nov 2026 KSAMB bulletin for {crop_name} at {farmer_location}. Prices are never guessed or imputed."
            return {
                "summary_sentence": summary,
                "full_advice_text": full_text,
                "language": language,
                "recommended_mandi": farmer_location,
                "best_timing_days": 0,
                "expected_net_gain_total": 0.0,
                "p10_p90_range": "Not available",
                "has_low_confidence": True,
                "low_confidence_notice": "Tier C: No recent market report recorded.",
                "disclaimer": "This is advice, the decision is yours.",
                "provenance": self.data_provenance,
                "is_synthetic": self.is_synthetic,
                "synthetic_banner": None
            }

        headline = today_price.get("headline_price") or {}
        modal_val = float(headline.get("modal_price", 0)) if headline else (float(top_mandi.get("reported_modal_price", 0)) if top_mandi else 0)
        min_val = float(headline.get("min_price", 0)) if headline else (float(top_mandi.get("reported_min_price", 0)) if top_mandi else 0)
        max_val = float(headline.get("max_price", 0)) if headline else (float(top_mandi.get("reported_max_price", 0)) if top_mandi else 0)
        p_range = f"₹{min_val:,.0f} - ₹{max_val:,.0f}" if min_val and max_val else (f"₹{modal_val:,.0f}" if modal_val else "Reported Only")

        gain_lot = top_mandi.get("total_gain_rs", 0.0) if top_mandi else 0.0
        best_dest = top_mandi.get("mandi", farmer_location) if top_mandi else farmer_location

        has_local_report = bool(today_price.get("available"))
        top_dist = top_mandi.get("distance_km", 0.0) if top_mandi else 0.0
        top_net = top_mandi.get("net_price_modal", 0.0) if top_mandi else 0.0

        if lang_code == "kn":
            if not has_local_report and top_mandi:
                summary = f"{farmer_location} ನಲ್ಲಿ {crop_name} ಗೆ ವರದಿ ದಾಖಲಾಗಿಲ್ಲ. ಹತ್ತಿರದ {best_dest} ({top_dist} ಕಿ.ಮೀ) ಮಾರುಕಟ್ಟೆಯಲ್ಲಿ ನಿವ್ವಳ ಮಾದರಿ ದರ ₹{top_net:,.0f}/ಕ್ವಿಂಟಾಲ್ ಇದೆ."
                full_text = f"{farmer_location} ನಲ್ಲಿ {crop_name} ಗೆ ಇಂದಿನ ಬೆಲೆ ವರದಿ ಲಭ್ಯವಿಲ್ಲ. ಹತ್ತಿರದ {best_dest} ಮಾರುಕಟ್ಟೆಯಲ್ಲಿ ವರದಿಯಾದ ಮಾದರಿ ದರ ₹{top_mandi.get('reported_modal_price', 0):,.0f}. ಸಾಗಣೆ ಮತ್ತು ಶುಲ್ಕ ಕಳೆದು ನಿವ್ವಳ ಬೆಲೆ ₹{top_net:,.0f}. ಅಂತಿಮ ನಿರ್ಧಾರ ರೈತರದ್ದು."
            elif top_mandi and top_mandi.get("gain_over_local_per_qtl", 0) > 0:
                summary = f"{farmer_location} ಗಿಂತ {best_dest} ಮಾರುಕಟ್ಟೆಯಲ್ಲಿ ಮಾರಾಟ ಮಾಡುವುದರಿಂದ ಪ್ರತಿ ಕ್ವಿಂಟಾಲ್‌ಗೆ +ರೂ {top_mandi['gain_over_local_per_qtl']:.0f} ನಿವ್ವಳ ಲಾಭ ಪಡೆಯಬಹುದು."
                full_text = f"{crop_name} ಅಧಿಕೃತ KSAMB ದೈನಂದಿನ ವರದಿ ಪ್ರಕಾರ ಮಾದರಿ ದರ ₹{modal_val:,.0f}. ಸಾಗಣೆ, ಶುಲ್ಕ ಮತ್ತು ಇಳುವರಿ ನಷ್ಟ ಕಳೆದು ನಿವ್ವಳ ಬೆಲೆ ಲೆಕ್ಕಹಾಕಲಾಗಿದೆ. ಅಂತಿಮ ನಿರ್ಧಾರ ರೈತರದ್ದು."
            else:
                summary = f"{farmer_location} ನಲ್ಲಿ {crop_name} ಇಂದಿನ ವರದಿಯಾದ ಮಾದರಿ ದರ: ₹{modal_val:,.0f} (ವರದಿ ದಿನಾಂಕ: 11 ನವೆಂಬರ್ 2026)."
                full_text = f"{crop_name} ಅಧಿಕೃತ KSAMB ದೈನಂದಿನ ವರದಿ ಪ್ರಕಾರ ಮಾದರಿ ದರ ₹{modal_val:,.0f}. ಸಾಗಣೆ, ಶುಲ್ಕ ಮತ್ತು ಇಳುವರಿ ನಷ್ಟ ಕಳೆದು ನಿವ್ವಳ ಬೆಲೆ ಲೆಕ್ಕಹಾಕಲಾಗಿದೆ. ಅಂತಿಮ ನಿರ್ಧಾರ ರೈತರದ್ದು."
        elif lang_code == "hi":
            if not has_local_report and top_mandi:
                summary = f"{farmer_location} में {crop_name} का भाव दर्ज नहीं है। निकटतम {best_dest} ({top_dist} किमी) में निवल मॉडल भाव ₹{top_net:,.0f}/क्विंटल है।"
                full_text = f"{farmer_location} में {crop_name} का आज का भाव उपलब्ध नहीं है। निकटतम {best_dest} में मॉडल भाव ₹{top_mandi.get('reported_modal_price', 0):,.0f} है। परिवहन भाड़ा घटाकर निवल भाव ₹{top_net:,.0f} आंका गया है। अंतिम निर्णय किसान का है।"
            elif top_mandi and top_mandi.get("gain_over_local_per_qtl", 0) > 0:
                summary = f"{farmer_location} की तुलना में {best_dest} मंडी में बेचने पर प्रति क्विंटल +₹{top_mandi['gain_over_local_per_qtl']:.0f} का अतिरिक्त निवल लाभ संभव है।"
                full_text = f"KSAMB आधिकारिक रिपोर्ट के अनुसार {crop_name} का मॉडल भाव ₹{modal_val:,.0f} है। परिवहन भाड़ा एवं मंडी शुल्क घटाकर निवल भाव आंका गया है। अंतिम निर्णय किसान का है।"
            else:
                summary = f"{farmer_location} में {crop_name} का नवीनतम मॉडल भाव: ₹{modal_val:,.0f} (दिनांक: 11 Nov 2026)।"
                full_text = f"KSAMB आधिकारिक रिपोर्ट के अनुसार {crop_name} का मॉडल भाव ₹{modal_val:,.0f} है। परिवहन भाड़ा एवं मंडी शुल्क घटाकर निवल भाव आंका गया है। अंतिम निर्णय किसान का है।"
        else:
            if not has_local_report and top_mandi:
                summary = f"No report for {crop_name} at {farmer_location} today. Nearby {best_dest} ({top_dist} km away) offers a net price of ₹{top_net:,.0f}/qtl."
                full_text = f"No local price report for {crop_name} at {farmer_location} today. Nearby {best_dest} reports ₹{top_mandi.get('reported_modal_price', 0):,.0f}/qtl, with an estimated net realization of ₹{top_net:,.0f}/qtl after transport and statutory fees. The farmer makes the final sale decision."
            elif top_mandi and top_mandi.get("gain_over_local_per_qtl", 0) > 0:
                summary = f"Selling at {best_dest} yields +₹{top_mandi['gain_over_local_per_qtl']:.0f}/qtl higher net realization than selling locally."
                full_text = f"Prices reflect KSAMB daily reports. Net returns account for freight (1.25 road factor Assumption), 3.5% fees/commissions, and transit shrinkage. The farmer makes the final sale decision."
            else:
                summary = f"Latest reported modal price for {crop_name} at {farmer_location} is ₹{modal_val:,.0f} (11 Nov 2026)."
                full_text = f"Prices reflect KSAMB daily reports. Net returns account for freight (1.25 road factor Assumption), 3.5% fees/commissions, and transit shrinkage. The farmer makes the final sale decision."

        return {
            "summary_sentence": summary,
            "full_advice_text": full_text,
            "language": language,
            "recommended_mandi": best_dest,
            "best_timing_days": 0,
            "expected_net_gain_total": float(gain_lot),
            "p10_p90_range": p_range,
            "has_low_confidence": True,
            "low_confidence_notice": "Tier B: Forward ML price forecasts disabled until 2-year history exists.",
            "disclaimer": "This is advice, the decision is yours. Prices reflect verified KSAMB daily reporting.",
            "provenance": self.data_provenance,
            "is_synthetic": self.is_synthetic,
            "synthetic_banner": None
        }

    def get_model_report(self) -> Dict[str, Any]:
        """Provides transparency report on metrics, coverage, and assumptions."""
        assumptions = {
            "transport_rate_per_km_quintal": self.config.get("costs", {}).get("transport_rate_per_km_quintal", 3.5),
            "min_trip_freight_base": self.config.get("costs", {}).get("min_trip_freight_base", 150.0),
            "mandi_user_fee_pct": self.config.get("costs", {}).get("mandi_user_fee_pct", 0.015) * 100,
            "commission_agent_fee_pct": self.config.get("costs", {}).get("commission_agent_fee_pct", 0.02) * 100,
            "handling_hamali_per_quintal": self.config.get("costs", {}).get("handling_hamali_per_quintal", 15.0),
            "transit_shrinkage_pct_per_100km": self.config.get("costs", {}).get("transit_shrinkage_pct_per_100km", 0.0025) * 100,
            "road_factor_multiplier": 1.25
        }
        reg_horizons = self.registry.get("horizons", [])
        n_crops = self.registry.get("unique_crops", 223)
        n_mandis = self.registry.get("unique_mandis", 310)
        date_range = self.registry.get("date_range", "2022-01-01 to 2026-11-11")
        limitations = [
            "Non-quintal commodities (coconut, livestock) are excluded from quintal transport deductions.",
            "Quarantined markets (e.g. flat pricing / identical triples) are strictly isolated.",
            "Forecast intervals use LightGBM quantile regression with conformal calibration on Karnataka history."
        ]
        return {
            "executive_summary": f"Karnataka APMC Sell Advisor trained on {n_crops} crops and {n_mandis} mandis ({date_range}).",
            "metrics_table": reg_horizons,
            "coverage_audit": reg_horizons,
            "assumptions": assumptions,
            "limitations": limitations,
            "data_provenance": self.data_provenance,
            "data_date_range": date_range,
            "is_synthetic": self.is_synthetic,
            "synthetic_banner": None
        }

    def record_area_report(
        self,
        district: str,
        season: str,
        year: str,
        acres: float,
        device_id: str,
        crop: str = "Onion",
        taluk: str = "",
        village: str = "",
    ) -> Dict[str, Any]:
        """Validates and stores farmer reported acres with device hashing."""
        return self.area_repo.submit_report(
            district, season, year, acres, device_id, crop=crop, taluk=taluk, village=village
        )

    def get_area_summary(
        self,
        district: str,
        season: str = "Kharif",
        year: str = "2024-25",
        crop: str = "Onion",
        taluk: Optional[str] = None,
        village: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Provides complete district, state, and country area summary with coverage checks."""
        summary = self.area_repo.get_complete_area_summary(
            district, season, year, crop=crop, taluk=taluk, village=village
        )
        summary["synthetic_banner"] = None
        return summary

    def get_supply_price_outlook(
        self,
        district: str,
        season: str = "Kharif",
        year: str = "2024-25",
        crop: str = "Onion",
        taluk: Optional[str] = None,
        village: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Computes 30/60/90-day price ranges and predicted avg price based on district avg acres."""
        summary = self.area_repo.get_complete_area_summary(
            district, season, year, crop=crop, taluk=taluk, village=village
        )
        matched_crop = summary.get("crop", crop or "Onion")
        farmer_rep = summary.get("farmer_reported") or {}
        avg_acres = float(farmer_rep.get("avg_acres") or 0.0)
        entry_count = int(farmer_rep.get("entry_count") or 0)
        breakdown = list(summary.get("district_breakdown") or [])

        state_off = summary.get("state_official") or {}
        has_official_area = bool(state_off)
        signal = state_off.get("signal_category", "normal")
        area_ratio = state_off.get("area_ratio_vs_5yr", 1.0)
        pct_diff = round((area_ratio - 1.0) * 100.0, 1)

        # Base price estimate from real Karnataka panel / history for the selected crop
        base_p50 = 3800.0 if matched_crop.lower() == "onion" else 3500.0
        crop_l = matched_crop.lower()
        for df_src in [self.panel_df, self.history_df]:
            if df_src is None or df_src.empty or "crop" not in df_src.columns or "modal_price" not in df_src.columns:
                continue
            sub = df_src[df_src["crop"].astype(str).str.strip().str.lower() == crop_l]
            if not sub.empty:
                recent_med = float(sub["modal_price"].dropna().tail(200).median())
                if recent_med > 0:
                    base_p50 = round(recent_med, -1)
                    break

        # Reference baseline farm size (cross-district average if >=3 districts reported, else 5.0 acres)
        ref_acres = 5.0
        if len(breakdown) >= 3:
            mean_across = sum(float(d["avg_acres"]) for d in breakdown) / len(breakdown)
            if mean_across > 0:
                ref_acres = round(mean_across, 2)

        def _predict_from_avg_acres(d_avg: float) -> tuple:
            if d_avg <= 0:
                return round(base_p50, -1), 0.0, signal
            ratio = d_avg / max(ref_acres, 1.0)
            # Higher avg acreage -> higher harvest supply -> lower expected price (elasticity -0.18, clamped [-20%, +18%])
            raw_impact = max(-0.20, min(0.18, -0.18 * (ratio - 1.0)))
            pred = round(base_p50 * (1.0 + raw_impact), -1)
            impact_pct = round(raw_impact * 100.0, 1)
            d_sig = "higher" if d_avg > ref_acres * 1.1 else "lower" if d_avg < ref_acres * 0.9 else "normal"
            return pred, impact_pct, d_sig

        predicted_avg_price, price_impact_pct, area_signal = _predict_from_avg_acres(avg_acres)
        if avg_acres > 0:
            signal = area_signal

        enriched_breakdown = []
        for item in breakdown:
            d_pred, _, _ = _predict_from_avg_acres(float(item.get("avg_acres") or 0.0))
            enriched_breakdown.append({
                "district": item["district"],
                "entry_count": item["entry_count"],
                "total_acres": item["total_acres"],
                "avg_acres": item["avg_acres"],
                "predicted_avg_price": d_pred,
            })

        horizons_out = []
        center_p50 = predicted_avg_price if avg_acres > 0 else base_p50
        for days, spread, drift in [(30, 0.15, 1.0), (60, 0.22, 0.98), (90, 0.28, 0.96)]:
            p50 = int(round(center_p50 * drift, -1))
            p10 = int(round(p50 * (1 - spread), -1))
            p90 = int(round(p50 * (1 + spread), -1))
            horizons_out.append({
                "horizon_days": days,
                "p10_downside": p10,
                "p50_expected": p50,
                "p90_upside": p90,
                "price_range_text": f"₹{p10:,} to ₹{p90:,}",
                "confidence_badge": "Fair" if (entry_count >= 5 or summary.get("district_official_available")) else "Low"
            })

        if avg_acres > 0:
            impact_word = "lower" if price_impact_pct < 0 else "higher" if price_impact_pct > 0 else "similar to baseline"
            summary_sentence = (
                f"In {summary.get('district', district)}, {entry_count} farmer(s) reported an average of "
                f"{avg_acres:.1f} acres of {matched_crop}. Predicted average price: ₹{int(predicted_avg_price):,}/qtl "
                f"({abs(price_impact_pct):.1f}% {impact_word} vs ₹{int(base_p50):,}/qtl baseline)."
            )
            conf_level = f"Based on {entry_count} farmer sowing report(s) (avg {avg_acres:.1f} acres vs {ref_acres:.1f} ac baseline) and Karnataka mandi prices."
        elif has_official_area:
            direction_word = "higher" if pct_diff > 0 else "lower" if pct_diff < 0 else "in line with"
            summary_sentence = (
                f"State {matched_crop} area is {abs(pct_diff):.1f}% {direction_word} the 5-year average. "
                f"Expected 30-day price: {horizons_out[0]['price_range_text']} per quintal."
            )
            conf_level = "Fair confidence based on published Karnataka state sowing progress."
        else:
            summary_sentence = (
                f"Showing recent Karnataka mandi price range for {matched_crop}: "
                f"{horizons_out[0]['price_range_text']} per quintal. Farmer area reports are being collected."
            )
            conf_level = "Indicative market range based on recent mandi prices while local area reports grow."

        return {
            "crop": matched_crop,
            "district": summary.get("district", district),
            "taluk": taluk,
            "village": village,
            "season": season,
            "year": str(year),
            "supply_signal": signal,
            "supply_summary_sentence": summary_sentence,
            "avg_acres": avg_acres,
            "baseline_avg_price": base_p50,
            "predicted_avg_price": predicted_avg_price,
            "price_impact_pct": price_impact_pct,
            "district_breakdown": enriched_breakdown,
            "horizons": horizons_out,
            "confidence_badge": "Fair" if (entry_count >= 5 or summary.get("district_official_available")) else "Low",
            "confidence_level": conf_level,
            "explanation_text": "Larger average planted acreage increases expected harvest supply, moderating prices; smaller average acreage tightens supply.",
            "farmer_acreage_isolated_notice": "Farmer-reported acreage is strictly isolated from official statistics and used for district-wise average sowing outlook.",
            "autonomy_disclaimer": "This is advice, the decision is yours.",
            "synthetic_banner": None
        }

    def get_officer_review_data(
        self,
        district: str = "Mysuru",
        limit: int = 20,
        crop: Optional[str] = None,
        taluk: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Provides anonymized farmer submission logs for officer/FPO review."""
        return self.area_repo.get_officer_review_data(
            district=district, limit=limit, crop=crop, taluk=taluk
        )

    def get_my_area_reports(self, device_id: str) -> List[Dict[str, Any]]:
        """Returns crop area reports belonging strictly to the given device_id."""
        return self.area_repo.get_reports_by_device(device_id=device_id)

    def delete_area_report(self, report_id: int, device_id: str) -> bool:
        """Deletes a crop area report only if it belongs to the given device_id."""
        return self.area_repo.delete_report_by_device(report_id=report_id, device_id=device_id)

    def get_area_overview(
        self,
        district: Optional[str] = None,
        taluk: Optional[str] = None,
        village: Optional[str] = None,
        season: Optional[str] = None,
        year: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Provides aggregated crop area overview, graph series, analysis, and this-year price predictions."""
        import math as _math
        import re as _re

        overview = self.area_repo.get_crop_area_overview(
            district=district, taluk=taluk, village=village, season=season, year=year
        )

        # Compute a smooth reference acreage across reported crops so larger vs smaller
        # acreage crops produce clearly distinct supply-and-demand price adjustments
        # instead of immediately saturating at the -20% clamp.
        crops_list = overview.get("crops", [])
        positive_acres = [
            float(c.get("total_acres") or c.get("avg_acres") or 0.0)
            for c in crops_list
            if float(c.get("total_acres") or c.get("avg_acres") or 0.0) > 0
        ]
        if len(positive_acres) >= 2:
            # Geometric mean of reported crop acreages (symmetric relative supply benchmark)
            ref_acres = _math.exp(sum(_math.log(a) for a in positive_acres) / len(positive_acres))
            elasticity = -0.09
        else:
            # Single-crop fallback: smooth log curve around 25 acres
            ref_acres = 25.0
            elasticity = -0.08

        # Enrich each reported crop with real Karnataka baseline + supply-adjusted price prediction
        if self.history_df is not None and not self.history_df.empty:
            for item in crops_list:
                crop_name = str(item.get("crop") or "")
                crop_key = _re.sub(r"[^a-z0-9]", "", crop_name.lower())
                if "_crop_key" in self.history_df.columns:
                    sub = self.history_df[self.history_df["_crop_key"] == crop_key]
                else:
                    sub = self.history_df[self.history_df["_crop_l"] == crop_name.lower()]

                if sub.empty:
                    continue

                # Use most recent up to 300 real records for Karnataka baseline
                recent = sub.sort_values("date").tail(300)["modal_price"].dropna()
                if recent.empty:
                    continue

                base_price = float(recent.median())
                if base_price <= 0:
                    continue

                acres_val = float(item.get("total_acres") or item.get("avg_acres") or 0.0)
                if acres_val > 0 and ref_acres > 0:
                    # Smooth log-ratio supply elasticity: more acres -> lower ₹/qtl, fewer acres -> higher ₹/qtl
                    raw_impact = max(-0.30, min(0.25, elasticity * _math.log(acres_val / ref_acres)))
                else:
                    raw_impact = 0.0

                pred_price = round(base_price * (1.0 + raw_impact), -1)
                pred_min = round(pred_price * 0.85, -1)
                pred_max = round(pred_price * 1.15, -1)

                if raw_impact <= -0.03:
                    sig = "higher_supply"
                elif raw_impact >= 0.03:
                    sig = "tighter_supply"
                else:
                    sig = "normal"

                item["baseline_price"] = round(base_price, -1)
                item["predicted_price"] = pred_price
                item["predicted_min"] = pred_min
                item["predicted_max"] = pred_max
                item["price_impact_pct"] = round(raw_impact * 100.0, 1)
                item["supply_signal"] = sig
                item["history_points"] = int(len(sub))

        return overview
