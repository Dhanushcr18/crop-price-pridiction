"""Farmer Sell Advisor - FastAPI Backend Application."""

import asyncio
import os
import re
import sys
import time
import uuid
import logging
from collections import OrderedDict
from contextlib import asynccontextmanager
from typing import Any, Dict, List, Optional

# Add project root to path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from fastapi import FastAPI, HTTPException, Header, Request, Response, Query, Cookie, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse
from fastapi.exceptions import RequestValidationError

from backend.schemas import (
    HealthResponse,
    MandiInfo,
    ForecastResponse,
    WhereToSellRequest,
    WhereToSellResponse,
    WhenToSellRequest,
    WhenToSellResponse,
    AdviceRequest,
    AdviceResponse,
    ModelReportResponse,
    AreaReportRequest,
    AreaReportResponse,
    AreaSummaryResponse,
    CropAreaOverviewResponse,
    SupplyPriceOutlookResponse,
    CropInfo,
    DistrictInfo,
    MandiItem,
    TodayPriceResponse,
    WhereToSellSpatialRequest,
    CoverageSummaryResponse,
    FarmerRegisterRequest,
    FarmerLoginRequest,
    FarmerProfile,
    AuthResponse,
)
from backend.models_loader import AdvisorService
from backend.auth import (
    register_farmer,
    login_farmer,
    get_farmer_by_token,
    logout_farmer,
)
from backend.infra import (
    RateLimiter,
    CircuitBreakerOpenError,
    add_compression_middleware,
    cache,
    configure_logging,
    data_gov_breaker,
    idempotency_store,
    india_post_breaker,
    init_opentelemetry,
    latency_tracker,
    request_id_ctx,
)
from backend.jobs import enqueue_job, get_job

# Configure structured or text logging (LOG_FORMAT=json for production)
configure_logging()
logger = logging.getLogger("farmer_advisor.api")

# Rate limiting settings (Redis-backed when REDIS_URL is set, bounded memory fallback)
RATE_LIMIT_REQUESTS = 120
AUTH_RATE_LIMIT_REQUESTS = 15
SYNC_RATE_LIMIT_REQUESTS = 3
RATE_LIMIT_WINDOW_SECONDS = 60
API_TIMEOUT_SECONDS = float(os.environ.get("API_TIMEOUT_SECONDS", "30"))
SESSION_COOKIE_NAME = "fsa_session"
COOKIE_SECURE = os.environ.get("COOKIE_SECURE", "").lower() in ("1", "true", "yes") or (
    os.environ.get("ENVIRONMENT", "").lower() == "production"
)
ENFORCE_RBAC = os.environ.get("ENFORCE_RBAC", "false").lower() in ("1", "true", "yes")

_rate_limiter = RateLimiter(window_seconds=RATE_LIMIT_WINDOW_SECONDS, max_tracked_clients=5000)


def _get_client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def check_rate_limit(bucket_key: str, limit: int = RATE_LIMIT_REQUESTS) -> bool:
    """Returns True if within rate limit, False if rate exceeded."""
    return _rate_limiter.allow(bucket_key, limit)


def _paginate_list(
    items: List[Any],
    response: Response,
    limit: Optional[int] = None,
    offset: int = 0,
) -> List[Any]:
    """Slice a list if pagination params are provided and attach standard pagination headers."""
    total = len(items)
    safe_offset = max(0, offset)
    if limit is None:
        response.headers["X-Total-Count"] = str(total)
        response.headers["X-Offset"] = str(safe_offset)
        response.headers["X-Has-More"] = "false"
        return items[safe_offset:] if safe_offset else items
    safe_limit = max(1, min(limit, 500))
    sliced = items[safe_offset : safe_offset + safe_limit]
    response.headers["X-Total-Count"] = str(total)
    response.headers["X-Limit"] = str(safe_limit)
    response.headers["X-Offset"] = str(safe_offset)
    response.headers["X-Has-More"] = "true" if (safe_offset + safe_limit) < total else "false"
    return sliced


def _set_session_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        httponly=True,
        samesite="lax",
        secure=COOKIE_SECURE,
        max_age=30 * 24 * 3600,
        path="/",
    )


