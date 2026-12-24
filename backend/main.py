"""Farmer Sell Advisor - FastAPI Backend Application."""

import os
import sys
import time
import logging
from collections import defaultdict
from contextlib import asynccontextmanager
from typing import Dict, List, Optional

# Add project root to path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from fastapi import FastAPI, HTTPException, Header, Request, Response, Query, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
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

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] [%(name)s]: %(message)s"
)
logger = logging.getLogger("farmer_advisor.api")

# Rate limiting settings (in-memory sliding window with memory cap)
RATE_LIMIT_REQUESTS = 120
AUTH_RATE_LIMIT_REQUESTS = 15
SYNC_RATE_LIMIT_REQUESTS = 3
RATE_LIMIT_WINDOW_SECONDS = 60
MAX_TRACKED_CLIENTS = 5000
client_request_history: Dict[str, List[float]] = defaultdict(list)


def _get_client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def check_rate_limit(bucket_key: str, limit: int = RATE_LIMIT_REQUESTS) -> bool:
    """Returns True if within rate limit, False if rate exceeded."""
    now = time.time()
    cutoff = now - RATE_LIMIT_WINDOW_SECONDS
    if len(client_request_history) > MAX_TRACKED_CLIENTS:
        stale_keys = [k for k, ts_list in client_request_history.items() if not ts_list or ts_list[-1] <= cutoff]
        for k in stale_keys:
            client_request_history.pop(k, None)
    history = [t for t in client_request_history[bucket_key] if t > cutoff]
    if len(history) >= limit:
        client_request_history[bucket_key] = history
        return False
    history.append(now)
    client_request_history[bucket_key] = history
    return True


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
    allow_headers=["Authorization", "Content-Type"],
)


@app.middleware("http")
async def rate_limit_and_logging_middleware(request: Request, call_next):
    """Rate limits incoming requests, attaches security headers, and logs execution time."""
    client_ip = _get_client_ip(request)
    path = request.url.path

    # Apply endpoint-specific rate limits
    if path not in ["/api/health", "/docs", "/openapi.json"]:
        if path in ["/api/auth/login", "/api/auth/register"]:
            if not check_rate_limit(f"auth:{client_ip}", AUTH_RATE_LIMIT_REQUESTS):
                logger.warning(f"Auth rate limit exceeded for client: {client_ip}")
                return JSONResponse(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    content={"detail": "Too many authentication attempts. Please try again shortly."}
                )
        elif path == "/api/prices/sync":
            if not check_rate_limit(f"sync:{client_ip}", SYNC_RATE_LIMIT_REQUESTS):
                logger.warning(f"Sync rate limit exceeded for client: {client_ip}")
                return JSONResponse(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    content={"detail": "Sync rate limit exceeded. Please wait a minute before retrying."}
                )
        elif not check_rate_limit(f"api:{client_ip}", RATE_LIMIT_REQUESTS):
            logger.warning(f"Rate limit exceeded for client: {client_ip}")
            return JSONResponse(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                content={"detail": "Too many requests. Please slow down and try again shortly."}
            )

    start_time = time.time()
    try:
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Permissions-Policy"] = "camera=(), microphone=(self), geolocation=(self)"
        duration_ms = (time.time() - start_time) * 1000
        logger.info(f"{request.method} {path} -> {response.status_code} ({duration_ms:.1f}ms)")
        return response
    except Exception as exc:
        duration_ms = (time.time() - start_time) * 1000
        logger.error(f"Unhandled server error on {request.method} {request.url.path} ({duration_ms:.1f}ms): {exc}")
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={"detail": "An internal server error occurred. Please verify inputs and try again."}
        )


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


@app.post("/api/prices/sync", tags=["Market Data"])
def post_sync_live_prices():
    """Fetches latest daily Karnataka mandi prices from data.gov.in and refreshes in-memory data."""
    service = AdvisorService.get_instance()
    return service.sync_live_data_gov(fetch_remote=True)


@app.get("/api/crops", response_model=List[CropInfo], tags=["Master Data"])
def get_crops(
    mandi: Optional[str] = Query(None, description="Optional mandi filter to return only crops with real price data nearby"),
    radius_km: float = Query(150.0, description="Radius in km for nearby mandi crop availability")
):
    """Returns crops with verified real price reports, optionally limited to a mandi."""
    service = AdvisorService.get_instance()
    return service.get_crops(mandi=mandi, radius_km=radius_km)


