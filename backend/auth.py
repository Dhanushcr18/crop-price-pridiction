"""SQLite-backed farmer authentication and account management."""

import os
import re
import hmac
import hashlib
import secrets
import sqlite3
from datetime import datetime, timedelta
from typing import Optional, Dict, Any

DB_PATH = os.path.join("data", "farmers.db")
SESSION_TTL_DAYS = 30


def _get_conn() -> sqlite3.Connection:
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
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
            created_at TEXT NOT NULL
        )
        """
    )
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
    return hashlib.pbkdf2_hmac(
        "sha256",
        pin.encode("utf-8"),
        salt.encode("utf-8"),
        100_000,
    ).hex()


def _row_to_profile(row: sqlite3.Row) -> Dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "phone": row["phone"],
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
    if len(clean_name) < 2:
        raise ValueError("Name must be at least 2 characters.")

    clean_phone = _normalize_phone(phone)
    clean_pin = (pin or "").strip()
    if len(clean_pin) < 4:
        raise ValueError("PIN/Password must be at least 4 characters.")

    salt = secrets.token_hex(16)
    pin_hash = _hash_pin(clean_pin, salt)
    now = datetime.utcnow().isoformat()

    conn = _get_conn()
    try:
        existing = conn.execute(
            "SELECT id FROM farmers WHERE phone = ?", (clean_phone,)
        ).fetchone()
        if existing:
            raise ValueError("An account with this mobile number already exists. Please log in.")

        cur = conn.execute(
            """
            INSERT INTO farmers (name, phone, pin_hash, salt, default_mandi, default_crop, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (clean_name, clean_phone, pin_hash, salt, default_mandi, default_crop, now),
        )
        farmer_id = cur.lastrowid

        token = secrets.token_hex(32)
        expires_at = (datetime.utcnow() + timedelta(days=SESSION_TTL_DAYS)).isoformat()
        conn.execute(
            "INSERT INTO sessions (token, farmer_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
            (token, farmer_id, now, expires_at),
        )
        conn.commit()

        row = conn.execute("SELECT * FROM farmers WHERE id = ?", (farmer_id,)).fetchone()
        return {"token": token, "farmer": _row_to_profile(row)}
    finally:
        conn.close()


def login_farmer(phone: str, pin: str) -> Dict[str, Any]:
    clean_phone = _normalize_phone(phone)
    clean_pin = (pin or "").strip()
    if not clean_pin:
        raise ValueError("Please enter your PIN/Password.")

    conn = _get_conn()
    try:
        row = conn.execute(
            "SELECT * FROM farmers WHERE phone = ?", (clean_phone,)
        ).fetchone()
        if not row:
            raise ValueError("No account found with this mobile number.")

        expected_hash = _hash_pin(clean_pin, row["salt"])
        if not hmac.compare_digest(expected_hash, row["pin_hash"]):
            raise ValueError("Incorrect PIN/Password.")

        now = datetime.utcnow().isoformat()
        token = secrets.token_hex(32)
        expires_at = (datetime.utcnow() + timedelta(days=SESSION_TTL_DAYS)).isoformat()
        conn.execute(
            "INSERT INTO sessions (token, farmer_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
            (token, row["id"], now, expires_at),
        )
        conn.commit()
        return {"token": token, "farmer": _row_to_profile(row)}
    finally:
        conn.close()


def get_farmer_by_token(token: str) -> Optional[Dict[str, Any]]:
    if not token:
        return None
    conn = _get_conn()
    try:
        row = conn.execute(
            """
            SELECT f.*, s.expires_at
            FROM sessions s
            JOIN farmers f ON f.id = s.farmer_id
            WHERE s.token = ?
            """,
            (token,),
        ).fetchone()
        if not row:
            return None
        if row["expires_at"] < datetime.utcnow().isoformat():
            conn.execute("DELETE FROM sessions WHERE token = ?", (token,))
            conn.commit()
            return None
        return _row_to_profile(row)
    finally:
        conn.close()


def logout_farmer(token: str) -> None:
    if not token:
        return
    conn = _get_conn()
    try:
        conn.execute("DELETE FROM sessions WHERE token = ?", (token,))
        conn.commit()
    finally:
        conn.close()
