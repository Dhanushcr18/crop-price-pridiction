export interface IndiaPostOffice {
  name: string;
  pincode: string;
  branchType: string;
  district: string;
  division: string;
  state: string;
}

const DISTRICT_ALIASES: Record<string, string[]> = {
  chikkamagaluru: ["chikkamagaluru", "chickmagalur", "chikmagalur"],
  mysuru: ["mysuru", "mysore"],
  bengaluru: ["bengaluru", "bangalore"],
  "bengaluru urban": ["bengaluru", "bangalore", "bengaluru urban", "bangalore urban"],
  "bengaluru rural": ["bengaluru rural", "bangalore rural", "bengaluru", "bangalore"],
  ballari: ["ballari", "bellary"],
  belagavi: ["belagavi", "belgaum"],
  vijayapura: ["vijayapura", "bijapur"],
  kalaburagi: ["kalaburagi", "gulbarga"],
  shivamogga: ["shivamogga", "shimoga"],
  tumakuru: ["tumakuru", "tumkur"],
  bagalakote: ["bagalakote", "bagalkot"],
  chikkaballapura: ["chikkaballapura", "chikkaballapur", "chikballapur"],
  chamarajanagar: ["chamarajanagar", "chamrajnagar"],
  davanagere: ["davanagere", "davangere"],
  "dakshina kannada": ["dakshina kannada", "mangalore", "south kanara"],
  "uttara kannada": ["uttara kannada", "karwar", "north kanara"],
};

const memCache = new Map<string, IndiaPostOffice[]>();

function matchesDistrict(apiDistrict: string, selectedDistrict?: string): boolean {
  if (!selectedDistrict) return true;
  const apiLow = (apiDistrict || "").trim().toLowerCase();
  const selLow = selectedDistrict.trim().toLowerCase();
  if (!apiLow || !selLow) return true;
  if (apiLow === selLow || apiLow.includes(selLow) || selLow.includes(apiLow)) return true;
  const aliases = DISTRICT_ALIASES[selLow];
  if (aliases && aliases.some((a) => apiLow === a || apiLow.includes(a))) return true;
  return false;
}

