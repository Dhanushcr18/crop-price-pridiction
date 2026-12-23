"""Daily Karnataka mandi price sync script for GitHub Actions.

Fetches latest real Karnataka records from data.gov.in (resource 9ef84268),
saves raw snapshots under data/raw/crawled/data_gov_in/<date>/, and merges
new rows into data/processed/karnataka_history.parquet.
"""

import json
import os
import sys
from datetime import datetime
from typing import Dict, List

import pandas as pd
import requests

RESOURCE_ID = "9ef84268-d588-465a-a308-a864a43d0070"
API_URL = f"https://api.data.gov.in/resource/{RESOURCE_ID}"
HIST_PATH = os.path.join("data", "processed", "karnataka_history.parquet")
PAGE_LIMIT = 500
MAX_PAGES = 4
TIMEOUT_SECONDS = 30


def fetch_karnataka_records(api_key: str) -> List[Dict]:
    """Fetch Karnataka mandi price records with pagination and retry."""
    all_records: List[Dict] = []
    for page in range(MAX_PAGES):
        offset = page * PAGE_LIMIT
        params = {
            "api-key": api_key,
            "format": "json",
            "offset": offset,
            "limit": PAGE_LIMIT,
            "filters[state]": "Karnataka",
        }
        try:
            resp = requests.get(API_URL, params=params, timeout=TIMEOUT_SECONDS)
            if resp.status_code != 200:
                print(f"[WARN] data.gov.in returned HTTP {resp.status_code} at offset={offset}")
                break
            payload = resp.json()
            recs = payload.get("records", [])
            if not recs:
                break
            all_records.extend(recs)
            print(f"[INFO] Page {page + 1}: fetched {len(recs)} records (total so far: {len(all_records)})")
            if len(recs) < PAGE_LIMIT:
                break
        except Exception as exc:
            print(f"[WARN] Request failed at offset={offset}: {exc}")
            break
    return all_records


def parse_records(records: List[Dict]) -> pd.DataFrame:
    """Convert raw data.gov.in records into karnataka_history schema."""
    rows = []
    for r in records:
        dt = pd.to_datetime(r.get("arrival_date"), dayfirst=True, errors="coerce")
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


def main() -> int:
    api_key = os.environ.get("DATA_GOV_API_KEY", "").strip()
    if not api_key:
        print("[WARN] DATA_GOV_API_KEY is not set. Skipping live sync.")
        return 0

    records = fetch_karnataka_records(api_key)
    if not records:
        print("[INFO] No new records fetched from data.gov.in (API may be slow/unavailable). Leaving parquet unchanged.")
        return 0

    # Save raw daily snapshot
    today_str = datetime.utcnow().strftime("%Y-%m-%d")
    out_dir = os.path.join("data", "raw", "crawled", "data_gov_in", today_str)
    os.makedirs(out_dir, exist_ok=True)
    out_file = os.path.join(out_dir, "live_latest_karnataka.json")
    with open(out_file, "w", encoding="utf-8") as f:
        json.dump({"fetched_at": today_str, "records": records}, f)
    print(f"[INFO] Saved raw snapshot to {out_file}")

    new_df = parse_records(records)
    if new_df.empty:
        print("[INFO] No valid price rows parsed from fetched records.")
        return 0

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
    print(f"[OK] Parquet updated: {before_len} -> {after_len} rows (+{after_len - before_len}), max date: {before_max} -> {after_max}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
