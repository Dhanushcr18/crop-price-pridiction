"""SQLite-backed farmer authentication and account management.

Security hardening:
- Argon2id password hashing (via argon2-cffi when installed) with automatic
  transparent verification and re-hash upgrade for legacy PBKDF2-HMAC-SHA256 accounts.
- Constant-time hash comparison via hmac.compare_digest.
- Session tokens are cryptographically random (32 bytes) and stored ONLY as SHA-256 hashes.
- Role-based access control (RBAC): farmer | officer | admin roles.
- Per-phone brute-force lockout (5 failed logins -> 15-minute cooldown).
- Uniform error message and dummy hashing on login to prevent account enumeration.
- Strict input length bounds on all user-supplied fields.
- Parameterized SQL queries everywhere (zero SQL injection surface).
"""

import os
import re
import hmac
import time
import hashlib
import logging
import secrets
import sqlite3
from datetime import datetime, timedelta
from typing import Optional, Dict, Any, Tuple

logger = logging.getLogger(__name__)

DB_PATH = os.path.join("data", "farmers.db")
SESSION_TTL_DAYS = 30
MAX_FAILED_LOGINS = 5
LOCKOUT_SECONDS = 900  # 15 minutes
_DUMMY_SALT = "00" * 16
_failed_logins: Dict[str, Tuple[int, float]] = {}  # phone -> (count, first_failure_ts)
_pg_initialized = False
VALID_ROLES = {"farmer", "officer", "admin"}

# Optional Argon2id hasher (recommended; install argon2-cffi in production)
try:
    from argon2 import PasswordHasher as _Argon2Hasher  # type: ignore
    from argon2.exceptions import VerifyMismatchError as _Argon2Mismatch  # type: ignore

    _argon2_hasher = _Argon2Hasher(
        time_cost=2,
        memory_cost=65536,  # 64 MiB
        parallelism=2,
    )
    HAS_ARGON2 = True
except ImportError:
    _argon2_hasher = None
    _Argon2Mismatch = Exception
    HAS_ARGON2 = False


def get_database_url() -> str:
    url = os.environ.get("DATABASE_URL", "").strip()
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://"):]
    return url


def is_using_postgres() -> bool:
    return bool(get_database_url())


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _check_and_record_lockout(phone: str) -> None:
    entry = _failed_logins.get(phone)
    if not entry:
        return
    count, ts = entry
    if time.time() - ts > LOCKOUT_SECONDS:
        _failed_logins.pop(phone, None)
        return
    if count >= MAX_FAILED_LOGINS:
        raise ValueError("Too many failed login attempts. Please wait 15 minutes and try again.")


def _record_failed_login(phone: str) -> None:
    now = time.time()
    # Prevent unbounded memory growth
    if len(_failed_logins) > 5000:
        expired = [k for k, (_, ts) in _failed_logins.items() if now - ts > LOCKOUT_SECONDS]
        for k in expired:
            _failed_logins.pop(k, None)
    entry = _failed_logins.get(phone)
    if not entry or now - entry[1] > LOCKOUT_SECONDS:
        _failed_logins[phone] = (1, now)
    else:
        _failed_logins[phone] = (entry[0] + 1, entry[1])


def _get_conn():
    """Return a database connection (PostgreSQL if DATABASE_URL is set, else SQLite)."""
    global _pg_initialized
    db_url = get_database_url()
    if db_url:
        import psycopg2
        from psycopg2.extras import RealDictCursor

        conn = psycopg2.connect(db_url, cursor_factory=RealDictCursor)
        if not _pg_initialized:
            cur = conn.cursor()
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS farmers (
                    id SERIAL PRIMARY KEY,
                    name TEXT NOT NULL,
                    phone TEXT NOT NULL UNIQUE,
                    pin_hash TEXT NOT NULL,
                    salt TEXT NOT NULL,
                    default_mandi TEXT,
                    default_crop TEXT,
                    role TEXT NOT NULL DEFAULT 'farmer',
                    created_at TEXT NOT NULL
                )
                """
            )
            try:
                cur.execute(
                    "ALTER TABLE farmers ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'farmer'"
                )
            except Exception:
                pass
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS sessions (
                    token TEXT PRIMARY KEY,
                    farmer_id INTEGER NOT NULL REFERENCES farmers(id) ON DELETE CASCADE,
                    created_at TEXT NOT NULL,
                    expires_at TEXT NOT NULL
                )
                """
            )
            conn.commit()
            cur.close()
            _pg_initialized = True
            logger.info("Auth database connected to persistent PostgreSQL.")
        return conn

    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS farmers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            phone TEXT NOT NULL UNIQUE,
            pin_hash TEXT NOT NULL,
            salt TEXT NOT NULL,
            default_mandi TEXT,
            default_crop TEXT,
            role TEXT NOT NULL DEFAULT 'farmer',
            created_at TEXT NOT NULL
        )
        """
    )
    # Safe migration for existing SQLite databases created before RBAC
    try:
        cols = [r["name"] for r in conn.execute("PRAGMA table_info(farmers)").fetchall()]
        if "role" not in cols:
            conn.execute("ALTER TABLE farmers ADD COLUMN role TEXT NOT NULL DEFAULT 'farmer'")
    except Exception:
        pass
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS sessions (
            token TEXT PRIMARY KEY,
            farmer_id INTEGER NOT NULL,
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            FOREIGN KEY (farmer_id) REFERENCES farmers(id) ON DELETE CASCADE
        )
        """
    )
    conn.commit()
    return conn


