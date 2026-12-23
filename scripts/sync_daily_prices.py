"""Daily Karnataka mandi price sync script for ALL crops (GitHub Actions).

Sources (all real data, no synthetic fallbacks):
1. Official data.gov.in API (resource 9ef84268) — full pagination + retries.
2. mandi-api.onrender.com keyless Agmarknet mirror:
   - Statewide latest batch
   - Per-market fetch for major Karnataka APMCs
   - Per-commodity fetch across Karnataka crops (avoids 200-row cap!)
3. Optional bulk import via `--bulk-csv <path>` for Agmarknet 2.0 CSV or
   exported KSAMB Daily Market Report CSVs.

Saves raw snapshots under data/raw/crawled/<source>/<date>/ and merges
new rows into data/processed/karnataka_history.parquet.
"""

import argparse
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
MANDI_API_URL = "https://mandi-api.onrender.com/v1/prices"
HIST_PATH = os.path.join("data", "processed", "karnataka_history.parquet")
MASTER_CROPS_PATH = os.path.join("data", "master", "crops.csv")
PAGE_LIMIT = 500
MAX_PAGES = 20
MAX_RETRIES = 3
TIMEOUT_SECONDS = 45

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
    "Doddaballa Pur APMC",
    "Arsikere APMC",
]

PRIORITY_COMMODITIES = [
    "Onion",
    "Tomato",
    "Potato",
    "Bengal Gram(Gram)(Whole)",
    "Bengal Gram Dal(Chana Dal)",
    "Ragi(Finger Millet)",
    "Maize",
    "Paddy(Common)",
    "Rice",
    "Wheat",
    "Jowar(Sorghum)",
    "Bajra(Pearl Millet/Cumbu)",
    "Arecanut(Betelnut/Supari)",
    "Coconut",
    "Copra",
    "Cotton",
    "Groundnut",
    "Dry Chillies",
    "Green Chilli",
    "Banana",
    "Turmeric",
    "Ginger(Green)",
    "Garlic",
    "Coriander(Leaves)",
    "Green Gram(Moong)(Whole)",
    "Black Gram(Urd Beans)(Whole)",
    "Red gram/Arhar/Tur(whole)",
    "Sunflower",
    "Soyabean",
    "Sugar",
    "Gur(Jaggery)",
    "Cabbage",
    "Cauliflower",
    "Carrot",
    "Beetroot",
    "Beans",
    "Brinjal",
    "Capsicum",
    "Ladies Finger",
    "Bitter gourd",
    "Bottle gourd",
    "Drumstick",
    "Lemon",
    "Orange",
    "Mango",
    "Papaya",
    "Pomegranate",
    "Chikoos(Sapota)",
    "Mousambi(Sweet Lime)",
    "Tamarind Fruit",
    "Sesamum(Sesame,Gingelly,Til)",
    "Mustard",
    "Cowpea(Lobia/Karamani)",
    "Horse Gram(Kulthi)",
    "Green Peas",
    "Sweet Potato",
    "Raddish",
    "Ridgeguard(Tori)",
    "Snakeguard",
]


def load_target_commodities() -> List[str]:
    """Load priority commodities plus additional crops from master/crops.csv."""
    seen = {c.strip().lower() for c in PRIORITY_COMMODITIES}
    crops = list(PRIORITY_COMMODITIES)
    if os.path.exists(MASTER_CROPS_PATH):
        try:
            cdf = pd.read_csv(MASTER_CROPS_PATH)
            col = "name_en" if "name_en" in cdf.columns else cdf.columns[0]
            for name in cdf[col].dropna().astype(str).tolist():
                clean = name.strip()
                if clean and clean.lower() not in seen:
                    seen.add(clean.lower())
                    crops.append(clean)
        except Exception as exc:
            print(f"[WARN] Could not read {MASTER_CROPS_PATH}: {exc}")
    # Cap at 110 crops per scheduled run so workflow stays well within time budget
    return crops[:110]


