"""Daily Karnataka mandi price sync script for ALL crops (GitHub Actions).

Fetches ALL latest real Karnataka records across every crop and mandi from
data.gov.in (resource 9ef84268) with retries, backoff, and full pagination.
Saves raw snapshots under data/raw/crawled/data_gov_in/<date>/ and merges
new rows into data/processed/karnataka_history.parquet.
"""

import json
import os
import sys
import time
from datetime import datetime
from typing import Dict, List

import pandas as pd
import requests

RESOURCE_ID = "9ef84268-d588-465a-a308-a864a43d0070"
API_URL = f"https://api.data.gov.in/resource/{RESOURCE_ID}"
HIST_PATH = os.path.join("data", "processed", "karnataka_history.parquet")
PAGE_LIMIT = 500
MAX_PAGES = 20  # up to 10,000 records/day covering ALL crops & mandis in Karnataka
MAX_RETRIES = 3
TIMEOUT_SECONDS = 45


def fetch_page_with_retry(params: Dict, page_num: int) -> Dict:
    """Fetch a single page from data.gov.in with exponential backoff."""
    for attempt in range(1, MAX_RETRIES + 1):
        try:
            resp = requests.get(API_URL, params=params, timeout=TIMEOUT_SECONDS)
            if resp.status_code == 200:
                return resp.json()
            print(f"[WARN] Page {page_num} attempt {attempt}: HTTP {resp.status_code}")
        except Exception as exc:
            print(f"[WARN] Page {page_num} attempt {attempt} failed: {exc}")
        if attempt < MAX_RETRIES:
            wait_s = attempt * 5
            print(f"[INFO] Retrying page {page_num} in {wait_s}s...")
            time.sleep(wait_s)
    return {}


def fetch_all_karnataka_records(api_key: str) -> List[Dict]:
    """Fetch ALL Karnataka mandi price records across ALL crops (no commodity filter)."""
    all_records: List[Dict] = []
    total_available = None

    for page in range(MAX_PAGES):
        offset = page * PAGE_LIMIT
        if total_available is not None and offset >= total_available:
            break
        params = {
            "api-key": api_key,
            "format": "json",
            "offset": offset,
            "limit": PAGE_LIMIT,
            "filters[state]": "Karnataka",
        }
        payload = fetch_page_with_retry(params, page + 1)
        if not payload:
            break

        if total_available is None and payload.get("total") is not None:
            try:
                total_available = int(payload["total"])
                print(f"[INFO] Total Karnataka records available on data.gov.in: {total_available}")
            except Exception:
                pass

        recs = payload.get("records", [])
        if not recs:
            break

        all_records.extend(recs)
        print(f"[INFO] Page {page + 1}: fetched {len(recs)} records (total fetched: {len(all_records)})")

        if len(recs) < PAGE_LIMIT:
            break
        time.sleep(1.0)

    return all_records


def parse_records(records: List[Dict]) -> pd.DataFrame:
    """Convert raw data.gov.in records into karnataka_history schema."""
    rows = []
    for r in records:
        raw_date = str(r.get("arrival_date") or "").strip()
        if "-" in raw_date and len(raw_date) >= 10 and raw_date[:4].isdigit():
            dt = pd.to_datetime(raw_date[:10], format="%Y-%m-%d", errors="coerce")
        else:
            dt = pd.to_datetime(raw_date, dayfirst=True, errors="coerce")
        modal = pd.to_numeric(r.get("modal_price"), errors="coerce")
        min_p = pd.to_numeric(r.get("min_price"), errors="coerce")
        max_p = pd.to_numeric(r.get("max_price"), errors="coerce")
        crop = str(r.get("commodity", "")).strip()
        mandi = str(r.get("market", "")).strip()
        district = str(r.get("district", "")).strip()

        if pd.isna(dt) or pd.isna(modal) or modal <= 0 or not crop or not mandi:
            continue

        rows.append({
            "crop": crop,
            "mandi": mandi,
            "district": district,
            "date": dt,
            "min_price": float(min_p) if pd.notna(min_p) else float(modal),
            "max_price": float(max_p) if pd.notna(max_p) else float(modal),
            "modal_price": float(modal),
            "data_provenance": "real",
            "is_synthetic": False,
        })
    return pd.DataFrame(rows)