def _exec(conn, query: str, params: Tuple = ()):
    if is_using_postgres():
        cur = conn.cursor()
        cur.execute(query.replace("?", "%s"), params)
        return cur
    return conn.execute(query, params)


def _normalize_phone(phone: str) -> str:
    digits = re.sub(r"\D", "", phone or "")
    if len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    elif len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    if len(digits) != 10:
        raise ValueError("Please enter a valid 10-digit mobile number.")
    return digits


def _hash_pin(pin: str, salt: str) -> str:
    """Hash a password/PIN with Argon2id when available, else PBKDF2-HMAC-SHA256."""
    if HAS_ARGON2 and _argon2_hasher is not None:
        return _argon2_hasher.hash(pin)
    return hashlib.pbkdf2_hmac(
        "sha256",
        pin.encode("utf-8"),
        salt.encode("utf-8"),
        100_000,
    ).hex()


def _verify_pin(pin: str, stored_hash: str, salt: str) -> Tuple[bool, bool]:
    """Verify a PIN against Argon2id or legacy PBKDF2 hash.

    Returns (is_valid, needs_rehash).
    """
    if stored_hash.startswith("$argon2"):
        if not HAS_ARGON2 or _argon2_hasher is None:
            return False, False
        try:
            _argon2_hasher.verify(stored_hash, pin)
            return True, _argon2_hasher.check_needs_rehash(stored_hash)
        except Exception:
            return False, False

    expected = hashlib.pbkdf2_hmac(
        "sha256",
        pin.encode("utf-8"),
        salt.encode("utf-8"),
        100_000,
    ).hex()
    is_valid = hmac.compare_digest(expected, stored_hash)
    return is_valid, (is_valid and HAS_ARGON2)


def _row_to_profile(row: Any) -> Dict[str, Any]:
    role = "farmer"
    try:
        val = row["role"]
        if val in VALID_ROLES:
            role = val
    except (KeyError, IndexError):
        role = "farmer"
    return {
        "id": row["id"],
        "name": row["name"],
        "phone": row["phone"],
        "role": role,
        "default_mandi": row["default_mandi"],
        "default_crop": row["default_crop"],
        "created_at": row["created_at"],
    }


