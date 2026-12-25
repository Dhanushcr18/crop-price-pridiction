"""Production infrastructure primitives for Farmer Sell Advisor API.

All features activate seamlessly with environment variables and fall back safely
for single-instance local development so zero external services are required to run:
- Redis cache + in-memory bounded LRU/TTL fallback (REDIS_URL)
- Sliding-window rate limiter backed by Redis or bounded memory
- Idempotency-Key deduplication store (Redis or bounded memory)
- Thread-safe CircuitBreaker for external APIs (data.gov.in, India Post)
- Structured JSON log formatter (LOG_FORMAT=json)
- Rolling per-route latency tracker exposing p50/p95/p99 & error rate (/api/metrics)
- Optional Brotli compression middleware (falls back to GZipMiddleware)
- Optional OpenTelemetry tracing initialization (OTEL_EXPORTER_OTLP_ENDPOINT)
"""

import json
import logging
import os
import threading
import time
import uuid
from collections import OrderedDict, defaultdict, deque
from contextvars import ContextVar
from datetime import datetime, timezone
from typing import Any, Callable, Deque, Dict, List, Optional, Tuple

logger = logging.getLogger("farmer_advisor.infra")

# Context variable for correlating logs and traces within a single request
request_id_ctx: ContextVar[str] = ContextVar("request_id", default="")

# ---------------------------------------------------------------------------
# 1. Optional Redis client
# ---------------------------------------------------------------------------

_redis_client = None
_redis_checked = False
_redis_lock = threading.Lock()


def get_redis_client():
    """Return a connected Redis client if REDIS_URL is set and reachable, else None."""
    global _redis_client, _redis_checked
    if _redis_checked:
        return _redis_client
    with _redis_lock:
        if _redis_checked:
            return _redis_client
        _redis_checked = True
        redis_url = os.environ.get("REDIS_URL", "").strip()
        if not redis_url:
            return None
        try:
            import redis  # type: ignore

            client = redis.Redis.from_url(
                redis_url,
                decode_responses=True,
                socket_connect_timeout=2,
                socket_timeout=2,
                health_check_interval=30,
            )
            client.ping()
            _redis_client = client
            logger.info("Connected to Redis cache/coordination backend.")
        except Exception as exc:
            logger.warning(f"Redis unavailable ({exc}); falling back to in-memory store.")
            _redis_client = None
        return _redis_client


def reset_redis_client_for_tests() -> None:
    """Test helper to reset cached Redis connection state."""
    global _redis_client, _redis_checked
    with _redis_lock:
        _redis_client = None
        _redis_checked = False


# ---------------------------------------------------------------------------
# 2. Cache Backend (Redis + Bounded In-Memory LRU/TTL Fallback)
# ---------------------------------------------------------------------------