function readCache(key: string): IndiaPostOffice[] | null {
  if (memCache.has(key)) return memCache.get(key) || null;
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(`fsa_ip_${key}`);
    if (raw) {
      const parsed = JSON.parse(raw) as IndiaPostOffice[];
      memCache.set(key, parsed);
      return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeCache(key: string, value: IndiaPostOffice[]): void {
  memCache.set(key, value);
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(`fsa_ip_${key}`, JSON.stringify(value));
  } catch {
    // ignore quota errors
  }
}

function mapRawPostOffices(rawList: any[]): IndiaPostOffice[] {
  const seen = new Set<string>();
  const result: IndiaPostOffice[] = [];
  for (const p of rawList || []) {
    const name = String(p?.Name || "").trim();
    const pincode = String(p?.Pincode || "").trim();
    if (!name || !pincode) continue;
    const key = `${name.toLowerCase()}|${pincode}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      name,
      pincode,
      branchType: String(p?.BranchType || ""),
      district: String(p?.District || ""),
      division: String(p?.Division || ""),
      state: String(p?.State || ""),
    });
  }
  return result.sort((a, b) => a.name.localeCompare(b.name));
}

export async function fetchVillagesByPincode(pincode: string): Promise<IndiaPostOffice[]> {
  const clean = (pincode || "").replace(/\D/g, "").slice(0, 6);
  if (clean.length !== 6) return [];

  const cacheKey = `pin_${clean}`;
  const cached = readCache(cacheKey);
  if (cached) return cached;

  const res = await fetch(`https://api.postalpincode.in/pincode/${clean}`);
  if (!res.ok) return [];
  const json = await res.json();
  const entry = Array.isArray(json) ? json[0] : null;
  if (!entry || entry.Status !== "Success" || !Array.isArray(entry.PostOffice)) {
    return [];
  }

  const mapped = mapRawPostOffices(entry.PostOffice);
  writeCache(cacheKey, mapped);
  return mapped;
}

export async function fetchPostOfficesByName(
  query: string,
  district?: string
): Promise<IndiaPostOffice[]> {
  const clean = (query || "").trim();
  if (clean.length < 2) return [];

  // If user typed a 6-digit PIN code, look up directly by PIN
  if (/^\d{6}$/.test(clean)) {
    return fetchVillagesByPincode(clean);
  }

  const cacheKey = `po_${clean.toLowerCase()}_${(district || "").toLowerCase()}`;
  const cached = readCache(cacheKey);
  if (cached) return cached;

  const res = await fetch(
    `https://api.postalpincode.in/postoffice/${encodeURIComponent(clean)}`
  );
  if (!res.ok) return [];
  const json = await res.json();
  const entry = Array.isArray(json) ? json[0] : null;
  if (!entry || entry.Status !== "Success" || !Array.isArray(entry.PostOffice)) {
    return [];
  }

  // Strictly keep Karnataka post offices; prefer matching district first
  const karnatakaOnly = entry.PostOffice.filter(
    (p: any) => String(p?.State || "").toLowerCase() === "karnataka"
  );
  const districtMatched = karnatakaOnly.filter((p: any) =>
    matchesDistrict(String(p?.District || ""), district)
  );
  const chosen = districtMatched.length > 0 ? districtMatched : karnatakaOnly;

  const mapped = mapRawPostOffices(chosen);
  writeCache(cacheKey, mapped);
  return mapped;
}

export interface PincodeFullVillages {
  pincode: string;
  postOfficeHubs: IndiaPostOffice[];
  surroundingVillages: string[];
}

const fullPinCache = new Map<string, PincodeFullVillages>();
const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

export async function fetchPincodeFullVillages(
  pincode: string
): Promise<PincodeFullVillages> {
  const clean = (pincode || "").replace(/\D/g, "").slice(0, 6);
  if (clean.length !== 6) {
    return { pincode: clean, postOfficeHubs: [], surroundingVillages: [] };
  }

  if (fullPinCache.has(clean)) {
    return fullPinCache.get(clean)!;
  }

  if (typeof window !== "undefined") {
    try {
      const raw = localStorage.getItem(`fsa_ip_full_${clean}`);
      if (raw) {
        const parsed = JSON.parse(raw) as PincodeFullVillages;
        if (parsed.surroundingVillages.length > 0) {
          fullPinCache.set(clean, parsed);
          return parsed;
        }
      }
    } catch {
      // ignore storage errors
    }
  }

  // Primary: backend endpoint that combines India Post hubs + OpenStreetMap surrounding villages
  try {
    const res = await fetch(
      `${API_BASE}/api/locations/pincode-villages?pincode=${clean}`
    );
    if (res.ok) {
      const data = await res.json();
      const hubs: IndiaPostOffice[] = (data.post_office_hubs || []).map((h: any) => ({
        name: String(h.name || "").trim(),
        pincode: clean,
        branchType: String(h.branch_type || ""),
        district: String(h.district || ""),
        division: "",
        state: "Karnataka",
      }));
      const surrounding: string[] = Array.isArray(data.surrounding_villages)
        ? data.surrounding_villages.map((v: any) => String(v || "").trim()).filter(Boolean)
        : [];
      if (hubs.length > 0 || surrounding.length > 0) {
        const out: PincodeFullVillages = {
          pincode: clean,
          postOfficeHubs: hubs,
          surroundingVillages: surrounding,
        };
        fullPinCache.set(clean, out);
        if (typeof window !== "undefined") {
          try {
            localStorage.setItem(`fsa_ip_full_${clean}`, JSON.stringify(out));
          } catch {
            // ignore
          }
        }
        return out;
      }
    }
  } catch {
    // Fall through to India Post direct fallback
  }

  // Fallback: India Post hubs only
  const hubs = await fetchVillagesByPincode(clean).catch(() => []);
  return { pincode: clean, postOfficeHubs: hubs, surroundingVillages: [] };
}