def fetch_page_with_retry(params: Dict, page_num: int) -> Dict:
    """Fetch a single page from data.gov.in with exponential backoff."""
    for attempt in range(1, MAX_RETRIES + 1):
        try:
            resp = requests.get(API_URL, params=params, timeout=TIMEOUT_SECONDS)
            if resp.status_code == 200:
                return resp.json()
            print(f"[WARN] data.gov.in page {page_num} attempt {attempt}: HTTP {resp.status_code}")
        except Exception as exc:
            print(f"[WARN] data.gov.in page {page_num} attempt {attempt} failed: {exc}")
        if attempt < MAX_RETRIES:
            wait_s = attempt * 5
            print(f"[INFO] Retrying page {page_num} in {wait_s}s...")
            time.sleep(wait_s)
    return {}


def fetch_all_karnataka_records(api_key: str) -> List[Dict]:
    """Fetch ALL Karnataka mandi price records from data.gov.in (no commodity filter)."""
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
                print(f"[INFO] Total Karnataka records on data.gov.in: {total_available}")
            except Exception:
                pass

        recs = payload.get("records", [])
        if not recs:
            break

        all_records.extend(recs)
        print(f"[INFO] data.gov.in page {page + 1}: +{len(recs)} (total: {len(all_records)})")

        if len(recs) < PAGE_LIMIT:
            break
        time.sleep(1.0)

    return all_records


def fetch_from_mandi_api() -> List[Dict]:
    """Keyless live source: fetch statewide, per-market, AND per-commodity."""
    collected: List[Dict] = []

    # 1. Statewide latest batch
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

    # 2. Per-market fetch for major Karnataka APMCs
    for mkt in KEY_KARNATAKA_MARKETS:
        try:
            rm = requests.get(
                MANDI_API_URL,
                params={"state": "Karnataka", "market": mkt, "limit": 200},
                timeout=15,
            )
            if rm.status_code == 200:
                dm = rm.json().get("data", [])
                if dm:
                    collected.extend(dm)
                    print(f"[INFO] mandi-api market '{mkt}': +{len(dm)}")
        except Exception as exc:
            print(f"[WARN] mandi-api market '{mkt}' failed: {exc}")

    # 3. Per-commodity fetch so NO crop is cut off by the 200-row API limit
    commodities = load_target_commodities()
    print(f"[INFO] Fetching per-commodity prices for {len(commodities)} crops...")
    crop_hits = 0
    for crop in commodities:
        try:
            rc = requests.get(
                MANDI_API_URL,
                params={"state": "Karnataka", "commodity": crop, "limit": 200},
                timeout=12,
            )
            if rc.status_code == 200:
                dc = rc.json().get("data", [])
                if dc:
                    collected.extend(dc)
                    crop_hits += 1
        except Exception:
            continue
        time.sleep(0.1)
    print(f"[INFO] mandi-api per-commodity: got live data for {crop_hits}/{len(commodities)} crops")

    return collected


def parse_records(records: List[Dict]) -> pd.DataFrame:
    """Convert raw data.gov.in / mandi-api records into karnataka_history schema."""
    rows = []
    for r in records:
        raw_date = str(r.get("arrival_date") or r.get("date") or "").strip()
        if "-" in raw_date and len(raw_date) >= 10 and raw_date[:4].isdigit():
            dt = pd.to_datetime(raw_date[:10], format="%Y-%m-%d", errors="coerce")
        else:
            dt = pd.to_datetime(raw_date, dayfirst=True, errors="coerce")

        modal = pd.to_numeric(r.get("modal_price"), errors="coerce")
        min_p = pd.to_numeric(r.get("min_price"), errors="coerce")
        max_p = pd.to_numeric(r.get("max_price"), errors="coerce")
        crop = str(r.get("commodity") or r.get("crop") or "").strip()
        mandi = str(r.get("market") or r.get("mandi") or "").strip()
        district = str(r.get("district") or "").strip()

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