class CacheBackend:
    """Two-tier key-value cache: Redis when configured, bounded LRU/TTL in memory otherwise."""

    def __init__(self, namespace: str = "fsa", max_items: int = 1024):
        self.namespace = namespace
        self.max_items = max_items
        self._mem: "OrderedDict[str, Tuple[float, str]]" = OrderedDict()
        self._lock = threading.Lock()

    def _k(self, key: str) -> str:
        return f"{self.namespace}:{key}"

    @property
    def backend_name(self) -> str:
        return "redis" if get_redis_client() is not None else "memory"

    def get_json(self, key: str) -> Optional[Any]:
        full_key = self._k(key)
        client = get_redis_client()
        if client is not None:
            try:
                raw = client.get(full_key)
                if raw is not None:
                    return json.loads(raw)
            except Exception as exc:
                logger.debug(f"Redis GET failed for {full_key}: {exc}")

        now = time.monotonic()
        with self._lock:
            entry = self._mem.get(full_key)
            if not entry:
                return None
            expires_at, raw = entry
            if expires_at < now:
                self._mem.pop(full_key, None)
                return None
            self._mem.move_to_end(full_key)
            try:
                return json.loads(raw)
            except json.JSONDecodeError:
                self._mem.pop(full_key, None)
                return None

    def set_json(self, key: str, value: Any, ttl_seconds: int = 300) -> None:
        full_key = self._k(key)
        raw = json.dumps(value, default=str)
        client = get_redis_client()
        if client is not None:
            try:
                client.setex(full_key, ttl_seconds, raw)
                return
            except Exception as exc:
                logger.debug(f"Redis SETEX failed for {full_key}: {exc}")

        expires_at = time.monotonic() + ttl_seconds
        with self._lock:
            self._mem[full_key] = (expires_at, raw)
            self._mem.move_to_end(full_key)
            while len(self._mem) > self.max_items:
                self._mem.popitem(last=False)

    def delete(self, key: str) -> None:
        full_key = self._k(key)
        client = get_redis_client()
        if client is not None:
            try:
                client.delete(full_key)
            except Exception as exc:
                logger.debug(f"Redis DELETE failed for {full_key}: {exc}")
        with self._lock:
            self._mem.pop(full_key, None)

    def delete_prefix(self, prefix: str) -> None:
        full_prefix = self._k(prefix)
        client = get_redis_client()
        if client is not None:
            try:
                keys = list(client.scan_iter(match=f"{full_prefix}*", count=200))
                if keys:
                    client.delete(*keys)
            except Exception as exc:
                logger.debug(f"Redis scan/delete failed for {full_prefix}: {exc}")
        with self._lock:
            to_remove = [k for k in self._mem if k.startswith(full_prefix)]
            for k in to_remove:
                self._mem.pop(k, None)

    def clear_local(self) -> None:
        with self._lock:
            self._mem.clear()


cache = CacheBackend(namespace="fsa:cache", max_items=1024)


# ---------------------------------------------------------------------------
# 3. Distributed Rate Limiter (Redis + Bounded In-Memory Fallback)
# ---------------------------------------------------------------------------

class RateLimiter:
    """Sliding-window rate limiter supporting Redis atomic counters for horizontal scaling."""

    def __init__(self, window_seconds: int = 60, max_tracked_clients: int = 5000):
        self.window_seconds = window_seconds
        self.max_tracked_clients = max_tracked_clients
        self._history: Dict[str, List[float]] = defaultdict(list)
        self._lock = threading.Lock()

    def allow(self, bucket_key: str, limit: int) -> bool:
        client = get_redis_client()
        if client is not None:
            try:
                redis_key = f"fsa:rl:{bucket_key}"
                now_ms = int(time.time() * 1000)
                cutoff_ms = now_ms - (self.window_seconds * 1000)
                pipe = client.pipeline()
                pipe.zremrangebyscore(redis_key, 0, cutoff_ms)
                pipe.zadd(redis_key, {f"{now_ms}:{uuid.uuid4().hex[:8]}": now_ms})
                pipe.zcard(redis_key)
                pipe.expire(redis_key, self.window_seconds + 1)
                results = pipe.execute()
                count = int(results[2])
                return count <= limit
            except Exception as exc:
                logger.debug(f"Redis rate limit failed for {bucket_key}: {exc}")

        now = time.time()
        cutoff = now - self.window_seconds
        with self._lock:
            if len(self._history) > self.max_tracked_clients:
                stale = [
                    k for k, ts_list in self._history.items() if not ts_list or ts_list[-1] <= cutoff
                ]
                for k in stale:
                    self._history.pop(k, None)
            history = [t for t in self._history[bucket_key] if t > cutoff]
            if len(history) >= limit:
                self._history[bucket_key] = history
                return False
            history.append(now)
            self._history[bucket_key] = history
            return True

    def clear(self) -> None:
        with self._lock:
            self._history.clear()


# ---------------------------------------------------------------------------
# 4. Idempotency-Key Store
# ---------------------------------------------------------------------------

