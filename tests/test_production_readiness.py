"""Integration tests covering FAST / LOOKS GOOD / SECURE / SCALABLE / RELIABLE features."""

import json
import logging
import time
import uuid

from fastapi.testclient import TestClient

from backend.auth import _hash_pin, _verify_pin
from backend.infra import (
    CacheBackend,
    CircuitBreaker,
    CircuitBreakerOpenError,
    IdempotencyStore,
    RateLimiter,
    StructuredJsonFormatter,
    request_id_ctx,
)
from backend.jobs import enqueue_job, get_job
from backend.main import app

client = TestClient(app)


def test_metrics_endpoint_json_and_prometheus():
    # Trigger a request so latency samples are populated
    res_health = client.get("/api/health")
    assert res_health.status_code == 200
    assert res_health.headers.get("X-Request-ID")
    assert res_health.headers.get("X-Content-Type-Options") == "nosniff"
    assert res_health.headers.get("X-Frame-Options") == "DENY"

    res_metrics = client.get("/api/metrics")
    assert res_metrics.status_code == 200
    data = res_metrics.json()
    assert "overall" in data
    assert "p95_ms" in data["overall"]
    assert "cache_backend" in data
    assert "circuit_breakers" in data
    assert "routes" in data

    res_prom = client.get("/api/metrics?format=prometheus")
    assert res_prom.status_code == 200
    assert "fsa_http_request_duration_ms" in res_prom.text
    assert 'quantile="0.95"' in res_prom.text


def test_pagination_headers_on_crops_and_mandis():
    res = client.get("/api/crops?limit=3&offset=0")
    assert res.status_code == 200
    items = res.json()
    assert len(items) <= 3
    assert res.headers.get("X-Limit") == "3"
    assert res.headers.get("X-Offset") == "0"
    assert "X-Total-Count" in res.headers
    assert res.headers.get("X-Has-More") in ("true", "false")

    res_m = client.get("/api/mandis?limit=5&offset=0")
    assert res_m.status_code == 200
    assert len(res_m.json()) <= 5
    assert "X-Total-Count" in res_m.headers


def test_cache_backend_ttl_and_prefix_delete():
    c = CacheBackend(namespace="test_ns", max_items=10)
    c.set_json("crops:k1", {"ok": True}, ttl_seconds=10)
    c.set_json("crops:k2", {"ok": False}, ttl_seconds=10)
    c.set_json("other:k3", {"ok": 1}, ttl_seconds=10)
    assert c.get_json("crops:k1") == {"ok": True}

    c.delete_prefix("crops:")
    assert c.get_json("crops:k1") is None
    assert c.get_json("crops:k2") is None
    assert c.get_json("other:k3") == {"ok": 1}

    c.set_json("short", {"v": 1}, ttl_seconds=0)
    time.sleep(0.05)
    assert c.get_json("short") is None


def test_rate_limiter_enforces_limit():
    rl = RateLimiter(window_seconds=60)
    assert rl.allow("client-a", 2) is True
    assert rl.allow("client-a", 2) is True
    assert rl.allow("client-a", 2) is False
    assert rl.allow("client-b", 2) is True


def test_circuit_breaker_transitions():
    cb = CircuitBreaker("test_svc", failure_threshold=2, recovery_seconds=0.1)
    assert cb.state == "closed"

    def fail():
        raise RuntimeError("boom")

    for _ in range(2):
        try:
            cb.call(fail)
        except RuntimeError:
            pass

    assert cb.state == "open"
    try:
        cb.call(lambda: "ok")
        assert False, "Expected CircuitBreakerOpenError"
    except CircuitBreakerOpenError:
        pass

    time.sleep(0.15)
    assert cb.state == "half_open"
    assert cb.call(lambda: "recovered") == "recovered"
    assert cb.state == "closed"


def test_idempotency_store_round_trip():
    store = IdempotencyStore(ttl_seconds=60)
    key = f"idem-{uuid.uuid4().hex}"
    assert store.get(key) is None
    store.save(key, 200, {"id": 42, "status": "ok"})
    saved = store.get(key)
    assert saved is not None
    assert saved["status_code"] == 200
    assert saved["body"] == {"id": 42, "status": "ok"}


def test_background_job_queue():
    job = enqueue_job("demo_math", lambda a, b: a + b, 7, 5)
    assert job["status"] in ("queued", "running", "completed")
    job_id = job["job_id"]

    deadline = time.time() + 3.0
    final = None
    while time.time() < deadline:
        final = get_job(job_id)
        if final and final["status"] == "completed":
            break
        time.sleep(0.05)

    assert final is not None
    assert final["status"] == "completed"
    assert final["result"] == 12


def test_structured_json_formatter():
    fmt = StructuredJsonFormatter()
    tok = request_id_ctx.set("req-123")
    try:
        rec = logging.LogRecord("test.logger", logging.INFO, __file__, 1, "hello", (), None)
        rec.duration_ms = 12.3
        out = json.loads(fmt.format(rec))
        assert out["message"] == "hello"
        assert out["request_id"] == "req-123"
        assert out["duration_ms"] == 12.3
    finally:
        request_id_ctx.reset(tok)


def test_password_hash_and_verify():
    salt = "a1b2c3d4" * 4
    hashed = _hash_pin("4321", salt)
    valid, _ = _verify_pin("4321", hashed, salt)
    invalid, _ = _verify_pin("9999", hashed, salt)
    assert valid is True
    assert invalid is False


def test_auth_cookie_rbac_and_logout_flow(tmp_path, monkeypatch):
    # Use an isolated temporary SQLite DB so tests never touch production data
    monkeypatch.delenv("DATABASE_URL", raising=False)
    import backend.auth as auth_mod

    monkeypatch.setattr(auth_mod, "DB_PATH", str(tmp_path / "test_farmers.db"))
    unique_phone = f"9{str(int(time.time() * 1000))[-9:]}"
    reg = client.post(
        "/api/auth/register",
        json={"name": "Test Farmer", "phone": unique_phone, "pin": "1234"},
    )
    assert reg.status_code == 200
    body = reg.json()
    assert body["farmer"]["role"] == "farmer"
    assert "fsa_session" in reg.cookies
    set_cookie = reg.headers.get("set-cookie", "").lower()
    assert "httponly" in set_cookie
    assert "samesite=lax" in set_cookie

    # Verify session works via Authorization header
    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {body['token']}"})
    assert me.status_code == 200
    assert me.json()["role"] == "farmer"

    # Logout clears session
    out = client.post("/api/auth/logout", headers={"Authorization": f"Bearer {body['token']}"})
    assert out.status_code == 200
    me_after = client.get("/api/auth/me", headers={"Authorization": f"Bearer {body['token']}"})
    assert me_after.status_code == 401