def load_bulk_csv(csv_path: str) -> pd.DataFrame:
    """Import an official Agmarknet 2.0 or KSAMB daily market CSV export."""
    if not os.path.exists(csv_path):
        print(f"[ERROR] Bulk CSV not found: {csv_path}")
        return pd.DataFrame()
    df = pd.read_csv(csv_path)
    # Normalize common Agmarknet / KSAMB column names
    rename_map = {}
    for col in df.columns:
        low = col.strip().lower().replace("_", " ")
        if low in ("state",):
            rename_map[col] = "state"
        elif low in ("district", "district name"):
            rename_map[col] = "district"
        elif low in ("market", "market name", "mandi"):
            rename_map[col] = "market"
        elif low in ("commodity", "crop"):
            rename_map[col] = "commodity"
        elif low in ("arrival date", "price date", "date", "reported date"):
            rename_map[col] = "arrival_date"
        elif "min" in low and "price" in low:
            rename_map[col] = "min_price"
        elif "max" in low and "price" in low:
            rename_map[col] = "max_price"
        elif "modal" in low and "price" in low:
            rename_map[col] = "modal_price"
    df = df.rename(columns=rename_map)
    if "state" in df.columns:
        df = df[df["state"].astype(str).str.strip().str.lower() == "karnataka"]
    return parse_records(df.to_dict(orient="records"))


def merge_into_parquet(new_df: pd.DataFrame) -> None:
    """Deduplicate and merge new real rows into karnataka_history.parquet."""
    if new_df.empty:
        print("[INFO] No valid price rows to merge.")
        return

    unique_crops = new_df["crop"].nunique()
    unique_mandis = new_df["mandi"].nunique()
    dates_found = sorted(new_df["date"].dt.strftime("%Y-%m-%d").unique().tolist())
    print(f"[INFO] Merging {len(new_df)} valid rows across {unique_crops} crops & {unique_mandis} mandis. Latest dates: {dates_found[-5:]}")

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
        f"(+{after_len - before_len}), crops={unique_crops}, "
        f"mandis={unique_mandis}, max date: {before_max} -> {after_max}"
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="Daily Karnataka mandi price sync for all crops.")
    parser.add_argument("--bulk-csv", type=str, default=None, help="Optional Agmarknet 2.0 / KSAMB CSV to merge")
    args = parser.parse_args()

    if args.bulk_csv:
        bulk_df = load_bulk_csv(args.bulk_csv)
        merge_into_parquet(bulk_df)
        return 0

    api_key = os.environ.get("DATA_GOV_API_KEY", "").strip()
    records: List[Dict] = []
    source_name = "data_gov_in"

    if api_key:
        records = fetch_all_karnataka_records(api_key)
    else:
        print("[WARN] DATA_GOV_API_KEY is not set. Using keyless mandi-api source.")

    # Always supplement or fall back to mandi-api (statewide + per-market + per-commodity)
    fallback_records = fetch_from_mandi_api()
    if fallback_records:
        records.extend(fallback_records)
        if not api_key:
            source_name = "mandi_api"

    if not records:
        print("[INFO] No new records fetched from data.gov.in or mandi-api. Leaving parquet unchanged.")
        return 0

    today_str = datetime.utcnow().strftime("%Y-%m-%d")
    out_dir = os.path.join("data", "raw", "crawled", source_name, today_str)
    os.makedirs(out_dir, exist_ok=True)
    out_file = os.path.join(out_dir, "live_latest_karnataka.json")
    with open(out_file, "w", encoding="utf-8") as f:
        json.dump({"fetched_at": today_str, "records": records}, f)
    print(f"[INFO] Saved raw snapshot to {out_file}")

    new_df = parse_records(records)
    merge_into_parquet(new_df)
    return 0


if __name__ == "__main__":
    sys.exit(main())