class IdempotencyStore:
    """Stores responses for mutating POST requests keyed by Idempotency-Key header."""

    def __init__(self, ttl_seconds: int = 86400, max_items: int = 2000):
        self.ttl_seconds = ttl_seconds
        self._cache = CacheBackend(namespace="fsa:idem", max_items=max_items)

    def get(self, key: str) -> Optional[Dict[str, Any]]:
        if not key:
            return None
        return self._cache.get_json(key)

    def save(self, key: str, status_code: int, body: Any) -> None:
        if not key:
            return
        self._cache.set_json(
            key,
            {"status_code": status_code, "body": body, "stored_at": datetime.now(timezone.utc).isoformat()},
            ttl_seconds=self.ttl_seconds,
        )

    def clear_local(self) -> None:
        self._cache.clear_local()


idempotency_store = IdempotencyStore()


# ---------------------------------------------------------------------------
# 5. Circuit Breaker for External Services
# ---------------------------------------------------------------------------

class CircuitBreakerOpenError(RuntimeError):
    """Raised when a call is short-circuited because the downstream breaker is OPEN."""


class CircuitBreaker:
    """Thread-safe circuit breaker (closed -> open -> half_open -> closed)."""

    def __init__(self, name: str, failure_threshold: int = 3, recovery_seconds: float = 30.0):
        self.name = name
        self.failure_threshold = failure_threshold
        self.recovery_seconds = recovery_seconds
        self._state = "closed"
        self._failure_count = 0
        self._opened_at = 0.0
        self._lock = threading.Lock()

    @property
    def state(self) -> str:
        with self._lock:
            if self._state == "open" and (time.monotonic() - self._opened_at) >= self.recovery_seconds:
                self._state = "half_open"
            return self._state

    def allow_request(self) -> bool:
        return self.state != "open"

    def record_success(self) -> None:
        with self._lock:
            self._failure_count = 0
            self._state = "closed"

    def record_failure(self) -> None:
        with self._lock:
            self._failure_count += 1
            if self._failure_count >= self.failure_threshold or self._state == "half_open":
                self._state = "open"
                self._opened_at = time.monotonic()
                logger.warning(
                    f"Circuit breaker '{self.name}' opened after {self._failure_count} failure(s)."
                )

    def call(self, fn: Callable[..., Any], *args: Any, **kwargs: Any) -> Any:
        if not self.allow_request():
            raise CircuitBreakerOpenError(f"Circuit breaker '{self.name}' is OPEN")
        try:
            result = fn(*args, **kwargs)
            self.record_success()
            return result
        except Exception:
            self.record_failure()
            raise

    def snapshot(self) -> Dict[str, Any]:
        return {
            "name": self.name,
            "state": self.state,
            "failure_count": self._failure_count,
            "failure_threshold": self.failure_threshold,
            "recovery_seconds": self.recovery_seconds,
        }


india_post_breaker = CircuitBreaker("india_post", failure_threshold=3, recovery_seconds=60.0)
data_gov_breaker = CircuitBreaker("data_gov", failure_threshold=3, recovery_seconds=120.0)


# ---------------------------------------------------------------------------
# 6. Structured JSON Logging
# ---------------------------------------------------------------------------

class StructuredJsonFormatter(logging.Formatter):
    """Emits single-line JSON logs for production log aggregation (ELK/Loki/CloudWatch)."""

    def format(self, record: logging.LogRecord) -> str:
        payload: Dict[str, Any] = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        req_id = request_id_ctx.get()
        if req_id:
            payload["request_id"] = req_id
        for field in ("method", "path", "status_code", "duration_ms", "client_ip"):
            val = getattr(record, field, None)
            if val is not None:
                payload[field] = val
        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        return json.dumps(payload, default=str)


def configure_logging() -> None:
    """Configure root logging in JSON format when LOG_FORMAT=json, else readable text."""
    log_level = os.environ.get("LOG_LEVEL", "INFO").upper()
    log_format = os.environ.get("LOG_FORMAT", "text").lower()

    root = logging.getLogger()
    root.setLevel(getattr(logging, log_level, logging.INFO))
    if not root.handlers:
        handler = logging.StreamHandler()
        root.addHandler(handler)

    for handler in root.handlers:
        if log_format == "json":
            handler.setFormatter(StructuredJsonFormatter())
        else:
            handler.setFormatter(
                logging.Formatter("%(asctime)s [%(levelname)s] [%(name)s]: %(message)s")
            )