def _require_role(
    allowed_roles: List[str],
    authorization: Optional[str],
    session_cookie: Optional[str],
) -> Optional[Dict[str, Any]]:
    token = _extract_bearer_token(authorization, session_cookie)
    farmer = get_farmer_by_token(token) if token else None
    if not ENFORCE_RBAC:
        return farmer
    if not farmer:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required for this resource.",
        )
    if farmer.get("role", "farmer") not in allowed_roles:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Insufficient role permissions for this resource.",
        )
    return farmer


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Lifespan handler: loads models and panel artifacts once at application startup."""
    logger.info("Starting Farmer Sell Advisor API...")
    try:
        AdvisorService.get_instance()
        logger.info("Advisor models and services initialized successfully.")
        from backend.auth import is_using_postgres as auth_uses_postgres
        if auth_uses_postgres():
            logger.info("Persistent PostgreSQL enabled for farmer area reports and auth accounts.")
        else:
            logger.warning(
                "DATABASE_URL is NOT set! Using local SQLite (data/area_reports.db & data/farmers.db). "
                "On cloud hosts like Render, local SQLite data IS WIPED on every redeploy or restart. "
                "Set DATABASE_URL to a PostgreSQL database URL to keep data permanently."
            )
    except Exception as e:
        logger.error(f"Error during service initialization: {e}", exc_info=True)
    yield
    logger.info("Shutting down Farmer Sell Advisor API...")


app = FastAPI(
    title="Farmer Sell Advisor API",
    description=(
        "Production API powering the Farmer Sell Advisor website. "
        "Provides probabilistic price forecasts (P10/P50/P90), spatial mandi routing, "
        "temporal Monte Carlo holding simulations, and multilingual plain-language advice."
    ),
    version="1.0.0",
    lifespan=lifespan
)

# Enable CORS for trusted frontend origins only
_default_origins = [
    "https://crop-price-pridiction.vercel.app",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
]
_env_origins = [o.strip() for o in os.environ.get("ALLOWED_ORIGINS", "").split(",") if o.strip()]
ALLOWED_ORIGINS = list(dict.fromkeys(_default_origins + _env_origins))

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Idempotency-Key", "X-Request-ID"],
    expose_headers=["X-Total-Count", "X-Limit", "X-Offset", "X-Has-More", "X-Request-ID"],
)

# Enable Brotli response compression when installed (falls back to GZip automatically)
COMPRESSION_MODE = add_compression_middleware(app)

# Enable OpenTelemetry tracing when OTEL_EXPORTER_OTLP_ENDPOINT is configured
OTEL_ENABLED = init_opentelemetry(app)


@app.middleware("http")
async def rate_limit_and_logging_middleware(request: Request, call_next):
    """Rate limits incoming requests, enforces timeout, records p95 latency, attaches security headers, and logs structured metadata."""
    client_ip = _get_client_ip(request)
    path = request.url.path
    req_id = request.headers.get("x-request-id") or uuid.uuid4().hex
    token_ctx = request_id_ctx.set(req_id)

    # Apply endpoint-specific rate limits
    if path not in ["/api/health", "/api/metrics", "/docs", "/openapi.json"]:
        if path in ["/api/auth/login", "/api/auth/register"]:
            if not check_rate_limit(f"auth:{client_ip}", AUTH_RATE_LIMIT_REQUESTS):
                logger.warning(
                    "Auth rate limit exceeded",
                    extra={"client_ip": client_ip, "path": path, "method": request.method},
                )
                request_id_ctx.reset(token_ctx)
                return JSONResponse(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    headers={"X-Request-ID": req_id},
                    content={"detail": "Too many authentication attempts. Please try again shortly."},
                )
        elif path in ["/api/prices/sync", "/api/jobs/sync-prices"]:
            if not check_rate_limit(f"sync:{client_ip}", SYNC_RATE_LIMIT_REQUESTS):
                logger.warning(
                    "Sync rate limit exceeded",
                    extra={"client_ip": client_ip, "path": path, "method": request.method},
                )
                request_id_ctx.reset(token_ctx)
                return JSONResponse(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    headers={"X-Request-ID": req_id},
                    content={"detail": "Sync rate limit exceeded. Please wait a minute before retrying."},
                )
        elif not check_rate_limit(f"api:{client_ip}", RATE_LIMIT_REQUESTS):
            logger.warning(
                "Rate limit exceeded",
                extra={"client_ip": client_ip, "path": path, "method": request.method},
            )
            request_id_ctx.reset(token_ctx)
            return JSONResponse(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                headers={"X-Request-ID": req_id},
                content={"detail": "Too many requests. Please slow down and try again shortly."},
            )

    start_time = time.time()
    try:
        response = await asyncio.wait_for(call_next(request), timeout=API_TIMEOUT_SECONDS)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Permissions-Policy"] = "camera=(), microphone=(self), geolocation=(self)"
        response.headers["X-Request-ID"] = req_id
        duration_ms = (time.time() - start_time) * 1000
        latency_tracker.record(f"{request.method} {path}", duration_ms, response.status_code)
        logger.info(
            f"{request.method} {path} -> {response.status_code} ({duration_ms:.1f}ms)",
            extra={
                "method": request.method,
                "path": path,
                "status_code": response.status_code,
                "duration_ms": round(duration_ms, 2),
                "client_ip": client_ip,
            },
        )
        return response
    except asyncio.TimeoutError:
        duration_ms = (time.time() - start_time) * 1000
        latency_tracker.record(f"{request.method} {path}", duration_ms, 504)
        logger.error(f"Request timed out on {request.method} {path} after {duration_ms:.1f}ms")
        return JSONResponse(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            headers={"X-Request-ID": req_id},
            content={"detail": "The request timed out. Please try again."},
        )
    except Exception as exc:
        duration_ms = (time.time() - start_time) * 1000
        latency_tracker.record(f"{request.method} {path}", duration_ms, 500)
        logger.error(f"Unhandled server error on {request.method} {request.url.path} ({duration_ms:.1f}ms): {exc}")
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            headers={"X-Request-ID": req_id},
            content={"detail": "An internal server error occurred. Please verify inputs and try again."},
        )
    finally:
        request_id_ctx.reset(token_ctx)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    """Returns farmer-friendly validation error messages."""
    errors = []
    for err in exc.errors():
        field = " -> ".join([str(x) for x in err.get("loc", []) if x != "body"])
        msg = err.get("msg", "Invalid value")
        errors.append(f"{field}: {msg}" if field else msg)
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        content={
            "detail": "Input validation error",
            "errors": errors,
            "friendly_message": "Please check your inputs (e.g. quantity must be positive, mandi must be valid)."
        }
    )


# ---------------------------------------------------------------------------
# API Endpoints
# ---------------------------------------------------------------------------

@app.get("/api/health", response_model=HealthResponse, tags=["System"])
def get_health():
    """Health, model version, data freshness, and synthetic provenance status."""
    service = AdvisorService.get_instance()
    return service.get_health_status()


@app.get("/api/metrics", tags=["System"])
def get_metrics(format: str = Query("json", description="'json' or 'prometheus'")):
    """Rolling API latency percentiles (p50/p95/p99), error rate, cache backend, and circuit breaker state."""
    if format.lower() == "prometheus":
        return PlainTextResponse(
            content=latency_tracker.to_prometheus(),
            media_type="text/plain; version=0.0.4",
        )
    snap = latency_tracker.snapshot()
    snap["compression"] = COMPRESSION_MODE
    snap["opentelemetry_enabled"] = OTEL_ENABLED
    return snap


@app.post("/api/prices/sync", tags=["Market Data"])
def post_sync_live_prices():
    """Fetches latest daily Karnataka mandi prices from data.gov.in and refreshes in-memory data."""
    service = AdvisorService.get_instance()
    try:
        result = data_gov_breaker.call(service.sync_live_data_gov, fetch_remote=True)
        cache.delete_prefix("crops:")
        cache.delete_prefix("mandis:")
        cache.delete_prefix("coverage:")
        return result
    except CircuitBreakerOpenError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Live price sync temporarily paused due to upstream instability. Please retry shortly.",
        )


@app.post("/api/jobs/sync-prices", status_code=status.HTTP_202_ACCEPTED, tags=["Jobs"])
def enqueue_sync_live_prices():
    """Enqueues heavy data.gov.in price sync as a background job and returns a pollable job_id."""
    service = AdvisorService.get_instance()

    def _task():
        res = data_gov_breaker.call(service.sync_live_data_gov, fetch_remote=True)
        cache.delete_prefix("crops:")
        cache.delete_prefix("mandis:")
        cache.delete_prefix("coverage:")
        return res

    return enqueue_job("sync_live_prices", _task)


@app.get("/api/jobs/{job_id}", tags=["Jobs"])
def get_job_status(job_id: str):
    """Returns the status and result of a background job."""
    job = get_job(job_id)
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found.")
    return job


@app.get("/api/crops", response_model=List[CropInfo], tags=["Master Data"])
def get_crops(
    response: Response,
    mandi: Optional[str] = Query(None, description="Optional mandi filter to return only crops with real price data nearby"),
    radius_km: float = Query(150.0, description="Radius in km for nearby mandi crop availability"),
    limit: Optional[int] = Query(None, ge=1, le=500, description="Optional page size"),
    offset: int = Query(0, ge=0, description="Optional pagination offset"),
):
    """Returns crops with verified real price reports, optionally limited to a mandi (cached + paginated)."""
    cache_key = f"crops:{mandi or 'all'}:{radius_km}"
    cached = cache.get_json(cache_key)
    if cached is None:
        service = AdvisorService.get_instance()
        cached = service.get_crops(mandi=mandi, radius_km=radius_km)
        cache.set_json(cache_key, cached, ttl_seconds=300)
    return _paginate_list(cached, response, limit=limit, offset=offset)


@app.get("/api/districts", response_model=List[DistrictInfo], tags=["Master Data"])
def get_districts():
    """Returns all 31 Karnataka districts with market counts and active status (cached)."""
    cache_key = "districts:all"
    cached = cache.get_json(cache_key)
    if cached is None:
        service = AdvisorService.get_instance()
        cached = service.get_districts()
        cache.set_json(cache_key, cached, ttl_seconds=600)
    return cached


@app.get("/api/mandis", response_model=List[MandiItem], tags=["Market Data"])
def get_mandis(
    response: Response,
    district: Optional[str] = Query(None, description="Optional district code or name filter"),
    crop: Optional[str] = Query(None, description="Optional crop filter"),
    lat: Optional[float] = Query(None, description="Optional farmer latitude"),
    lon: Optional[float] = Query(None, description="Optional farmer longitude"),
    limit: Optional[int] = Query(None, ge=1, le=500, description="Optional page size"),
    offset: int = Query(0, ge=0, description="Optional pagination offset"),
):
    """Lists Karnataka mandis; an optional crop limits results to markets with verified reports for it (cached + paginated)."""
    cache_key = f"mandis:{district or ''}:{crop or ''}:{lat or ''}:{lon or ''}"
    cached = cache.get_json(cache_key)
    if cached is None:
        service = AdvisorService.get_instance()
        cached = service.get_mandis(district=district, crop=crop, lat=lat, lon=lon)
        cache.set_json(cache_key, cached, ttl_seconds=300)
    return _paginate_list(cached, response, limit=limit, offset=offset)


@app.get("/api/today-price", response_model=TodayPriceResponse, tags=["Market Data"])
def get_today_price(
    crop: str = Query(..., description="Crop name e.g. 'Onion', 'Tomato'"),
    mandi: str = Query(..., description="Mandi name e.g. 'BENGALURU', 'Kolar'")
):
    """Latest reported price for crop and mandi. Returns 'Data under review' for quarantined markets, 'Not available' for unrecorded."""
    service = AdvisorService.get_instance()
    return service.get_today_price(crop=crop, mandi=mandi)


@app.get("/api/prices/compare", tags=["Market Data"])
def get_prices_compare(
    response: Response,
    crop: str = Query(..., description="Crop name"),
    district: Optional[str] = Query(None, description="Filter by district"),
    radius_km: Optional[float] = Query(None, description="Radius filter in km"),
    lat: Optional[float] = Query(None, description="Farmer latitude"),
    lon: Optional[float] = Query(None, description="Farmer longitude"),
    limit: Optional[int] = Query(None, ge=1, le=500, description="Optional page size"),
    offset: int = Query(0, ge=0, description="Optional pagination offset"),
):
    """Compare reported prices for a single crop across all reporting mandis in district or radius (paginated)."""
    service = AdvisorService.get_instance()
    results = service.compare_prices(crop=crop, district=district, radius_km=radius_km, lat=lat, lon=lon)
    if isinstance(results, list):
        return _paginate_list(results, response, limit=limit, offset=offset)
    return results


@app.get("/api/coverage", response_model=CoverageSummaryResponse, tags=["Master Data"])
def get_coverage():
    """Returns aggregate coverage counts across crops, districts, and tiers with freshness status (cached)."""
    cache_key = "coverage:summary"
    cached = cache.get_json(cache_key)
    if cached is None:
        service = AdvisorService.get_instance()
        cached = service.get_coverage_summary()
        cache.set_json(cache_key, cached, ttl_seconds=300)
    return cached


@app.get("/api/forecast", tags=["Forecasting"])
def get_forecast(
    mandi: str = Query(..., description="Name of the APMC mandi"),
    crop: str = Query("Onion", description="Crop name")
):
    """P10/P50/P90 price forecast across 7, 14, and 30 days. Tier A only (strictly disabled while Tier A count is 0)."""
    service = AdvisorService.get_instance()
    return service.get_forecast(crop=crop, mandi=mandi)


@app.post("/api/where-to-sell", tags=["Decision Support"])
def post_where_to_sell(body: WhereToSellSpatialRequest):
    """Ranks ALL nearby mandis in range by net price deducting transport freight, statutory fees, and transit shrinkage."""
    service = AdvisorService.get_instance()
    return service.evaluate_where_to_sell(
        crop=body.crop,
        farmer_location=body.farmer_location,
        lat=body.lat,
        lon=body.lon,
        quantity_quintals=body.quantity_quintals,
        radius_km=body.radius_km
    )


@app.post("/api/when-to-sell", response_model=WhenToSellResponse, tags=["Decision Support"])
def post_when_to_sell(body: WhenToSellRequest):
    """Monte Carlo simulation of holding vs selling today under decay rates and debt interest."""
    service = AdvisorService.get_instance()
    return service.evaluate_when_to_sell(
        farmer_location=body.farmer_location,
        quantity_quintals=body.quantity_quintals,
        storage_type=body.storage_type,
        has_trader_debt=body.has_trader_debt,
        simulate_credit_comparison=body.simulate_credit_comparison,
        crop=body.crop or "Onion"
    )


@app.post("/api/advice", response_model=AdviceResponse, tags=["Agent Advice"])
def post_advice(body: AdviceRequest):
    """Plain-language multilingual advice (English, Hindi, Kannada) with uncertainty bands and farmer autonomy notice."""
    service = AdvisorService.get_instance()
    return service.generate_plain_language_advice(
        farmer_location=body.farmer_location,
        quantity_quintals=body.quantity_quintals,
        storage_type=body.storage_type,
        has_trader_debt=body.has_trader_debt,
        language=body.language,
        crop=body.crop
    )


@app.get("/api/model-report", response_model=ModelReportResponse, tags=["Model Transparency"])
def get_model_report():
    """Full transparency report: metrics vs baselines, horizon coverage audit, config assumptions, and limitations."""
    service = AdvisorService.get_instance()
    return service.get_model_report()


# ---------------------------------------------------------------------------
# Crop Area & Supply Outlook Endpoints
# ---------------------------------------------------------------------------

@app.post("/api/area-report", response_model=AreaReportResponse, tags=["Crop Area"])
def post_area_report(
    body: AreaReportRequest,
    response: Response,
    idempotency_key: Optional[str] = Header(None, alias="Idempotency-Key"),
):
    """Submit farmer-reported acreage with Idempotency-Key support to prevent duplicate writes."""
    clean_idem = (idempotency_key or "").strip()[:128]
    if clean_idem:
        cached = idempotency_store.get(f"area-report:{clean_idem}")
        if cached:
            response.headers["X-Idempotency-Replay"] = "true"
            return JSONResponse(status_code=cached["status_code"], content=cached["body"])

    service = AdvisorService.get_instance()
    try:
        result = service.record_area_report(
            district=body.district,
            season=body.season,
            year=body.year,
            acres=body.acres,
            device_id=body.device_id,
            crop=body.crop,
            taluk=body.taluk,
            village=body.village,
        )
        if clean_idem:
            payload = result.model_dump() if hasattr(result, "model_dump") else result
            idempotency_store.save(f"area-report:{clean_idem}", status.HTTP_200_OK, payload)
        return result
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(e))


@app.get("/api/area-summary", response_model=AreaSummaryResponse, tags=["Crop Area"])
def get_area_summary(
    district: str = Query("Mysuru", description="Karnataka district name"),
    season: str = Query("Kharif", description="Season e.g. 'Kharif', 'Rabi'"),
    year: str = Query("2024-25", description="Agricultural year e.g. '2024-25'"),
    crop: str = Query("Onion", description="Crop name e.g. 'Onion', 'Tomato'"),
    taluk: Optional[str] = Query(None, description="Optional taluk name"),
    village: Optional[str] = Query(None, description="Optional village name"),
):
    """Aggregates farmer-reported acreage vs official district, state, and country statistics with coverage ratio."""
    service = AdvisorService.get_instance()
    return service.get_area_summary(
        district=district, season=season, year=year, crop=crop, taluk=taluk, village=village
    )


@app.get("/api/supply-price-outlook", response_model=SupplyPriceOutlookResponse, tags=["Crop Area"])
def get_supply_price_outlook(
    district: str = Query("Mysuru", description="Karnataka district name"),
    season: str = Query("Kharif", description="Season e.g. 'Kharif', 'Rabi'"),
    year: str = Query("2024-25", description="Agricultural year e.g. '2024-25'"),
    crop: str = Query("Onion", description="Crop name e.g. 'Onion', 'Tomato'"),
    taluk: Optional[str] = Query(None, description="Optional taluk name"),
    village: Optional[str] = Query(None, description="Optional village name"),
):
    """Provides 30/60/90-day price outlook linked to official supply signals with farmer autonomy notice."""
    service = AdvisorService.get_instance()
    return service.get_supply_price_outlook(
        district=district, season=season, year=year, crop=crop, taluk=taluk, village=village
    )


@app.get("/api/area-reports/officer-review", tags=["Crop Area"])
def get_officer_review(
    district: str = Query("Mysuru", description="Karnataka district name"),
    limit: int = Query(20, ge=1, le=200, description="Max submissions to return"),
    crop: Optional[str] = Query(None, description="Optional crop filter"),
    taluk: Optional[str] = Query(None, description="Optional taluk filter"),
    authorization: Optional[str] = Header(None),
    fsa_session: Optional[str] = Cookie(None),
):
    """Returns anonymized device submissions and quality validation flags for FPO officer review (RBAC-aware)."""
    _require_role(["officer", "admin"], authorization, fsa_session)
    service = AdvisorService.get_instance()
    return service.get_officer_review_data(district=district, limit=limit, crop=crop, taluk=taluk)


@app.get("/api/area-overview", response_model=CropAreaOverviewResponse, tags=["Crop Area"])
def get_area_overview(
    district: Optional[str] = Query(None, description="Karnataka district name (or 'all')"),
    taluk: Optional[str] = Query(None, description="Optional taluk name (or 'all')"),
    village: Optional[str] = Query(None, description="Optional village name (or 'all')"),
    season: Optional[str] = Query(None, description="Optional season filter (or 'all')"),
    year: Optional[str] = Query(None, description="Optional agricultural year filter (or 'all')"),
):
    """Aggregates all crops and total acres for a selected district and village with chart and analysis data."""
    service = AdvisorService.get_instance()
    return service.get_area_overview(
        district=district, taluk=taluk, village=village, season=season, year=year
    )


@app.get("/api/area-reports/mine", tags=["Crop Area"])
def get_my_area_reports(
    device_id: str = Query(..., min_length=1, max_length=200, description="Device ID of the submitting farmer"),
):
    """Returns only the crop area reports added by this specific user/device."""
    service = AdvisorService.get_instance()
    return {"reports": service.get_my_area_reports(device_id=device_id)}


@app.delete("/api/area-report/{report_id}", tags=["Crop Area"])
def delete_area_report(
    report_id: int,
    device_id: str = Query(..., min_length=1, max_length=200, description="Device ID of the submitting farmer"),
):
    """Deletes a crop area report ONLY if it belongs to the requesting user/device."""
    service = AdvisorService.get_instance()
    deleted = service.delete_area_report(report_id=report_id, device_id=device_id)
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Report not found or you do not have permission to delete it.",
        )
    return {"deleted": True, "id": report_id}


@app.get("/api/area-reports/storage-status", tags=["Crop Area"])
def get_area_storage_status():
    """Reports whether farmer area reports and auth accounts are persisted to PostgreSQL or ephemeral SQLite."""
    from backend.auth import is_using_postgres as auth_uses_postgres

    service = AdvisorService.get_instance()
    area_pg = bool(getattr(service.area_repo, "use_postgres", False))
    auth_pg = auth_uses_postgres()
    return {
        "storage": "postgresql" if area_pg else "sqlite",
        "area_storage": "postgresql" if area_pg else "sqlite",
        "auth_storage": "postgresql" if auth_pg else "sqlite",
        "persistent_across_redeploys": area_pg and auth_pg,
    }


_pincode_villages_cache: Dict[str, Dict] = {}
_lgd_pincode_map: Optional[Dict[str, List[str]]] = None


def _get_lgd_pincode_map() -> Dict[str, List[str]]:
    global _lgd_pincode_map
    if _lgd_pincode_map is not None:
        return _lgd_pincode_map
    import json
    lgd_path = os.path.join(
        os.path.dirname(__file__), "..", "data", "master", "karnataka_pincode_villages.json"
    )
    if os.path.exists(lgd_path):
        try:
            with open(lgd_path, "r", encoding="utf-8") as f:
                _lgd_pincode_map = json.load(f)
                return _lgd_pincode_map
        except Exception as e:
            logger.warning(f"Failed to load LGD pincode map: {e}")
    _lgd_pincode_map = {}
    return _lgd_pincode_map


@app.get("/api/locations/pincode-villages", tags=["Master Data"])
def get_pincode_villages(
    pincode: str = Query(..., description="6-digit Indian PIN code e.g. '577550'"),
):
    """Returns BOTH India Post hubs (S.O/B.O) AND official LGD Karnataka revenue villages for a PIN code."""
    import json
    import urllib.request

    clean_pin = "".join(ch for ch in pincode if ch.isdigit())[:6]
    if len(clean_pin) != 6:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Please provide a valid 6-digit PIN code.",
        )

    if clean_pin in _pincode_villages_cache:
        return _pincode_villages_cache[clean_pin]

    redis_cached = cache.get_json(f"pincode:{clean_pin}")
    if redis_cached:
        _pincode_villages_cache[clean_pin] = redis_cached
        return redis_cached

    headers = {"User-Agent": "FarmerSellAdvisor/1.0"}

    # 1. Fetch India Post hubs (S.O / B.O) protected by circuit breaker
    post_office_hubs: List[Dict[str, str]] = []
    hub_names_lower = set()
    try:
        def _fetch_india_post():
            ip_url = f"https://api.postalpincode.in/pincode/{clean_pin}"
            req = urllib.request.Request(ip_url, headers=headers)
            with urllib.request.urlopen(req, timeout=5) as resp:
                return json.loads(resp.read().decode("utf-8"))

        ip_data = india_post_breaker.call(_fetch_india_post)
        entry = ip_data[0] if isinstance(ip_data, list) and ip_data else {}
        for po in entry.get("PostOffice") or []:
            name = str(po.get("Name") or "").strip()
            if name and name.lower() not in hub_names_lower:
                hub_names_lower.add(name.lower())
                post_office_hubs.append({
                    "name": name,
                    "branch_type": str(po.get("BranchType") or ""),
                    "district": str(po.get("District") or ""),
                    "pincode": clean_pin,
                })
        post_office_hubs.sort(key=lambda x: x["name"].lower())
    except CircuitBreakerOpenError:
        logger.warning(f"India Post circuit breaker OPEN; serving LGD directory only for {clean_pin}")
    except Exception as e:
        logger.warning(f"India Post lookup failed for {clean_pin}: {e}")

    # 2. Load official LGD Karnataka villages for this PIN code (instant, zero external timeouts!)
    lgd_map = _get_lgd_pincode_map()
    surrounding_villages = [
        v for v in lgd_map.get(clean_pin, [])
        if v.strip().lower() not in hub_names_lower
    ]

    result = {
        "pincode": clean_pin,
        "post_office_hubs": post_office_hubs,
        "surrounding_villages": surrounding_villages,
        "source": "Official LGD Karnataka Directory (Dec 2026) + India Post",
    }
    if post_office_hubs or surrounding_villages:
        _pincode_villages_cache[clean_pin] = result
        cache.set_json(f"pincode:{clean_pin}", result, ttl_seconds=86400)
    return result



# ---------------------------------------------------------------------------
# Farmer Authentication Endpoints
# ---------------------------------------------------------------------------

def _extract_bearer_token(
    authorization: Optional[str],
    session_cookie: Optional[str] = None,
) -> str:
    if authorization:
        parts = authorization.split(" ", 1)
        if len(parts) == 2 and parts[0].lower() == "bearer":
            return parts[1].strip()
        return authorization.strip()
    if session_cookie:
        return session_cookie.strip()
    return ""


@app.post("/api/auth/register", response_model=AuthResponse, tags=["Auth"])
def post_auth_register(body: FarmerRegisterRequest, response: Response):
    """Create a new farmer account with mobile number and PIN (sets secure HttpOnly cookie)."""
    try:
        result = register_farmer(
            name=body.name,
            phone=body.phone,
            pin=body.pin,
            default_mandi=body.default_mandi,
            default_crop=body.default_crop,
        )
        _set_session_cookie(response, result["token"])
        return result
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@app.post("/api/auth/login", response_model=AuthResponse, tags=["Auth"])
def post_auth_login(body: FarmerLoginRequest, response: Response):
    """Log in an existing farmer account with mobile number and PIN (sets secure HttpOnly cookie)."""
    try:
        result = login_farmer(phone=body.phone, pin=body.pin)
        _set_session_cookie(response, result["token"])
        return result
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(e))


@app.get("/api/auth/me", response_model=FarmerProfile, tags=["Auth"])
def get_auth_me(
    authorization: Optional[str] = Header(None),
    fsa_session: Optional[str] = Cookie(None),
):
    """Return the currently authenticated farmer profile."""
    token = _extract_bearer_token(authorization, fsa_session)
    farmer = get_farmer_by_token(token)
    if not farmer:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated.")
    return farmer


@app.post("/api/auth/logout", tags=["Auth"])
def post_auth_logout(
    response: Response,
    authorization: Optional[str] = Header(None),
    fsa_session: Optional[str] = Cookie(None),
):
    """Invalidate the current farmer session token and clear session cookie."""
    token = _extract_bearer_token(authorization, fsa_session)
    logout_farmer(token)
    response.delete_cookie(key=SESSION_COOKIE_NAME, path="/")
    return {"status": "logged_out"}


# ---- Neural Text-to-Speech (Kannada / Hindi / English) ----
_TTS_VOICE_MAP = {
    "kn": ("kn-IN-SapnaNeural", "-8%"),
    "hi": ("hi-IN-SwaraNeural", "-5%"),
    "en": ("en-IN-NeerjaNeural", "-5%"),
}
_TTS_CACHE: "OrderedDict[tuple, bytes]" = OrderedDict()
_TTS_CACHE_MAX_ITEMS = 128


def _clean_tts_text(text: str, lang: str) -> str:
    s = (text or "").strip()
    if lang == "kn":
        s = s.replace("₹", " ರೂಪಾಯಿ ")
        s = re.sub(r"\bquintals?\b", "ಕ್ವಿಂಟಾಲ್", s, flags=re.IGNORECASE)
        s = re.sub(r"\bacres?\b", "ಎಕರೆ", s, flags=re.IGNORECASE)
        s = re.sub(r"\bmodal\s+price\b", "ಮಾದರಿ ಬೆಲೆ", s, flags=re.IGNORECASE)
    elif lang == "hi":
        s = s.replace("₹", " रुपये ")
        s = re.sub(r"\bquintals?\b", "क्विंटल", s, flags=re.IGNORECASE)
        s = re.sub(r"\bacres?\b", "एकड़", s, flags=re.IGNORECASE)
    else:
        s = s.replace("₹", " rupees ")
    s = s.replace("•", ", ").replace("|", ", ").replace("*", "").replace("#", "")
    s = re.sub(r"\s+", " ", s).strip()
    return s[:1000]


@app.get("/api/tts", tags=["Voice"])
async def get_tts_audio(
    text: str = Query(..., min_length=1, max_length=1200, description="Text to synthesize"),
    lang: str = Query("kn", description="Language code: kn, hi, or en"),
):
    """Synthesize natural neural speech (MP3) for Kannada, Hindi, or English."""
    lang_code = lang.lower().strip()
    if lang_code not in _TTS_VOICE_MAP:
        lang_code = "en"

    cleaned = _clean_tts_text(text, lang_code)
    if not cleaned:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Text is empty.")

    voice, rate = _TTS_VOICE_MAP[lang_code]
    cache_key = (lang_code, voice, rate, cleaned)
    cached = _TTS_CACHE.get(cache_key)
    if cached is not None:
        _TTS_CACHE.move_to_end(cache_key)
        return Response(
            content=cached,
            media_type="audio/mpeg",
            headers={"Cache-Control": "public, max-age=86400"},
        )

    try:
        import edge_tts

        communicate = edge_tts.Communicate(cleaned, voice, rate=rate)
        audio_bytes = bytearray()
        async for chunk in communicate.stream():
            if chunk.get("type") == "audio":
                audio_bytes.extend(chunk["data"])
        if not audio_bytes:
            raise RuntimeError("Empty audio stream from TTS provider")
        data = bytes(audio_bytes)
        _TTS_CACHE[cache_key] = data
        if len(_TTS_CACHE) > _TTS_CACHE_MAX_ITEMS:
            _TTS_CACHE.popitem(last=False)
        return Response(
            content=data,
            media_type="audio/mpeg",
            headers={"Cache-Control": "public, max-age=86400"},
        )
    except Exception as exc:
        logger.warning(f"Neural TTS failed for lang={lang_code}: {exc}")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Neural TTS is temporarily unavailable.",
        )


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("backend.main:app", host="0.0.0.0", port=8000, reload=True)