MANDI_API_URL = "https://mandi-api.onrender.com/v1/prices"
KEY_KARNATAKA_MARKETS = [
    "Bengaluru APMC",
    "Mysuru APMC",
    "Kolar APMC",
    "Davangere APMC",
    "Gadag APMC",
    "Chitradurga APMC",
    "Hubballi APMC",
    "Belagavi APMC",
    "Hassan APMC",
    "Ballari APMC",
    "Kalaburagi APMC",
    "Shivamogga APMC",
    "Tumakuru APMC",
    "Mandya APMC",
    "Ramanagara APMC",
]


def fetch_from_mandi_api() -> List[Dict]:
    """Fallback keyless live source: mandi-api.onrender.com covering ALL Karnataka crops."""
    collected: List[Dict] = []
    # 1. Fetch statewide latest batch
    try:
        r = requests.get(
            MANDI_API_URL,
            params={"state": "Karnataka", "limit": 500},
            timeout=25,
        )
        if r.status_code == 200:
            batch = r.json().get("data", [])
            collected.extend(batch)
            print(f"[INFO] mandi-api statewide: fetched {len(batch)} records")
    except Exception as exc:
        print(f"[WARN] mandi-api statewide failed: {exc}")

    # 2. Fetch major Karnataka APMCs for deeper crop coverage
    for mkt in KEY_KARNATAKA_MARKETS:
        try:
            rm = requests.get(
                MANDI_API_URL,
                params={"state": "Karnataka", "market": mkt, "limit": 200},
                timeout=20,
            )
            if rm.status_code == 200:
                dm = rm.json().get("data", [])
                if dm:
                    collected.extend(dm)
                    print(f"[INFO] mandi-api {mkt}: fetched {len(dm)} records")
        except Exception as exc:
            print(f"[WARN] mandi-api {mkt} failed: {exc}")
    return collected


def main() -> int:
    api_key = os.environ.get("DATA_GOV_API_KEY", "").strip()
    records: List[Dict] = []
    source_name = "data_gov_in"

    if api_key:
        records = fetch_all_karnataka_records(api_key)
    else:
        print("[WARN] DATA_GOV_API_KEY is not set. Using keyless mandi-api fallback.")

    # Always supplement or fall back to mandi-api.onrender.com (real Agmarknet/data.gov.in mirror)
    fallback_records = fetch_from_mandi_api()
    if fallback_records:
        records.extend(fallback_records)
        if not api_key:
            source_name = "mandi_api"

    if not records:
        print("[INFO] No new records fetched from data.gov.in or mandi-api. Leaving parquet unchanged.")
        return 0

    # Save raw daily snapshot (all crops)
    today_str = datetime.utcnow().strftime("%Y-%m-%d")
    out_dir = os.path.join("data", "raw", "crawled", source_name, today_str)
    os.makedirs(out_dir, exist_ok=True)
    out_file = os.path.join(out_dir, "live_latest_karnataka.json")
    with open(out_file, "w", encoding="utf-8") as f:
        json.dump({"fetched_at": today_str, "records": records}, f)
    print(f"[INFO] Saved raw snapshot to {out_file}")

    new_df = parse_records(records)
    if new_df.empty:
        print("[INFO] No valid price rows parsed from fetched records.")
        return 0

    unique_crops = new_df["crop"].nunique()
    unique_mandis = new_df["mandi"].nunique()
    dates_found = sorted(new_df["date"].dt.strftime("%Y-%m-%d").unique().tolist())
    print(f"[INFO] Parsed {len(new_df)} valid rows across {unique_crops} crops and {unique_mandis} mandis. Dates: {dates_found}")

    if os.path.exists(HIST_PATH):
        hist_df = pd.read_parquet(HIST_PATH)
        before_len = len(hist_df)
        before_max = str(hist_df["date"].max())[:10]
        merged = pd.concat([hist_df, new_df], ignore_index=True)
    else:
        os.makedirs(os.path.dirname(HIST_PATH), exist_ok=True)
        before_len = 0
        before_max = "none"
        merged = new_df

    merged = merged.drop_duplicates(subset=["crop", "mandi", "date"], keep="last")
    merged = merged.sort_values(["crop", "mandi", "date"]).reset_index(drop=True)
    merged.to_parquet(HIST_PATH, index=False)

    after_len = len(merged)
    after_max = str(merged["date"].max())[:10]
    print(
        f"[OK] Parquet updated for ALL crops: {before_len} -> {after_len} rows "
        f"(+{after_len - before_len}), crops synced={unique_crops}, "
        f"mandis synced={unique_mandis}, max date: {before_max} -> {after_max}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