def register_farmer(
    name: str,
    phone: str,
    pin: str,
    default_mandi: Optional[str] = None,
    default_crop: Optional[str] = None,
) -> Dict[str, Any]:
    clean_name = (name or "").strip()
    if len(clean_name) < 2 or len(clean_name) > 100:
        raise ValueError("Name must be between 2 and 100 characters.")

    clean_phone = _normalize_phone(phone)
    clean_pin = (pin or "").strip()
    if len(clean_pin) < 4 or len(clean_pin) > 64:
        raise ValueError("PIN/Password must be between 4 and 64 characters.")

    clean_mandi = (default_mandi or "").strip()[:100] or None
    clean_crop = (default_crop or "").strip()[:100] or None

    salt = secrets.token_hex(16)
    pin_hash = _hash_pin(clean_pin, salt)
    now = datetime.utcnow().isoformat()

    conn = _get_conn()
    try:
        existing = _exec(
            conn, "SELECT id FROM farmers WHERE phone = ?", (clean_phone,)
        ).fetchone()
        if existing:
            raise ValueError("An account with this mobile number already exists. Please log in.")

        if is_using_postgres():
            cur = _exec(
                conn,
                """
                INSERT INTO farmers (name, phone, pin_hash, salt, default_mandi, default_crop, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                RETURNING id
                """,
                (clean_name, clean_phone, pin_hash, salt, clean_mandi, clean_crop, now),
            )
            farmer_id = cur.fetchone()["id"]
        else:
            cur = _exec(
                conn,
                """
                INSERT INTO farmers (name, phone, pin_hash, salt, default_mandi, default_crop, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (clean_name, clean_phone, pin_hash, salt, clean_mandi, clean_crop, now),
            )
            farmer_id = cur.lastrowid

        raw_token = secrets.token_hex(32)
        token_hash = _hash_token(raw_token)
        expires_at = (datetime.utcnow() + timedelta(days=SESSION_TTL_DAYS)).isoformat()
        _exec(
            conn,
            "INSERT INTO sessions (token, farmer_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
            (token_hash, farmer_id, now, expires_at),
        )
        conn.commit()

        row = _exec(conn, "SELECT * FROM farmers WHERE id = ?", (farmer_id,)).fetchone()
        return {"token": raw_token, "farmer": _row_to_profile(row)}
    finally:
        conn.close()


def login_farmer(phone: str, pin: str) -> Dict[str, Any]:
    clean_phone = _normalize_phone(phone)
    clean_pin = (pin or "").strip()
    if not clean_pin or len(clean_pin) > 64:
        raise ValueError("Please enter your PIN/Password.")

    _check_and_record_lockout(clean_phone)

    conn = _get_conn()
    try:
        row = _exec(
            conn, "SELECT * FROM farmers WHERE phone = ?", (clean_phone,)
        ).fetchone()
        if not row:
            # Perform dummy PBKDF2 work to mitigate timing-based account enumeration
            _hash_pin(clean_pin, _DUMMY_SALT)
            _record_failed_login(clean_phone)
            raise ValueError("Invalid mobile number or PIN/Password.")

        is_valid, needs_rehash = _verify_pin(clean_pin, row["pin_hash"], row["salt"])
        if not is_valid:
            _record_failed_login(clean_phone)
            raise ValueError("Invalid mobile number or PIN/Password.")

        if needs_rehash:
            new_hash = _hash_pin(clean_pin, row["salt"])
            _exec(
                conn,
                "UPDATE farmers SET pin_hash = ? WHERE id = ?",
                (new_hash, row["id"]),
            )

        _failed_logins.pop(clean_phone, None)

        now = datetime.utcnow().isoformat()
        raw_token = secrets.token_hex(32)
        token_hash = _hash_token(raw_token)
        expires_at = (datetime.utcnow() + timedelta(days=SESSION_TTL_DAYS)).isoformat()
        _exec(
            conn,
            "INSERT INTO sessions (token, farmer_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
            (token_hash, row["id"], now, expires_at),
        )
        # Opportunistically clean expired sessions
        _exec(conn, "DELETE FROM sessions WHERE expires_at < ?", (now,))
        conn.commit()
        return {"token": raw_token, "farmer": _row_to_profile(row)}
    finally:
        conn.close()


def get_farmer_by_token(token: str) -> Optional[Dict[str, Any]]:
    if not token or len(token) > 256:
        return None
    token_hash = _hash_token(token)
    conn = _get_conn()
    try:
        row = _exec(
            conn,
            """
            SELECT f.*, s.expires_at, s.token AS stored_token
            FROM sessions s
            JOIN farmers f ON f.id = s.farmer_id
            WHERE s.token = ? OR s.token = ?
            """,
            (token_hash, token),
        ).fetchone()
        if not row:
            return None
        if row["expires_at"] < datetime.utcnow().isoformat():
            _exec(conn, "DELETE FROM sessions WHERE token = ?", (row["stored_token"],))
            conn.commit()
            return None
        return _row_to_profile(row)
    finally:
        conn.close()


def logout_farmer(token: str) -> None:
    if not token or len(token) > 256:
        return
    token_hash = _hash_token(token)
    conn = _get_conn()
    try:
        _exec(conn, "DELETE FROM sessions WHERE token = ? OR token = ?", (token_hash, token))
        conn.commit()
    finally:
        conn.close()