# ---------------------------------------------------------------------------
# 7. Rolling API Latency Tracker (p50 / p95 / p99 & Prometheus export)
# ---------------------------------------------------------------------------

class LatencyTracker:
    """Tracks rolling per-route latency histograms to monitor p50/p95/p99 API latency."""

    def __init__(self, max_samples_per_route: int = 500):
        self.max_samples = max_samples_per_route
        self._samples: Dict[str, Deque[float]] = defaultdict(
            lambda: deque(maxlen=self.max_samples)
        )
        self._counts: Dict[str, int] = defaultdict(int)
        self._errors: Dict[str, int] = defaultdict(int)
        self._lock = threading.Lock()
        self.started_at = datetime.now(timezone.utc).isoformat()

    @staticmethod
    def _percentile(sorted_vals: List[float], pct: float) -> float:
        if not sorted_vals:
            return 0.0
        idx = int(round((pct / 100.0) * (len(sorted_vals) - 1)))
        idx = max(0, min(len(sorted_vals) - 1, idx))
        return round(sorted_vals[idx], 2)

    def record(self, route_key: str, duration_ms: float, status_code: int) -> None:
        with self._lock:
            self._samples[route_key].append(duration_ms)
            self._counts[route_key] += 1
            if status_code >= 500:
                self._errors[route_key] += 1

    def snapshot(self) -> Dict[str, Any]:
        with self._lock:
            routes: Dict[str, Any] = {}
            all_vals: List[float] = []
            total_requests = 0
            total_errors = 0

            for route_key, q in self._samples.items():
                vals = sorted(q)
                all_vals.extend(vals)
                cnt = self._counts[route_key]
                err = self._errors[route_key]
                total_requests += cnt
                total_errors += err
                routes[route_key] = {
                    "count": cnt,
                    "errors": err,
                    "error_rate_pct": round((err / cnt) * 100.0, 2) if cnt else 0.0,
                    "p50_ms": self._percentile(vals, 50),
                    "p95_ms": self._percentile(vals, 95),
                    "p99_ms": self._percentile(vals, 99),
                    "avg_ms": round(sum(vals) / len(vals), 2) if vals else 0.0,
                }

            all_vals.sort()
            return {
                "started_at": self.started_at,
                "cache_backend": cache.backend_name,
                "total_requests": total_requests,
                "total_errors": total_errors,
                "overall": {
                    "p50_ms": self._percentile(all_vals, 50),
                    "p95_ms": self._percentile(all_vals, 95),
                    "p99_ms": self._percentile(all_vals, 99),
                    "error_rate_pct": round((total_errors / total_requests) * 100.0, 2)
                    if total_requests
                    else 0.0,
                },
                "circuit_breakers": {
                    "india_post": india_post_breaker.snapshot(),
                    "data_gov": data_gov_breaker.snapshot(),
                },
                "routes": routes,
            }

    def to_prometheus(self) -> str:
        snap = self.snapshot()
        lines = [
            "# HELP fsa_http_requests_total Total HTTP requests handled by route.",
            "# TYPE fsa_http_requests_total counter",
            "# HELP fsa_http_request_duration_ms Rolling API request latency percentiles in ms.",
            "# TYPE fsa_http_request_duration_ms gauge",
            f'fsa_http_request_duration_ms{{route="overall",quantile="0.5"}} {snap["overall"]["p50_ms"]}',
            f'fsa_http_request_duration_ms{{route="overall",quantile="0.95"}} {snap["overall"]["p95_ms"]}',
            f'fsa_http_request_duration_ms{{route="overall",quantile="0.99"}} {snap["overall"]["p99_ms"]}',
        ]
        for route_key, stats in snap["routes"].items():
            safe_route = route_key.replace('"', "")
            lines.append(f'fsa_http_requests_total{{route="{safe_route}"}} {stats["count"]}')
            lines.append(
                f'fsa_http_request_duration_ms{{route="{safe_route}",quantile="0.95"}} {stats["p95_ms"]}'
            )
        return "\n".join(lines) + "\n"


