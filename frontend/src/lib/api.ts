import {
  HealthResponse,
  MandiInfo,
  ForecastResponse,
  WhereToSellResponse,
  WhenToSellResponse,
  AdviceResponse,
  ModelReportResponse,
  AreaReportRequest,
  AreaReportResponse,
  AreaSummaryResponse,
  CropAreaOverviewResponse,
  SupplyPriceOutlookResponse,
  CropInfo,
  DistrictInfo,
  MandiDetailItem,
  TodayPriceResponse,
  PriceComparisonItem,
  WhereToSellSpatialResponse,
  CoverageSummaryResponse,
  FarmerProfile,
  AuthResponse
} from "../types/api";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
const DEFAULT_API_TIMEOUT_MS = 20000;
const AREA_OVERVIEW_TIMEOUT_MS = 45000;

export function readCachedValue<T>(cacheKey: string): T | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(`fsa_v4_cache_${cacheKey}`);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function getAreaOverviewCacheKey(params?: {
  district?: string;
  taluk?: string;
  village?: string;
  season?: string;
  year?: string;
}): string {
  const searchParams = new URLSearchParams();
  if (params?.district && params.district !== "All") searchParams.set("district", params.district);
  if (params?.taluk && params.taluk !== "All") searchParams.set("taluk", params.taluk);
  if (params?.village && params.village !== "All") searchParams.set("village", params.village);
  if (params?.season && params.season !== "All") searchParams.set("season", params.season);
  if (params?.year && params.year !== "All") searchParams.set("year", params.year);
  return `area_overview_${searchParams.toString() || "all"}`;
}

export function readCachedAreaOverview(params?: {
  district?: string;
  taluk?: string;
  village?: string;
  season?: string;
  year?: string;
}): CropAreaOverviewResponse | null {
  return readCachedValue<CropAreaOverviewResponse>(getAreaOverviewCacheKey(params));
}

export function readCachedMandisForCrop(crop: string): MandiDetailItem[] | null {
  const searchParams = new URLSearchParams();
  if (crop) searchParams.set("crop", crop);
  const qs = searchParams.toString();
  const cacheKey = crop
    ? `reported_mandis_by_crop_${qs}`
    : `mandis_filtered_${qs}`;
  return readCachedValue<MandiDetailItem[]>(cacheKey);
}

async function fetchWithTimeout(
  url: string,
  options?: RequestInit,
  timeoutMs: number = DEFAULT_API_TIMEOUT_MS
): Promise<Response> {
  if (options?.signal) {
    return fetch(url, options);
  }
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
    });
  } catch (err: any) {
    if (timedOut || err?.name === "AbortError") {
      const timeoutErr = new Error("Request timed out");
      timeoutErr.name = "TimeoutError";
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchWithCache<T>(url: string, cacheKey: string, options?: RequestInit): Promise<T> {
  try {
    const res = await fetchWithTimeout(url, options);
    if (!res.ok) {
      throw new Error(`API error: ${res.status} ${res.statusText}`);
    }
    const data = await res.json();
    if (typeof window !== "undefined") {
      try {
        const shouldSkipCache =
          (data && typeof data === "object" && "available" in data && data.available === false) ||
          (data && typeof data === "object" && "results" in data && Array.isArray(data.results) && data.results.length === 0);
        if (!shouldSkipCache) {
          localStorage.setItem(`fsa_v4_cache_${cacheKey}`, JSON.stringify(data));
        }
      } catch {
        // quota exceeded or private mode
      }
    }
    return data;
  } catch (err) {
    if (typeof window !== "undefined") {
      const cached = localStorage.getItem(`fsa_v4_cache_${cacheKey}`);
      if (cached) {
        console.warn(`Network unavailable, returning cached offline response for ${cacheKey}`);
        return JSON.parse(cached);
      }
    }
    throw err;
  }
}

export async function getHealth(): Promise<HealthResponse> {
  return fetchWithCache<HealthResponse>(`${API_BASE}/api/health`, "health");
}

export async function getMandis(userLocation?: string): Promise<MandiInfo[]> {
  const query = userLocation ? `?user_location=${encodeURIComponent(userLocation)}` : "";
  return fetchWithCache<MandiInfo[]>(`${API_BASE}/api/mandis${query}`, `mandis_${userLocation || "all"}`);
}

export async function getForecast(mandi: string, crop?: string): Promise<ForecastResponse> {
  const cropParam = crop ? `&crop=${encodeURIComponent(crop)}` : "";
  return fetchWithCache<ForecastResponse>(
    `${API_BASE}/api/forecast?mandi=${encodeURIComponent(mandi)}${cropParam}`,
    `forecast_${mandi}_${crop || "all"}`
  );
}

export async function getWhereToSell(
  farmerLocation: string,
  quantityQuintals: number,
  horizonDays: number = 7,
  crop: string = "Onion"
): Promise<WhereToSellResponse> {
  return fetchWithCache<WhereToSellResponse>(
    `${API_BASE}/api/where-to-sell`,
    `where_${farmerLocation}_${quantityQuintals}_${horizonDays}_${crop}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        crop: crop || "Onion",
        farmer_location: farmerLocation,
        quantity_quintals: quantityQuintals,
        horizon_days: horizonDays,
      }),
    }
  );
}

export async function getWhenToSell(
  farmerLocation: string,
  quantityQuintals: number,
  storageType: string = "open",
  hasTraderDebt: boolean = false,
  crop: string = "Onion"
): Promise<WhenToSellResponse> {
  return fetchWithCache<WhenToSellResponse>(
    `${API_BASE}/api/when-to-sell`,
    `when_${farmerLocation}_${quantityQuintals}_${storageType}_${hasTraderDebt}_${crop}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        farmer_location: farmerLocation,
        quantity_quintals: quantityQuintals,
        storage_type: storageType,
        has_trader_debt: hasTraderDebt,
        simulate_credit_comparison: true,
        crop: crop || "Onion",
      }),
    }
  );
}