@app.get("/api/districts", response_model=List[DistrictInfo], tags=["Master Data"])
def get_districts():
    """Returns all 31 Karnataka districts with market counts and active status."""
    service = AdvisorService.get_instance()
    return service.get_districts()


@app.get("/api/mandis", response_model=List[MandiItem], tags=["Market Data"])
def get_mandis(
    district: Optional[str] = Query(None, description="Optional district code or name filter"),
    crop: Optional[str] = Query(None, description="Optional crop filter"),
    lat: Optional[float] = Query(None, description="Optional farmer latitude"),
    lon: Optional[float] = Query(None, description="Optional farmer longitude")
):
    """Lists Karnataka mandis; an optional crop limits results to markets with verified reports for it."""
    service = AdvisorService.get_instance()
    return service.get_mandis(district=district, crop=crop, lat=lat, lon=lon)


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
    crop: str = Query(..., description="Crop name"),
    district: Optional[str] = Query(None, description="Filter by district"),
    radius_km: Optional[float] = Query(None, description="Radius filter in km"),
    lat: Optional[float] = Query(None, description="Farmer latitude"),
    lon: Optional[float] = Query(None, description="Farmer longitude")
):
    """Compare reported prices for a single crop across all reporting mandis in district or radius."""
    service = AdvisorService.get_instance()
    return service.compare_prices(crop=crop, district=district, radius_km=radius_km, lat=lat, lon=lon)


@app.get("/api/coverage", response_model=CoverageSummaryResponse, tags=["Master Data"])
def get_coverage():
    """Returns aggregate coverage counts across crops, districts, and tiers with freshness status."""
    service = AdvisorService.get_instance()
    return service.get_coverage_summary()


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
def post_area_report(body: AreaReportRequest):
    """Submit farmer-reported acreage. Validates single-holding limits, checks anomalies, and hashes device ID."""
    service = AdvisorService.get_instance()
    try:
        return service.record_area_report(
            district=body.district,
            season=body.season,
            year=body.year,
            acres=body.acres,
            device_id=body.device_id,
            crop=body.crop,
            taluk=body.taluk,
            village=body.village,
        )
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
):
    """Returns anonymized device submissions and quality validation flags for FPO officer review."""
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

    headers = {"User-Agent": "FarmerSellAdvisor/1.0"}

    # 1. Fetch India Post hubs (S.O / B.O)
    post_office_hubs: List[Dict[str, str]] = []
    hub_names_lower = set()
    try:
        ip_url = f"https://api.postalpincode.in/pincode/{clean_pin}"
        req = urllib.request.Request(ip_url, headers=headers)
        with urllib.request.urlopen(req, timeout=8) as resp:
            ip_data = json.loads(resp.read().decode("utf-8"))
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
    return result



# ---------------------------------------------------------------------------
# Farmer Authentication Endpoints
# ---------------------------------------------------------------------------

def _extract_bearer_token(authorization: Optional[str]) -> str:
    if not authorization:
        return ""
    parts = authorization.split(" ", 1)
    if len(parts) == 2 and parts[0].lower() == "bearer":
        return parts[1].strip()
    return authorization.strip()


@app.post("/api/auth/register", response_model=AuthResponse, tags=["Auth"])
def post_auth_register(body: FarmerRegisterRequest):
    """Create a new farmer account with mobile number and PIN."""
    try:
        return register_farmer(
            name=body.name,
            phone=body.phone,
            pin=body.pin,
            default_mandi=body.default_mandi,
            default_crop=body.default_crop,
        )
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@app.post("/api/auth/login", response_model=AuthResponse, tags=["Auth"])
def post_auth_login(body: FarmerLoginRequest):
    """Log in an existing farmer account with mobile number and PIN."""
    try:
        return login_farmer(phone=body.phone, pin=body.pin)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(e))


@app.get("/api/auth/me", response_model=FarmerProfile, tags=["Auth"])
def get_auth_me(authorization: Optional[str] = Header(None)):
    """Return the currently authenticated farmer profile."""
    token = _extract_bearer_token(authorization)
    farmer = get_farmer_by_token(token)
    if not farmer:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated.")
    return farmer


@app.post("/api/auth/logout", tags=["Auth"])
def post_auth_logout(authorization: Optional[str] = Header(None)):
    """Invalidate the current farmer session token."""
    token = _extract_bearer_token(authorization)
    logout_farmer(token)
    return {"status": "logged_out"}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("backend.main:app", host="0.0.0.0", port=8000, reload=True)