latency_tracker = LatencyTracker()


# ---------------------------------------------------------------------------
# 8. Optional OpenTelemetry Initialization
# ---------------------------------------------------------------------------

def init_opentelemetry(app) -> bool:
    """Enable OpenTelemetry tracing automatically if OTEL_EXPORTER_OTLP_ENDPOINT is set."""
    endpoint = os.environ.get("OTEL_EXPORTER_OTLP_ENDPOINT", "").strip()
    if not endpoint:
        return False
    try:
        from opentelemetry import trace  # type: ignore
        from opentelemetry.sdk.resources import Resource  # type: ignore
        from opentelemetry.sdk.trace import TracerProvider  # type: ignore
        from opentelemetry.sdk.trace.export import BatchSpanProcessor  # type: ignore
        from opentelemetry.exporter.otlp.proto.http.trace_exporter import (  # type: ignore
            OTLPSpanExporter,
        )
        from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor  # type: ignore

        service_name = os.environ.get("OTEL_SERVICE_NAME", "farmer-sell-advisor-api")
        provider = TracerProvider(resource=Resource.create({"service.name": service_name}))
        provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter(endpoint=endpoint)))
        trace.set_tracer_provider(provider)
        FastAPIInstrumentor.instrument_app(app)
        logger.info(f"OpenTelemetry tracing enabled -> {endpoint}")
        return True
    except Exception as exc:
        logger.warning(f"OpenTelemetry not initialized ({exc}). Continuing without OTLP export.")
        return False


# ---------------------------------------------------------------------------
# 9. Brotli / GZip Response Compression Middleware
# ---------------------------------------------------------------------------

def add_compression_middleware(app) -> str:
    """Attach Brotli middleware if `brotli` is installed, else Starlette GZipMiddleware."""
    try:
        import brotli  # type: ignore
        from starlette.middleware.base import BaseHTTPMiddleware
        from starlette.responses import Response as StarletteResponse

        class BrotliMiddleware(BaseHTTPMiddleware):
            def __init__(self, asgi_app, minimum_size: int = 500, quality: int = 4):
                super().__init__(asgi_app)
                self.minimum_size = minimum_size
                self.quality = quality

            async def dispatch(self, request, call_next):
                response = await call_next(request)
                accept_enc = request.headers.get("accept-encoding", "").lower()
                if (
                    "br" not in accept_enc
                    or "content-encoding" in response.headers
                    or response.status_code < 200
                    or response.status_code >= 300
                ):
                    return response

                content_type = response.headers.get("content-type", "")
                if not any(
                    ct in content_type
                    for ct in ("application/json", "text/", "application/javascript")
                ):
                    return response

                body = b""
                async for chunk in response.body_iterator:
                    body += chunk
                if len(body) < self.minimum_size:
                    return StarletteResponse(
                        content=body,
                        status_code=response.status_code,
                        headers=dict(response.headers),
                        media_type=response.media_type,
                    )

                compressed = brotli.compress(body, quality=self.quality)
                headers = dict(response.headers)
                headers["content-encoding"] = "br"
                headers["content-length"] = str(len(compressed))
                headers["vary"] = "Accept-Encoding"
                return StarletteResponse(
                    content=compressed,
                    status_code=response.status_code,
                    headers=headers,
                    media_type=response.media_type,
                )

        app.add_middleware(BrotliMiddleware, minimum_size=500, quality=4)
        logger.info("Brotli response compression middleware enabled.")
        return "brotli"
    except ImportError:
        from starlette.middleware.gzip import GZipMiddleware

        app.add_middleware(GZipMiddleware, minimum_size=500)
        logger.info("GZip compression middleware enabled (install 'brotli' for Brotli support).")
        return "gzip"
