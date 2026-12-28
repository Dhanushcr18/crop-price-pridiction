"""Area reports repository and official area statistics loader.

Manages farmer-reported acreage with device hashing, anomaly flagging,
and official agricultural statistics loading from NHB / DES.
"""

import os
import logging
import sqlite3
import hashlib
from datetime import datetime
from typing import Dict, Any, Optional, List, Tuple
import pandas as pd
import yaml

from src.data.units import acres_to_hectares, hectares_to_acres

logger = logging.getLogger(__name__)


class AreaRepository:
    def __init__(self, config_path: str = "config.yaml"):
        with open(config_path, "r", encoding="utf-8") as f:
            self.config = yaml.safe_load(f)

        area_cfg = self.config.get("area_outlook", {})
        self.db_path = area_cfg.get("db_path", "data/area_reports.db")
        self.official_data_path = area_cfg.get(
            "official_data_path", "data/raw/official_crop_area/onion_area_production.csv"
        )
        self.max_acres = float(area_cfg.get("max_single_entry_acres", 500.0))
        self.min_entries_threshold = int(area_cfg.get("min_farmer_entries_threshold", 30))
        self.min_coverage_pct_threshold = float(area_cfg.get("min_coverage_pct_threshold", 5.0))
        self.known_districts = list(area_cfg.get("known_districts", []))
        self.known_seasons = area_cfg.get("known_seasons", ["Kharif", "Late Kharif", "Rabi", "Summer", "Total"])

        # Load all 31 Karnataka districts from master_districts CSV if available
        master_districts_path = self.config.get("paths", {}).get("master_districts", "data/master/districts.csv")
        if os.path.exists(master_districts_path):
            try:
                dist_df = pd.read_csv(master_districts_path)
                for name in dist_df["name_en"].dropna().astype(str).tolist():
                    if name not in self.known_districts:
                        self.known_districts.append(name)
            except Exception:
                pass

        self.district_aliases = {
            "bagalkot": "Bagalakote",
            "bellary": "Ballari",
            "belgaum": "Belagavi",
            "bijapur": "Vijayapura",
            "gulbarga": "Kalaburagi",
            "shimoga": "Shivamogga",
            "mysore": "Mysuru",
            "tumkur": "Tumakuru",
            "chikmagalur": "Chikkamagaluru",
            "chikkaballapur": "Chikkaballapura",
            "bangalore urban": "Bengaluru Urban",
            "bangalore rural": "Bengaluru Rural",
            "chamrajnagar": "Chamarajanagar",
            "davangere": "Davanagere",
            "mangalore": "Dakshina Kannada",
        }

        # Load all crops from master_crops CSV if available
        self.known_crops: List[str] = ["Onion"]
        master_crops_path = self.config.get("paths", {}).get("master_crops", "data/master/crops.csv")
        if os.path.exists(master_crops_path):
            try:
                crop_df = pd.read_csv(master_crops_path)
                for name in crop_df["name_en"].dropna().astype(str).tolist():
                    if name not in self.known_crops:
                        self.known_crops.append(name)
            except Exception:
                pass
        
        # Use persistent PostgreSQL when DATABASE_URL is configured (survives Render redeploys/sleeps)
        self.database_url = os.environ.get("DATABASE_URL", "").strip()
        if self.database_url.startswith("postgres://"):
            self.database_url = "postgresql://" + self.database_url[len("postgres://"):]
        self.use_postgres = bool(self.database_url)
        self._pg_initialized = False

        # Ensure DB directory exists and schema is initialized
        if not self.use_postgres:
            os.makedirs(os.path.dirname(self.db_path) or ".", exist_ok=True)
            self._init_db()
        else:
            try:
                self._init_db()
            except Exception as e:
                logger.error(
                    "PostgreSQL init failed during startup (will retry lazily on DB queries): %s",
                    e,
                )

    def _connect(self):
        """Return a database connection (PostgreSQL if DATABASE_URL set, else SQLite)."""
        if self.use_postgres:
            import psycopg2
            conn = psycopg2.connect(self.database_url, connect_timeout=5)
            if not self._pg_initialized:
                self._ensure_pg_schema(conn)
            return conn
        return sqlite3.connect(self.db_path)

    def _ensure_pg_schema(self, conn):
        """Create farmer_area_reports table in PostgreSQL if it does not exist yet."""
        cursor = conn.cursor()
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS farmer_area_reports (
                id SERIAL PRIMARY KEY,
                crop TEXT NOT NULL DEFAULT 'Onion',
                district TEXT NOT NULL,
                taluk TEXT NOT NULL DEFAULT '',
                village TEXT NOT NULL DEFAULT '',
                season TEXT NOT NULL,
                year TEXT NOT NULL,
                acres DOUBLE PRECISION NOT NULL,
                device_id_hash TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                is_anomaly INTEGER DEFAULT 0,
                anomaly_reason TEXT,
                UNIQUE(device_id_hash, crop, district, taluk, village, season, year)
            )
        """)
        conn.commit()
        self._pg_initialized = True

    def _exec(self, cursor, query: str, params: Tuple = ()):
        """Execute a parameterized query cleanly on either PostgreSQL or SQLite."""
        sql = query.replace("?", "%s") if self.use_postgres else query
        return cursor.execute(sql, params)

    def _init_db(self):
        """Initialize farmer_area_reports table in PostgreSQL or SQLite."""
        if self.use_postgres:
            import psycopg2
            conn = psycopg2.connect(self.database_url, connect_timeout=5)
            try:
                self._ensure_pg_schema(conn)
            finally:
                conn.close()
            return

        with sqlite3.connect(self.db_path) as conn:
            cursor = conn.cursor()
            cursor.execute(
                "SELECT name FROM sqlite_master WHERE type='table' AND name='farmer_area_reports'"
            )
            table_exists = cursor.fetchone() is not None

            if not table_exists:
                conn.execute("""
                    CREATE TABLE farmer_area_reports (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        crop TEXT NOT NULL DEFAULT 'Onion',
                        district TEXT NOT NULL,
                        taluk TEXT NOT NULL DEFAULT '',
                        village TEXT NOT NULL DEFAULT '',
                        season TEXT NOT NULL,
                        year TEXT NOT NULL,
                        acres REAL NOT NULL,
                        device_id_hash TEXT NOT NULL,
                        created_at TIMESTAMP NOT NULL,
                        updated_at TIMESTAMP NOT NULL,
                        is_anomaly INTEGER DEFAULT 0,
                        anomaly_reason TEXT,
                        UNIQUE(device_id_hash, crop, district, taluk, village, season, year)
                    )
                """)
            else:
                cursor.execute("PRAGMA table_info(farmer_area_reports)")
                cols = {row[1] for row in cursor.fetchall()}
                if "crop" not in cols or "taluk" not in cols or "village" not in cols:
                    conn.execute("""
                        CREATE TABLE farmer_area_reports_new (
                            id INTEGER PRIMARY KEY AUTOINCREMENT,
                            crop TEXT NOT NULL DEFAULT 'Onion',
                            district TEXT NOT NULL,
                            taluk TEXT NOT NULL DEFAULT '',
                            village TEXT NOT NULL DEFAULT '',
                            season TEXT NOT NULL,
                            year TEXT NOT NULL,
                            acres REAL NOT NULL,
                            device_id_hash TEXT NOT NULL,
                            created_at TIMESTAMP NOT NULL,
                            updated_at TIMESTAMP NOT NULL,
                            is_anomaly INTEGER DEFAULT 0,
                            anomaly_reason TEXT,
                            UNIQUE(device_id_hash, crop, district, taluk, village, season, year)
                        )
                    """)
                    conn.execute("""
                        INSERT INTO farmer_area_reports_new (
                            id, crop, district, taluk, village, season, year, acres,
                            device_id_hash, created_at, updated_at, is_anomaly, anomaly_reason
                        )
                        SELECT
                            id, 'Onion', district, '', '', season, year, acres,
                            device_id_hash, created_at, updated_at, is_anomaly, anomaly_reason
                        FROM farmer_area_reports
                    """)
                    conn.execute("DROP TABLE farmer_area_reports")
                    conn.execute("ALTER TABLE farmer_area_reports_new RENAME TO farmer_area_reports")
            conn.commit()

    @staticmethod
    def hash_device_id(device_id: str) -> str:
        """Hash device_id using SHA-256 to protect privacy."""
        if not device_id:
            device_id = "unknown_device"
        return hashlib.sha256(device_id.encode("utf-8")).hexdigest()

    def normalize_district(self, district: str) -> str:
        """Normalize district name against known Karnataka districts and common aliases."""
        raw = (district or "").strip()
        low = raw.lower()
        canonical = self.district_aliases.get(low, raw)
        for kd in self.known_districts:
            if kd.lower() == canonical.lower() or kd.lower() == low:
                return kd
        raise ValueError(
            f"Unknown district '{district}'. Valid Karnataka districts include: {', '.join(self.known_districts[:6])}..."
        )

    def normalize_crop(self, crop: Optional[str]) -> str:
        """Normalize crop name against master_crops, defaulting to Onion."""
        raw = (crop or "").strip()
        if not raw:
            return "Onion"
        for kc in self.known_crops:
            if kc.lower() == raw.lower():
                return kc
        return raw

    def submit_report(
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
        """Validate, check anomalies, and upsert a farmer area report.
        
        Hard rules:
        - acres > 0 and <= max_acres (500)
        - known district
        - one entry per device per crop, district, taluk, village, season, year (updates if existing)
        - no personal data stored; device_id is hashed
        """
        # 1. Validation
        if acres <= 0:
            raise ValueError(f"Acres must be greater than zero, got {acres}")
        if acres > self.max_acres:
            raise ValueError(
                f"Reported area ({acres:.1f} acres) exceeds the single-holding limit of {self.max_acres:.0f} acres. "
                f"Please verify your land size."
            )

        matched_district = self.normalize_district(district)
        matched_crop = self.normalize_crop(crop)
        clean_taluk = (taluk or "").strip()
        clean_village = (village or "").strip()

        # Normalize season
        matched_season = None
        for ks in self.known_seasons:
            if ks.lower() == season.strip().lower():
                matched_season = ks
                break
        matched_season = matched_season or season.strip()

        device_hash = self.hash_device_id(device_id)
        now = datetime.utcnow().isoformat()

        # 2. Anomaly Checks
        is_anomaly = 0
        anomaly_reasons = []

        conn = self._connect()
        try:
            cursor = conn.cursor()

            # Check frequency from this device
            self._exec(
                cursor,
                "SELECT COUNT(*) FROM farmer_area_reports WHERE device_id_hash = ?",
                (device_hash,)
            )
            device_reports_count = cursor.fetchone()[0]
            if device_reports_count >= 10:
                is_anomaly = 1
                anomaly_reasons.append("High report frequency from single device")

            # Check if updating an existing record
            self._exec(
                cursor,
                """SELECT id, acres FROM farmer_area_reports
                   WHERE device_id_hash = ? AND LOWER(crop) = LOWER(?) AND district = ?
                     AND LOWER(taluk) = LOWER(?) AND LOWER(village) = LOWER(?)
                     AND season = ? AND year = ?""",
                (device_hash, matched_crop, matched_district, clean_taluk, clean_village, matched_season, str(year))
            )
            existing = cursor.fetchone()

            if existing:
                record_id, prev_acres = existing
                if abs(acres - prev_acres) > 200:
                    is_anomaly = 1
                    anomaly_reasons.append(f"Drastic acreage change ({prev_acres} -> {acres})")

                self._exec(cursor, """
                    UPDATE farmer_area_reports
                    SET acres = ?, updated_at = ?, is_anomaly = ?, anomaly_reason = ?
                    WHERE id = ?
                """, (acres, now, is_anomaly, "; ".join(anomaly_reasons) if anomaly_reasons else None, record_id))
                action = "updated"
            else:
                if self.use_postgres:
                    self._exec(cursor, """
                        INSERT INTO farmer_area_reports (
                            crop, district, taluk, village, season, year, acres,
                            device_id_hash, created_at, updated_at, is_anomaly, anomaly_reason
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        RETURNING id
                    """, (
                        matched_crop, matched_district, clean_taluk, clean_village,
                        matched_season, str(year), acres, device_hash, now, now,
                        is_anomaly, "; ".join(anomaly_reasons) if anomaly_reasons else None
                    ))
                    record_id = cursor.fetchone()[0]
                else:
                    self._exec(cursor, """
                        INSERT INTO farmer_area_reports (
                            crop, district, taluk, village, season, year, acres,
                            device_id_hash, created_at, updated_at, is_anomaly, anomaly_reason
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """, (
                        matched_crop, matched_district, clean_taluk, clean_village,
                        matched_season, str(year), acres, device_hash, now, now,
                        is_anomaly, "; ".join(anomaly_reasons) if anomaly_reasons else None
                    ))
                    record_id = cursor.lastrowid
                action = "created"

            conn.commit()
        finally:
            conn.close()

        return {
            "status": "success",
            "action": action,
            "record_id": record_id,
            "crop": matched_crop,
            "district": matched_district,
            "taluk": clean_taluk,
            "village": clean_village,
            "season": matched_season,
            "year": str(year),
            "reported_acres": acres,
            "reported_hectares": round(acres_to_hectares(acres), 2),
            "is_anomaly": bool(is_anomaly),
            "timestamp": now
        }

    def get_farmer_reports_summary(
        self,
        district: str,
        season: str,
        year: str,
        crop: str = "Onion",
        taluk: Optional[str] = None,
        village: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Aggregate farmer-reported acreage for a crop, district (and optional taluk/village), season, and year."""
        matched_crop = self.normalize_crop(crop)
        conn = self._connect()
        try:
            cursor = conn.cursor()
            self._exec(cursor, """
                SELECT COUNT(*), COALESCE(SUM(acres), 0.0)
                FROM farmer_area_reports
                WHERE LOWER(crop) = LOWER(?) AND LOWER(district) = LOWER(?) AND LOWER(season) = LOWER(?) AND year = ?
                  AND is_anomaly = 0
            """, (matched_crop, district, season, str(year)))
            count, total_acres = cursor.fetchone()

            taluk_count = None
            taluk_acres = None
            if taluk and taluk.strip():
                self._exec(cursor, """
                    SELECT COUNT(*), COALESCE(SUM(acres), 0.0)
                    FROM farmer_area_reports
                    WHERE LOWER(crop) = LOWER(?) AND LOWER(district) = LOWER(?)
                      AND LOWER(taluk) = LOWER(?) AND LOWER(season) = LOWER(?) AND year = ?
                      AND is_anomaly = 0
                """, (matched_crop, district, taluk.strip(), season, str(year)))
                t_c, t_a = cursor.fetchone()
                taluk_count = int(t_c)
                taluk_acres = float(t_a)
        finally:
            conn.close()

        return {
            "crop": matched_crop,
            "district": district,
            "taluk": taluk.strip() if taluk else None,
            "village": village.strip() if village else None,
            "season": season,
            "year": str(year),
            "entry_count": int(count),
            "total_reported_acres": float(total_acres),
            "avg_acres": round(float(total_acres) / int(count), 2) if int(count) > 0 else 0.0,
            "total_reported_hectares": round(acres_to_hectares(total_acres), 2),
            "taluk_entry_count": taluk_count,
            "taluk_reported_acres": taluk_acres,
        }

    def get_district_acreage_breakdown(
        self,
        crop: str = "Onion",
        season: Optional[str] = None,
        year: str = "2024-25",
    ) -> List[Dict[str, Any]]:
        """Return district-wise farmer report counts, total acres, and average acres for a crop/year."""
        matched_crop = self.normalize_crop(crop)
        conn = self._connect()
        try:
            cursor = conn.cursor()
            if season and season.strip().lower() != "all":
                self._exec(cursor, """
                    SELECT district, COUNT(*), COALESCE(SUM(acres), 0.0), COALESCE(AVG(acres), 0.0)
                    FROM farmer_area_reports
                    WHERE LOWER(crop) = LOWER(?) AND LOWER(season) = LOWER(?) AND year = ?
                      AND is_anomaly = 0
                    GROUP BY district
                    ORDER BY AVG(acres) DESC, COUNT(*) DESC
                """, (matched_crop, season.strip(), str(year)))
            else:
                self._exec(cursor, """
                    SELECT district, COUNT(*), COALESCE(SUM(acres), 0.0), COALESCE(AVG(acres), 0.0)
                    FROM farmer_area_reports
                    WHERE LOWER(crop) = LOWER(?) AND year = ?
                      AND is_anomaly = 0
                    GROUP BY district
                    ORDER BY AVG(acres) DESC, COUNT(*) DESC
                """, (matched_crop, str(year)))
            rows = cursor.fetchall()
        finally:
            conn.close()

        return [
            {
                "district": str(r[0]),
                "entry_count": int(r[1]),
                "total_acres": round(float(r[2]), 2),
                "avg_acres": round(float(r[3]), 2),
            }
            for r in rows
        ]

    def get_officer_review_data(
        self,
        district: str = "Mysuru",
        limit: int = 20,
        crop: Optional[str] = None,
        taluk: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Fetch anonymized farmer submissions and statistics for FPO officer review."""
        where_clauses: List[str] = []
        filter_params: List[Any] = []

        if district and district.strip() and district.strip().lower() not in ("all", "all districts"):
            where_clauses.append("LOWER(district) = LOWER(?)")
            filter_params.append(district.strip())
        if crop and crop.strip() and crop.strip().lower() not in ("all", "all crops"):
            where_clauses.append("LOWER(crop) = LOWER(?)")
            filter_params.append(crop.strip())
        if taluk and taluk.strip() and taluk.strip().lower() not in ("all", "all taluks"):
            where_clauses.append("LOWER(taluk) = LOWER(?)")
            filter_params.append(taluk.strip())

        where_sql = f"WHERE {' AND '.join(where_clauses)}" if where_clauses else ""
        valid_where_sql = (
            f"WHERE {' AND '.join(where_clauses + ['is_anomaly = 0'])}"
            if where_clauses
            else "WHERE is_anomaly = 0"
        )
        anomaly_where_sql = (
            f"WHERE {' AND '.join(where_clauses + ['is_anomaly = 1'])}"
            if where_clauses
            else "WHERE is_anomaly = 1"
        )

        conn = self._connect()
        try:
            cursor = conn.cursor()
            self._exec(cursor, f"""
                SELECT COUNT(*), COALESCE(SUM(acres), 0.0)
                FROM farmer_area_reports
                {valid_where_sql}
            """, tuple(filter_params))
            valid_count, valid_acres = cursor.fetchone()

            self._exec(cursor, f"""
                SELECT COUNT(*)
                FROM farmer_area_reports
                {anomaly_where_sql}
            """, tuple(filter_params))
            anomaly_count = cursor.fetchone()[0]

            row_params = list(filter_params) + [limit]
            self._exec(cursor, f"""
                SELECT device_id_hash, acres, crop, district, taluk, village, season, year, is_anomaly, anomaly_reason, created_at
                FROM farmer_area_reports
                {where_sql}
                ORDER BY created_at DESC
                LIMIT ?
            """, tuple(row_params))
            rows = cursor.fetchall()
        finally:
            conn.close()

        submissions = []
        for r in rows:
            dev_hash = str(r[0])
            acres_val = float(r[1])
            hectares_val = round(acres_to_hectares(acres_val), 2)
            masked_hash = f"{dev_hash[:4]}...{dev_hash[-4:]}" if len(dev_hash) >= 8 else dev_hash
            submissions.append({
                "device_hash": masked_hash,
                "acres": acres_val,
                "hectares": hectares_val,
                "crop": str(r[2] or "Onion"),
                "district": str(r[3]),
                "taluk": str(r[4] or ""),
                "village": str(r[5] or ""),
                "season": str(r[6]),
                "year": str(r[7]),
                "is_anomaly": bool(r[8]),
                "anomaly_reason": str(r[9]) if r[9] else None,
                "created_at": str(r[10])
            })

        return {
            "total_valid_submissions": int(valid_count),
            "total_reported_acres": float(valid_acres),
            "flagged_anomalies": int(anomaly_count),
            "submissions": submissions
        }

    def get_reports_by_device(self, device_id: str) -> List[Dict[str, Any]]:
        """Return only the area reports submitted by this specific device_id (hashed)."""
        if not device_id or not str(device_id).strip():
            return []
        dev_hash = self.hash_device_id(str(device_id).strip())
        conn = self._connect()
        try:
            cursor = conn.cursor()
            self._exec(cursor, """
                SELECT id, crop, district, taluk, village, season, year, acres, is_anomaly, created_at, updated_at
                FROM farmer_area_reports
                WHERE device_id_hash = ?
                ORDER BY updated_at DESC, id DESC
            """, (dev_hash,))
            rows = cursor.fetchall()
        finally:
            conn.close()

        return [
            {
                "id": int(r[0]),
                "crop": str(r[1] or "Onion"),
                "district": str(r[2]),
                "taluk": str(r[3] or ""),
                "village": str(r[4] or ""),
                "season": str(r[5]),
                "year": str(r[6]),
                "acres": float(r[7]),
                "is_anomaly": bool(r[8]),
                "created_at": str(r[9]),
                "updated_at": str(r[10]),
            }
            for r in rows
        ]

    def delete_report_by_device(self, report_id: int, device_id: str) -> bool:
        """Delete a single report ONLY if it belongs to the given device_id."""
        if not device_id or not str(device_id).strip():
            return False
        dev_hash = self.hash_device_id(str(device_id).strip())
        conn = self._connect()
        try:
            cursor = conn.cursor()
            self._exec(cursor, """
                DELETE FROM farmer_area_reports
                WHERE id = ? AND device_id_hash = ?
            """, (int(report_id), dev_hash))
            deleted = cursor.rowcount > 0
            conn.commit()
            return deleted
        finally:
            conn.close()

    def get_crop_area_overview(
        self,
        district: Optional[str] = None,
        taluk: Optional[str] = None,
        village: Optional[str] = None,
        season: Optional[str] = None,
        year: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Return aggregated crop area overview, graphs data, and analysis for district/village."""
        matched_district = None
        if district and district.strip() and district.strip().lower() != "all":
            try:
                matched_district = self.normalize_district(district)
            except ValueError:
                matched_district = district.strip()

        clean_taluk = taluk.strip() if taluk and taluk.strip() and taluk.strip().lower() != "all" else None
        clean_village = village.strip() if village and village.strip() and village.strip().lower() != "all" else None
        clean_season = season.strip() if season and season.strip() and season.strip().lower() != "all" else None
        clean_year = str(year).strip() if year and str(year).strip() and str(year).strip().lower() != "all" else None

        where_clauses = ["is_anomaly = 0"]
        params: List[Any] = []
        if matched_district:
            where_clauses.append("LOWER(district) = LOWER(?)")
            params.append(matched_district)
        if clean_taluk:
            where_clauses.append("LOWER(taluk) = LOWER(?)")
            params.append(clean_taluk)
        if clean_village:
            where_clauses.append("LOWER(village) = LOWER(?)")
            params.append(clean_village)
        if clean_season:
            where_clauses.append("LOWER(season) = LOWER(?)")
            params.append(clean_season)
        if clean_year:
            where_clauses.append("year = ?")
            params.append(clean_year)

        where_sql = f"WHERE {' AND '.join(where_clauses)}"

        conn = self._connect()
        try:
            cursor = conn.cursor()

            # Overall totals for the filtered selection
            self._exec(cursor, f"""
                SELECT COUNT(*), COALESCE(SUM(acres), 0.0), COUNT(DISTINCT LOWER(crop))
                FROM farmer_area_reports
                {where_sql}
            """, tuple(params))
            total_reports, total_acres, unique_crops = cursor.fetchone()
            total_reports = int(total_reports or 0)
            total_acres = round(float(total_acres or 0.0), 2)
            unique_crops = int(unique_crops or 0)

            # Crop-wise aggregation
            self._exec(cursor, f"""
                SELECT MIN(crop), COUNT(*), COALESCE(SUM(acres), 0.0), COALESCE(AVG(acres), 0.0),
                       COALESCE(MIN(acres), 0.0), COALESCE(MAX(acres), 0.0)
                FROM farmer_area_reports
                {where_sql}
                GROUP BY LOWER(crop)
                ORDER BY SUM(acres) DESC, COUNT(*) DESC
            """, tuple(params))
            crop_rows = cursor.fetchall()

            # Season-wise aggregation for the filtered selection
            self._exec(cursor, f"""
                SELECT MIN(season), COUNT(*), COALESCE(SUM(acres), 0.0)
                FROM farmer_area_reports
                {where_sql}
                GROUP BY LOWER(season)
                ORDER BY SUM(acres) DESC
            """, tuple(params))
            season_rows = cursor.fetchall()

            # All districts with reports (unfiltered by district/village, optionally filtered by season/year)
            dist_where = ["is_anomaly = 0"]
            dist_params: List[Any] = []
            if clean_season:
                dist_where.append("LOWER(season) = LOWER(?)")
                dist_params.append(clean_season)
            if clean_year:
                dist_where.append("year = ?")
                dist_params.append(clean_year)
            self._exec(cursor, f"""
                SELECT MIN(district), COUNT(*), COALESCE(SUM(acres), 0.0), COUNT(DISTINCT LOWER(crop))
                FROM farmer_area_reports
                WHERE {' AND '.join(dist_where)}
                GROUP BY LOWER(district)
                ORDER BY SUM(acres) DESC, COUNT(*) DESC
            """, tuple(dist_params))
            district_rows = cursor.fetchall()

            # Village-wise breakdown within selected district (or overall if no district)
            v_where = ["is_anomaly = 0"]
            v_params: List[Any] = []
            if matched_district:
                v_where.append("LOWER(district) = LOWER(?)")
                v_params.append(matched_district)
            if clean_taluk:
                v_where.append("LOWER(taluk) = LOWER(?)")
                v_params.append(clean_taluk)
            if clean_season:
                v_where.append("LOWER(season) = LOWER(?)")
                v_params.append(clean_season)
            if clean_year:
                v_where.append("year = ?")
                v_params.append(clean_year)
            self._exec(cursor, f"""
                SELECT MIN(district), MIN(taluk), MIN(village), COUNT(*), COALESCE(SUM(acres), 0.0), COUNT(DISTINCT LOWER(crop))
                FROM farmer_area_reports
                WHERE {' AND '.join(v_where)}
                GROUP BY LOWER(district), LOWER(taluk), LOWER(village)
                ORDER BY SUM(acres) DESC, COUNT(*) DESC
            """, tuple(v_params))
            village_rows = cursor.fetchall()
        finally:
            conn.close()

        crops_list = []
        for r in crop_rows:
            c_acres = round(float(r[2] or 0.0), 2)
            share_pct = round((c_acres / total_acres) * 100.0, 1) if total_acres > 0 else 0.0
            crops_list.append({
                "crop": str(r[0]),
                "report_count": int(r[1]),
                "total_acres": c_acres,
                "total_hectares": round(acres_to_hectares(c_acres), 2),
                "avg_acres": round(float(r[3] or 0.0), 2),
                "min_acres": round(float(r[4] or 0.0), 2),
                "max_acres": round(float(r[5] or 0.0), 2),
                "share_pct": share_pct,
            })

        seasons_list = []
        for r in season_rows:
            s_acres = round(float(r[2] or 0.0), 2)
            seasons_list.append({
                "season": str(r[0]),
                "report_count": int(r[1]),
                "total_acres": s_acres,
                "share_pct": round((s_acres / total_acres) * 100.0, 1) if total_acres > 0 else 0.0,
            })

        available_districts = [
            {
                "district": str(r[0]),
                "report_count": int(r[1]),
                "total_acres": round(float(r[2] or 0.0), 2),
                "unique_crops": int(r[3]),
            }
            for r in district_rows
        ]

        village_breakdown = []
        for r in village_rows:
            v_name = str(r[2] or "").strip()
            t_name = str(r[1] or "").strip()
            village_breakdown.append({
                "district": str(r[0]),
                "taluk": t_name,
                "village": v_name if v_name else "Unspecified",
                "is_unspecified": not bool(v_name),
                "report_count": int(r[3]),
                "total_acres": round(float(r[4] or 0.0), 2),
                "unique_crops": int(r[5]),
            })

        top_crop = crops_list[0]["crop"] if crops_list else None
        top_crop_acres = crops_list[0]["total_acres"] if crops_list else 0.0
        top_crop_share = crops_list[0]["share_pct"] if crops_list else 0.0
        avg_holding = round(total_acres / total_reports, 2) if total_reports > 0 else 0.0

        # Build concise analysis insights from the real aggregated data
        location_label = ", ".join(
            [p for p in [clean_village, clean_taluk, matched_district or "All Karnataka Districts"] if p]
        )
        insights: List[str] = []
        if total_reports == 0:
            insights.append(f"No farmer crop area reports recorded yet for {location_label}.")
        else:
            if top_crop:
                if top_crop_share >= 70:
                    insights.append(
                        f"High concentration: {top_crop} accounts for {top_crop_share:.1f}% ({top_crop_acres:,.1f} acres) of total reported area in {location_label}."
                    )
                else:
                    insights.append(
                        f"Leading crop: {top_crop} covers {top_crop_acres:,.1f} acres ({top_crop_share:.1f}% share) across {location_label}."
                    )
            if unique_crops == 1:
                insights.append("Only 1 crop has been reported for this selection so far.")
            else:
                insights.append(f"Crop diversity: {unique_crops} different crops are cultivated across {total_acres:,.1f} total acres.")
            insights.append(
                f"Average reported plot size is {avg_holding:,.1f} acres across {total_reports} valid farmer report(s)."
            )
            if seasons_list:
                dom_season = seasons_list[0]
                insights.append(
                    f"Dominant season: {dom_season['season']} represents {dom_season['share_pct']:.1f}% ({dom_season['total_acres']:,.1f} acres) of reported area."
                )
            if total_reports < self.min_entries_threshold:
                insights.append(
                    f"Small sample notice: {total_reports} report(s) available (recommended minimum {self.min_entries_threshold} for high confidence)."
                )

        return {
            "district": matched_district or "All",
            "taluk": clean_taluk or "All",
            "village": clean_village or "All",
            "season": clean_season or "All",
            "year": clean_year or "All",
            "total_acres": total_acres,
            "total_hectares": round(acres_to_hectares(total_acres), 2),
            "total_reports": total_reports,
            "unique_crops": unique_crops,
            "avg_holding_acres": avg_holding,
            "top_crop": top_crop,
            "top_crop_acres": top_crop_acres,
            "top_crop_share_pct": top_crop_share,
            "crops": crops_list,
            "seasons": seasons_list,
            "available_districts": available_districts,
            "village_breakdown": village_breakdown,
            "insights": insights,
            "too_few_reports": total_reports < self.min_entries_threshold,
            "min_entries_threshold": self.min_entries_threshold,
        }

    def load_official_dataset(self) -> pd.DataFrame:
        """Load official NHB/DES onion statistics with provenance check."""
        if not os.path.exists(self.official_data_path):
            raise FileNotFoundError(f"Official area dataset not found at {self.official_data_path}")

        df = pd.read_csv(self.official_data_path)
        # Verify provenance
        if "data_provenance" in df.columns:
            non_real = df[df["data_provenance"] != "real"]
            if len(non_real) > 0 and not self.config.get("allow_synthetic_training", False):
                raise ValueError("Official area dataset contains non-real rows!")

        return df

    def get_official_area_metrics(
        self, region_name: str, level: str, season: str, year: str, crop: str = "Onion"
    ) -> Optional[Dict[str, Any]]:
        """Look up official area/production for a specific region, season, and year.
        
        Currently official NHB/DES area statistics are loaded for Onion.
        Calculates 5-year baseline average and comparisons.
        """
        if (crop or "Onion").strip().lower() != "onion":
            return None
        df = self.load_official_dataset()
        
        # Filter matching region and level
        mask_region = (df["level"] == level) & (df["region_name"].str.lower() == region_name.lower())
        reg_df = df[mask_region]

        if reg_df.empty:
            return None

        # Try specific season, fallback to Total if season-specific not present
        season_match = reg_df[reg_df["season"].str.lower() == season.lower()]
        target_df = season_match if not season_match.empty else reg_df[reg_df["season"] == "Total"]

        # Exact year record
        year_row = target_df[target_df["year"] == year]
        if year_row.empty:
            # Try latest available year in target_df
            if target_df.empty:
                return None
            year_row = target_df.sort_values(by="year", ascending=False).iloc[0:1]
            actual_year_used = year_row["year"].values[0]
        else:
            actual_year_used = year

        current = year_row.iloc[0]
        curr_ha = float(current["area_hectares"])
        curr_acres = hectares_to_acres(curr_ha)
        curr_prod = float(current["production_tonnes"])
        curr_yield = float(current["yield_tonnes_per_ha"])

        # 5-year history for baseline
        hist_rows = target_df[target_df["year"] != actual_year_used].tail(5)
        if len(hist_rows) > 0:
            avg_5yr_ha = float(hist_rows["area_hectares"].mean())
            avg_5yr_prod = float(hist_rows["production_tonnes"].mean())
        else:
            avg_5yr_ha = curr_ha
            avg_5yr_prod = curr_prod

        avg_5yr_acres = hectares_to_acres(avg_5yr_ha)

        # Supply signal ratio vs 5-year average
        area_ratio = curr_ha / avg_5yr_ha if avg_5yr_ha > 0 else 1.0
        prod_ratio = curr_prod / avg_5yr_prod if avg_5yr_prod > 0 else 1.0

        higher_thresh = self.config.get("area_outlook", {}).get("supply_signal_thresholds", {}).get("higher_ratio", 1.05)
        lower_thresh = self.config.get("area_outlook", {}).get("supply_signal_thresholds", {}).get("lower_ratio", 0.95)

        if prod_ratio >= higher_thresh:
            signal_category = "higher"
        elif prod_ratio <= lower_thresh:
            signal_category = "lower"
        else:
            signal_category = "normal"

        # 5-year historical series for charts
        history_series = []
        for _, r in target_df.tail(5).iterrows():
            history_series.append({
                "year": str(r["year"]),
                "season": str(r["season"]),
                "area_hectares": float(r["area_hectares"]),
                "area_acres": round(hectares_to_acres(float(r["area_hectares"])), 0),
                "production_tonnes": float(r["production_tonnes"]),
                "is_current": str(r["year"]) == actual_year_used
            })

        return {
            "level": level,
            "region_name": current["region_name"],
            "year": str(actual_year_used),
            "season": str(current["season"]),
            "area_hectares": round(curr_ha, 1),
            "area_acres": round(curr_acres, 0),
            "production_tonnes": round(curr_prod, 1),
            "yield_tonnes_per_ha": round(curr_yield, 2),
            "avg_5yr_hectares": round(avg_5yr_ha, 1),
            "avg_5yr_acres": round(avg_5yr_acres, 0),
            "area_ratio_vs_5yr": round(area_ratio, 3),
            "prod_ratio_vs_5yr": round(prod_ratio, 3),
            "signal_category": signal_category,
            "source_name": str(current["source_name"]),
            "publication_date": str(current["publication_date"]),
            "is_official": True,
            "history": history_series
        }

    def get_complete_area_summary(
        self,
        district: str,
        season: str,
        year: str,
        crop: str = "Onion",
        taluk: Optional[str] = None,
        village: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Aggregate farmer reports and official district, state, and country statistics.
        
        Enforces:
        - Farmer-entered acreage NEVER extrapolated to state/country.
        - If district data missing (e.g. Mysuru), label 'Not available' and fallback to state.
        - Coverage ratio = reported / official district area.
        - If coverage < 5% or N < 30, flag 'too_few_reports' = True.
        """
        matched_crop = self.normalize_crop(crop)
        try:
            matched_district = self.normalize_district(district)
        except ValueError:
            matched_district = district

        # 1. Farmer reports in district (and optional taluk)
        farmer_summary = self.get_farmer_reports_summary(
            matched_district, season, year, crop=matched_crop, taluk=taluk, village=village
        )
        n_farmers = farmer_summary["entry_count"]
        reported_acres = farmer_summary["total_reported_acres"]
        avg_acres = farmer_summary["avg_acres"]
        reported_hectares = farmer_summary["total_reported_hectares"]
        district_breakdown = self.get_district_acreage_breakdown(
            crop=matched_crop, season=season, year=year
        )

        # 2. Official District Area
        official_district = self.get_official_area_metrics(matched_district, "district", season, year, crop=matched_crop)

        # 3. Official State Area (Karnataka)
        official_state = self.get_official_area_metrics("Karnataka", "state", season, year, crop=matched_crop)

        # 4. Official National Area (India)
        official_country = self.get_official_area_metrics("India", "country", season, year, crop=matched_crop)

        # 5. Coverage calculation
        if official_district and official_district["area_acres"] > 0:
            coverage_pct = round((reported_acres / official_district["area_acres"]) * 100.0, 3)
            district_official_available = True
        else:
            coverage_pct = None
            district_official_available = False

        # Coverage / Sample Size Rule: below 5% or N < 30 => Too few reports to trust
        too_few_reports = (
            n_farmers < self.min_entries_threshold
            or (coverage_pct is not None and coverage_pct < self.min_coverage_pct_threshold)
            or (coverage_pct is None and n_farmers < self.min_entries_threshold)
        )

        return {
            "crop": matched_crop,
            "district": matched_district,
            "taluk": taluk.strip() if taluk else None,
            "village": village.strip() if village else None,
            "season": season,
            "year": str(year),
            "farmer_reported": {
                "reported_acres": reported_acres,
                "avg_acres": avg_acres,
                "reported_hectares": reported_hectares,
                "entry_count": n_farmers,
                "taluk_entry_count": farmer_summary.get("taluk_entry_count"),
                "taluk_reported_acres": farmer_summary.get("taluk_reported_acres"),
                "coverage_pct": coverage_pct,
                "too_few_reports": too_few_reports,
                "warning_message": (
                    f"Too few reports to trust ({n_farmers} entries, {coverage_pct or 0:.1f}% coverage; "
                    f"minimum {self.min_entries_threshold} reports and {self.min_coverage_pct_threshold:.0f}% coverage required)."
                    if too_few_reports else None
                )
            },
            "district_breakdown": district_breakdown,
            "district_official": official_district,
            "district_official_available": district_official_available,
            "state_official": official_state,
            "country_official": official_country,
            "sowing_to_harvest_lag_days": self.config.get("area_outlook", {}).get("sowing_to_harvest_lag_days", 105),
            "assumptions": [
                {
                    "item": "Unit Conversion",
                    "value": "1 Hectare = 2.47105 Acres",
                    "status": "Standard international physical constant"
                },
                {
                    "item": "Sowing-to-Harvest Gap",
                    "value": f"{self.config.get('area_outlook', {}).get('sowing_to_harvest_lag_days', 105)} days (~3.5 months)",
                    "status": "Config Assumption"
                },
                {
                    "item": "Acreage Extrapolation Restriction",
                    "value": "Farmer reports are strictly isolated and never extrapolated to state or national totals.",
                    "status": "Hard Rule"
                }
            ]
        }

