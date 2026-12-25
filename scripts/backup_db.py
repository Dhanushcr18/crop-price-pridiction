"""Automated database backup utility with retention cleanup.

Supports:
- PostgreSQL via `pg_dump` when DATABASE_URL is set.
- Local SQLite databases (`data/area_reports.db`, `data/farmers.db`) using the
  safe online SQLite `.backup()` API (no downtime / no corrupted copies).
"""

import os
import shutil
import sqlite3
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import List

BACKUP_DIR = Path(os.environ.get("BACKUP_DIR", "backups"))
RETENTION_DAYS = int(os.environ.get("BACKUP_RETENTION_DAYS", "14"))
SQLITE_DBS = [Path("data/area_reports.db"), Path("data/farmers.db")]


def _timestamp() -> str:
    return datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")


def backup_sqlite(db_path: Path, out_dir: Path, ts: str) -> Path:
    dest = out_dir / f"{db_path.stem}_{ts}.db"
    src_conn = sqlite3.connect(str(db_path))
    dst_conn = sqlite3.connect(str(dest))
    try:
        src_conn.backup(dst_conn)
    finally:
        dst_conn.close()
        src_conn.close()
    print(f"[backup] SQLite backed up: {db_path} -> {dest} ({dest.stat().st_size:,} bytes)")
    return dest


def backup_postgres(database_url: str, out_dir: Path, ts: str) -> Path:
    if not shutil.which("pg_dump"):
        raise RuntimeError("pg_dump is not installed on PATH.")
    dest = out_dir / f"postgres_{ts}.dump"
    cmd = ["pg_dump", "--format=custom", "--no-owner", "--file", str(dest), database_url]
    subprocess.run(cmd, check=True)
    print(f"[backup] PostgreSQL backed up -> {dest} ({dest.stat().st_size:,} bytes)")
    return dest


def prune_old_backups(out_dir: Path, retention_days: int) -> int:
    cutoff = datetime.now(timezone.utc).timestamp() - (retention_days * 86400)
    removed = 0
    for f in out_dir.iterdir():
        if f.is_file() and f.stat().st_mtime < cutoff:
            f.unlink()
            removed += 1
    return removed


def main() -> int:
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    ts = _timestamp()
    created: List[Path] = []

    db_url = os.environ.get("DATABASE_URL", "").strip()
    if db_url:
        if db_url.startswith("postgres://"):
            db_url = "postgresql://" + db_url[len("postgres://"):]
        created.append(backup_postgres(db_url, BACKUP_DIR, ts))
    else:
        for db_path in SQLITE_DBS:
            if db_path.exists():
                created.append(backup_sqlite(db_path, BACKUP_DIR, ts))

    removed = prune_old_backups(BACKUP_DIR, RETENTION_DAYS)
    print(f"[backup] Done. Created {len(created)} backup(s); pruned {removed} expired file(s).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