export async function getAdvice(
  farmerLocation: string,
  quantityQuintals: number,
  storageType: string = "open",
  hasTraderDebt: boolean = false,
  language: string = "en",
  crop: string = "Onion"
): Promise<AdviceResponse> {
  return fetchWithCache<AdviceResponse>(
    `${API_BASE}/api/advice`,
    `advice_${farmerLocation}_${quantityQuintals}_${storageType}_${hasTraderDebt}_${language}_${crop}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        crop: crop || "Onion",
        farmer_location: farmerLocation,
        quantity_quintals: quantityQuintals,
        storage_type: storageType,
        has_trader_debt: hasTraderDebt,
        language: language,
      }),
    }
  );
}

export async function getModelReport(): Promise<ModelReportResponse> {
  return fetchWithCache<ModelReportResponse>(`${API_BASE}/api/model-report`, "model_report");
}

export interface MyAreaReportItem {
  id: number;
  crop: string;
  district: string;
  taluk: string;
  village: string;
  season: string;
  year: string;
  acres: number;
  is_anomaly: boolean;
  created_at: string;
  updated_at: string;
}

function clearAreaCaches() {
  if (typeof window !== "undefined") {
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (
          k &&
          (k.includes("area_overview_") ||
            k.includes("area_summary_") ||
            k.includes("supply_outlook_"))
        ) {
          keysToRemove.push(k);
        }
      }
      keysToRemove.forEach((k) => localStorage.removeItem(k));
    } catch {
      // ignore storage errors
    }
  }
}

export async function getMyAreaReports(deviceId: string): Promise<MyAreaReportItem[]> {
  if (!deviceId) return [];
  const res = await fetch(
    `${API_BASE}/api/area-reports/mine?device_id=${encodeURIComponent(deviceId)}&_t=${Date.now()}`,
    { cache: "no-store" }
  );
  if (!res.ok) {
    throw new Error(`Failed to load your reports (${res.status})`);
  }
  const data = await res.json();
  return Array.isArray(data?.reports) ? data.reports : [];
}

export async function deleteAreaReport(reportId: number, deviceId: string): Promise<{ deleted: boolean; id: number }> {
  const res = await fetch(
    `${API_BASE}/api/area-report/${encodeURIComponent(String(reportId))}?device_id=${encodeURIComponent(deviceId)}`,
    { method: "DELETE" }
  );
  if (!res.ok) {
    const errorBody = await res.json().catch(() => ({}));
    throw new Error(errorBody.detail || `Failed to delete report (${res.status})`);
  }
  clearAreaCaches();
  return res.json();
}

export async function submitAreaReport(req: AreaReportRequest): Promise<AreaReportResponse> {
  const res = await fetch(`${API_BASE}/api/area-report`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(req),
  });
  if (!res.ok) {
    const errorBody = await res.json().catch(() => ({}));
    throw new Error(errorBody.detail || `Failed to submit area report (${res.status})`);
  }
  // Immediately invalidate cached area overview / summary entries so fresh totals show right away
  clearAreaCaches();
  return res.json();
}

export async function getAreaSummary(
  district: string = "Mysuru",
  season: string = "Kharif",
  year: string = "2024-25",
  crop: string = "Onion",
  taluk?: string,
  village?: string
): Promise<AreaSummaryResponse> {
  const params = new URLSearchParams({ district, season, year, crop });
  if (taluk) params.set("taluk", taluk);
  if (village) params.set("village", village);
  return fetchWithCache<AreaSummaryResponse>(
    `${API_BASE}/api/area-summary?${params.toString()}`,
    `area_summary_${crop}_${district}_${taluk || ""}_${season}_${year}`
  );
}

export async function getSupplyPriceOutlook(
  district: string = "Mysuru",
  season: string = "Kharif",
  year: string = "2024-25",
  crop: string = "Onion",
  taluk?: string,
  village?: string
): Promise<SupplyPriceOutlookResponse> {
  const params = new URLSearchParams({ district, season, year, crop });
  if (taluk) params.set("taluk", taluk);
  if (village) params.set("village", village);
  return fetchWithCache<SupplyPriceOutlookResponse>(
    `${API_BASE}/api/supply-price-outlook?${params.toString()}`,
    `supply_outlook_${crop}_${district}_${taluk || ""}_${season}_${year}`
  );
}

export async function getOfficerReview(
  district: string = "all",
  limit: number = 50,
  crop?: string,
  taluk?: string
): Promise<any> {
  const params = new URLSearchParams({
    district: district && district.trim() ? district.trim() : "all",
    limit: String(limit),
    _t: String(Date.now()),
  });
  if (crop && crop.trim()) params.set("crop", crop.trim());
  if (taluk && taluk.trim()) params.set("taluk", taluk.trim());

  const headers: Record<string, string> = {};
  if (typeof window !== "undefined") {
    try {
      const token = localStorage.getItem("fsa_auth_token");
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    } catch {
      // ignore storage access errors
    }
  }

  const res = await fetchWithTimeout(
    `${API_BASE}/api/area-reports/officer-review?${params.toString()}`,
    {
      cache: "no-store",
      credentials: "include",
      headers,
    },
    AREA_OVERVIEW_TIMEOUT_MS
  );
  if (!res.ok) {
    let detail = res.statusText || `HTTP ${res.status}`;
    try {
      const body = await res.json();
      if (body?.detail) detail = String(body.detail);
    } catch {
      // ignore json parse errors
    }
    throw new Error(`Failed to fetch officer review: ${detail}`);
  }
  return res.json();
}

export async function getAreaOverview(params?: {
  district?: string;
  taluk?: string;
  village?: string;
  season?: string;
  year?: string;
}): Promise<CropAreaOverviewResponse> {
  const searchParams = new URLSearchParams();
  if (params?.district && params.district !== "All") searchParams.set("district", params.district);
  if (params?.taluk && params.taluk !== "All") searchParams.set("taluk", params.taluk);
  if (params?.village && params.village !== "All") searchParams.set("village", params.village);
  if (params?.season && params.season !== "All") searchParams.set("season", params.season);
  if (params?.year && params.year !== "All") searchParams.set("year", params.year);
  const cacheKey = getAreaOverviewCacheKey(params);
  searchParams.set("_t", String(Date.now()));
  const qs = searchParams.toString();
  try {
    const res = await fetchWithTimeout(
      `${API_BASE}/api/area-overview?${qs}`,
      { cache: "no-store" },
      AREA_OVERVIEW_TIMEOUT_MS
    );
    if (!res.ok) {
      throw new Error(`API error: ${res.status} ${res.statusText}`);
    }
    const data: CropAreaOverviewResponse = await res.json();
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem(`fsa_v4_cache_${cacheKey}`, JSON.stringify(data));
      } catch {
        // quota exceeded or private mode
      }
    }
    return data;
  } catch (err) {
    const cached = readCachedValue<CropAreaOverviewResponse>(cacheKey);
    if (cached) {
      return cached;
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// All-Crop & All-Mandi Dynamic Endpoints
// ---------------------------------------------------------------------------

export async function getCrops(mandi?: string, radiusKm: number = 150): Promise<CropInfo[]> {
  if (mandi) {
    const query = `?mandi=${encodeURIComponent(mandi)}&radius_km=${radiusKm}`;
    return fetchWithCache<CropInfo[]>(`${API_BASE}/api/crops${query}`, `reported_crops_${mandi}_${radiusKm}`);
  }
  return fetchWithCache<CropInfo[]>(`${API_BASE}/api/crops`, "reported_crops_all");
}

export async function getDistricts(): Promise<DistrictInfo[]> {
  return fetchWithCache<DistrictInfo[]>(`${API_BASE}/api/districts`, "all_districts");
}

export async function getMandisFiltered(params?: {
  district?: string;
  crop?: string;
  lat?: number;
  lon?: number;
}): Promise<MandiDetailItem[]> {
  const searchParams = new URLSearchParams();
  if (params?.district) searchParams.set("district", params.district);
  if (params?.crop) searchParams.set("crop", params.crop);
  if (params?.lat !== undefined) searchParams.set("lat", params.lat.toString());
  if (params?.lon !== undefined) searchParams.set("lon", params.lon.toString());
  const qs = searchParams.toString();
  const cacheKey = params?.crop
    ? `reported_mandis_by_crop_${qs}`
    : `mandis_filtered_${qs}`;
  return fetchWithCache<MandiDetailItem[]>(
    `${API_BASE}/api/mandis${qs ? `?${qs}` : ""}`,
    cacheKey
  );
}

export async function getTodayPrice(crop: string, mandi: string): Promise<TodayPriceResponse> {
  return fetchWithCache<TodayPriceResponse>(
    `${API_BASE}/api/today-price?crop=${encodeURIComponent(crop)}&mandi=${encodeURIComponent(mandi)}`,
    `today_price_${crop}_${mandi}`
  );
}

export async function getPricesCompare(params: {
  crop: string;
  district?: string;
  radiusKm?: number;
  lat?: number;
  lon?: number;
}): Promise<PriceComparisonItem[]> {
  const searchParams = new URLSearchParams();
  searchParams.set("crop", params.crop);
  if (params.district) searchParams.set("district", params.district);
  if (params.radiusKm) searchParams.set("radius_km", params.radiusKm.toString());
  if (params.lat !== undefined) searchParams.set("lat", params.lat.toString());
  if (params.lon !== undefined) searchParams.set("lon", params.lon.toString());
  const qs = searchParams.toString();
  return fetchWithCache<PriceComparisonItem[]>(
    `${API_BASE}/api/prices/compare?${qs}`,
    `compare_${qs}`
  );
}

export async function postWhereToSellSpatial(params: {
  crop: string;
  farmerLocation?: string;
  lat?: number;
  lon?: number;
  quantityQuintals?: number;
  radiusKm?: number;
}): Promise<WhereToSellSpatialResponse> {
  const coordKey =
    params.lat != null && params.lon != null
      ? `${params.lat.toFixed(3)}_${params.lon.toFixed(3)}`
      : "mandi";
  return fetchWithCache<WhereToSellSpatialResponse>(
    `${API_BASE}/api/where-to-sell`,
    `spatial_where_${params.crop}_${params.farmerLocation}_${coordKey}_${params.quantityQuintals || 30}_${params.radiusKm}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        crop: params.crop,
        farmer_location: params.farmerLocation,
        lat: params.lat,
        lon: params.lon,
        quantity_quintals: params.quantityQuintals || 30.0,
        radius_km: params.radiusKm || 100.0
      })
    }
  );
}

export async function getCoverageSummary(): Promise<CoverageSummaryResponse> {
  return fetchWithCache<CoverageSummaryResponse>(`${API_BASE}/api/coverage`, "coverage_summary");
}

// ---------------------------------------------------------------------------
// Farmer Authentication
// ---------------------------------------------------------------------------

export async function registerFarmer(params: {
  name: string;
  phone: string;
  pin: string;
  default_mandi?: string;
  default_crop?: string;
}): Promise<AuthResponse> {
  const res = await fetch(`${API_BASE}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.detail || "Registration failed");
  }
  return data;
}

export async function loginFarmer(params: {
  phone: string;
  pin: string;
}): Promise<AuthResponse> {
  const res = await fetch(`${API_BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.detail || "Login failed");
  }
  return data;
}

export async function getCurrentFarmer(token: string): Promise<FarmerProfile> {
  const res = await fetch(`${API_BASE}/api/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error("Session expired");
  }
  return res.json();
}

export async function logoutFarmer(token: string): Promise<void> {
  await fetch(`${API_BASE}/api/auth/logout`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  }).catch(() => {});
}

