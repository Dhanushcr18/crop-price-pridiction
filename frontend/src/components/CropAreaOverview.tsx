"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  BarChart3,
  PieChart as PieChartIcon,
  MapPin,
  Sprout,
  Filter,
  RotateCcw,
  Volume2,
  TrendingUp,
  Layers,
  Users,
  AlertTriangle,
  PlusCircle,
  Sparkles,
  CheckCircle2,
  Calendar,
} from "lucide-react";
import { Language, CropAreaOverviewResponse } from "../types/api";
import { getAreaOverview, readCachedAreaOverview } from "../lib/api";
import {
  fetchPostOfficesByName,
  fetchVillagesByPincode,
  fetchPincodeFullVillages,
  IndiaPostOffice,
} from "../lib/indiaPost";
import { getCropIconComponent } from "./ui/Icons";
import masterCropsData from "../data/masterCrops.json";
import karnatakaLocationsData from "../data/karnatakaLocations.json";

export interface CropAreaOverviewProps {
  language: Language;
  onGoToCropArea?: () => void;
}

interface MasterCrop {
  crop_id: string;
  name_en: string;
  name_kn: string;
  name_hi: string;
  category: string;
  unit: string;
}

interface TalukEntry {
  name_en: string;
  name_kn: string;
  name_hi: string;
  villages: string[];
}

interface DistrictLocation {
  district_code: string;
  name_en: string;
  name_kn: string;
  name_hi: string;
  taluks: TalukEntry[];
}

const ALL_CROPS: MasterCrop[] = masterCropsData as MasterCrop[];
const ALL_LOCATIONS: DistrictLocation[] = karnatakaLocationsData as DistrictLocation[];

const CHART_COLORS = [
  "#15803d", // emerald-700
  "#0284c7", // sky-600
  "#d97706", // amber-600
  "#7c3aed", // violet-600
  "#dc2626", // red-600
  "#0d9488", // teal-600
  "#ea580c", // orange-600
  "#4f46e5", // indigo-600
  "#65a30d", // lime-600
  "#db2777", // pink-600
];

const SEASON_OPTIONS = [
  { value: "All", en: "All Seasons", kn: "ಎಲ್ಲಾ ಹಂಗಾಮುಗಳು", hi: "सभी मौसम" },
  { value: "Kharif", en: "Kharif (Monsoon)", kn: "ಮುಂಗಾರು (Kharif)", hi: "खरीफ (Kharif)" },
  { value: "Rabi", en: "Rabi (Winter)", kn: "ಹಿಂಗಾರು (Rabi)", hi: "रबी (Rabi)" },
  { value: "Late Kharif", en: "Late Kharif", kn: "ತಡ ಮುಂಗಾರು", hi: "लेट खरीफ" },
  { value: "Summer", en: "Summer", kn: "ಬೇಸಿಗೆ", hi: "गर्मी" },
];

const YEAR_OPTIONS = [
  { value: "All", label: "All Years" },
  { value: "2024-25", label: "2024-25" },
  { value: "2023-24", label: "2023-24" },
  { value: "2022-23", label: "2022-23" },
];

export const CropAreaOverview: React.FC<CropAreaOverviewProps> = ({
  language,
  onGoToCropArea,
}) => {
  const [district, setDistrict] = useState<string>("All");
  const [taluk, setTaluk] = useState<string>("All");
  const [postOptions, setPostOptions] = useState<IndiaPostOffice[]>([]);
  const [selectedPostPin, setSelectedPostPin] = useState<string>("All");
  const [postVillages, setPostVillages] = useState<IndiaPostOffice[]>([]);
  const [village, setVillage] = useState<string>("All");
  const [season, setSeason] = useState<string>("All");
  const [year, setYear] = useState<string>("All");

  const [data, setData] = useState<CropAreaOverviewResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshTick, setRefreshTick] = useState<number>(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [hoveredCrop, setHoveredCrop] = useState<string | null>(null);
  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);

  // Fetch overview whenever filters change or user clicks Refresh — show cached data immediately (0ms)
  useEffect(() => {
    let cancelled = false;
    const cached = readCachedAreaOverview({ district, taluk, village, season, year });
    if (cached) {
      setData(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }
    setErrorMsg(null);

    const isTransientError = (err: any): boolean => {
      const msg = String(err?.message || "").toLowerCase();
      return (
        err instanceof TypeError ||
        err?.name === "AbortError" ||
        err?.name === "TimeoutError" ||
        msg.includes("failed to fetch") ||
        msg.includes("aborted") ||
        msg.includes("timed out") ||
        msg.includes("timeout")
      );
    };

    const fetchWithRetry = async () => {
      let lastErr: any;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const res = await getAreaOverview({ district, taluk, village, season, year });
          if (!cancelled) {
            setData(res);
            setLoading(false);
            setErrorMsg(null);
          }
          return;
        } catch (err: any) {
          lastErr = err;
          if (isTransientError(err) && attempt < 2 && !cancelled) {
            await new Promise((r) => setTimeout(r, 2000));
            continue;
          }
          break;
        }
      }
      if (!cancelled) {
        if (!cached) {
          const msg = String(lastErr?.message || "");
          const isNetwork = isTransientError(lastErr);
          setErrorMsg(
            isNetwork
              ? language === "kn"
                ? "ಸರ್ವರ್ ಸಂಪರ್ಕಿಸಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಕೆಲವು ಕ್ಷಣಗಳ ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ."
                : language === "hi"
                ? "सर्वर से कनेक्ट नहीं हो सका। कृपया कुछ सेकंड बाद पुनः प्रयास करें।"
                : "Could not reach the server. It may be waking up — please retry in a few seconds."
              : msg || "Failed to load crop area overview"
          );
        }
        setLoading(false);
      }
    };

    fetchWithRetry();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [district, taluk, village, season, year, refreshTick]);

  // District lookup map for report counts
  const districtReportMap = useMemo(() => {
    const map = new Map<string, { report_count: number; total_acres: number; unique_crops: number }>();
    (data?.available_districts || []).forEach((d) => {
      map.set(d.district.toLowerCase(), d);
    });
    return map;
  }, [data]);

  const currentDistrictObj = useMemo(
    () => ALL_LOCATIONS.find((d) => d.name_en.toLowerCase() === district.toLowerCase()) || null,
    [district]
  );

  const availableTaluks = useMemo(() => currentDistrictObj?.taluks || [], [currentDistrictObj]);

  // Auto-load Post Offices when district & taluk are selected
  useEffect(() => {
    if (district === "All" || taluk === "All") {
      setPostOptions([]);
      setSelectedPostPin("All");
      setPostVillages([]);
      return;
    }
    let cancelled = false;
    const tkObj = availableTaluks.find((tk) => tk.name_en.toLowerCase() === taluk.toLowerCase());
    const seedNames = [taluk, ...(tkObj?.villages || [])];
    Promise.all(seedNames.map((n) => fetchPostOfficesByName(n, district).catch(() => []))).then(
      async (batches) => {
        if (cancelled) return;
        const uniquePins = new Set<string>();
        const keyMap = new Map<string, IndiaPostOffice>();
        for (const list of batches) {
          for (const po of list) {
            uniquePins.add(po.pincode);
            keyMap.set(`${po.name.toLowerCase()}|${po.pincode}`, po);
          }
        }
        const expandedBatches = await Promise.all(
          Array.from(uniquePins).map((pin) => fetchVillagesByPincode(pin).catch(() => []))
        );
        if (cancelled) return;
        for (const list of expandedBatches) {
          for (const po of list) {
            keyMap.set(`${po.name.toLowerCase()}|${po.pincode}`, po);
          }
        }
        const deduped = Array.from(keyMap.values()).sort(
          (a, b) => a.name.localeCompare(b.name) || a.pincode.localeCompare(b.pincode)
        );
        setPostOptions(deduped);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [district, taluk, availableTaluks]);

  // Load all post-office hubs AND surrounding villages under selected Post Office PIN
  useEffect(() => {
    if (selectedPostPin === "All") {
      setPostVillages([]);
      return;
    }
    let cancelled = false;
    fetchPincodeFullVillages(selectedPostPin)
      .then((full) => {
        if (!cancelled) {
          const merged: IndiaPostOffice[] = [
            ...full.postOfficeHubs,
            ...full.surroundingVillages.map((name) => ({
              name,
              pincode: selectedPostPin,
              branchType: "Surrounding Village",
              district: "",
              division: "",
              state: "Karnataka",
            })),
          ];
          setPostVillages(merged);
        }
      })
      .catch(() => {
        if (!cancelled) setPostVillages([]);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedPostPin]);

  // Combine villages from karnatakaLocations.json AND any reported village returned by backend
  const availableVillages = useMemo(() => {
    const set = new Set<string>();
    const list: { name: string; reportCount: number; totalAcres: number }[] = [];

    const reportedMap = new Map<string, { reportCount: number; totalAcres: number }>();
    (data?.village_breakdown || []).forEach((v) => {
      if (!v.is_unspecified && v.village && v.village !== "Unspecified") {
        reportedMap.set(v.village.toLowerCase(), {
          reportCount: v.report_count,
          totalAcres: v.total_acres,
        });
      }
    });

    // Add reported villages first so users immediately see where data exists
    (data?.village_breakdown || []).forEach((v) => {
      if (!v.is_unspecified && v.village && v.village !== "Unspecified") {
        const key = v.village.toLowerCase();
        if (!set.has(key)) {
          set.add(key);
          list.push({
            name: v.village,
            reportCount: v.report_count,
            totalAcres: v.total_acres,
          });
        }
      }
    });

    // Add all villages from the selected Post Office PIN (India Post)
    postVillages.forEach((pv) => {
      const key = pv.name.toLowerCase();
      if (!set.has(key)) {
        set.add(key);
        const rep = reportedMap.get(key);
        list.push({
          name: pv.name,
          reportCount: rep?.reportCount || 0,
          totalAcres: rep?.totalAcres || 0,
        });
      }
    });

    // Add static master villages for the selected taluk (or all taluks in the district)
    const taluksToScan =
      taluk !== "All"
        ? availableTaluks.filter((tk) => tk.name_en.toLowerCase() === taluk.toLowerCase())
        : availableTaluks;

    if (selectedPostPin === "All") {
      taluksToScan.forEach((tk) => {
        tk.villages.forEach((vName) => {
          const key = vName.toLowerCase();
          if (!set.has(key)) {
            set.add(key);
            const rep = reportedMap.get(key);
            list.push({
              name: vName,
              reportCount: rep?.reportCount || 0,
              totalAcres: rep?.totalAcres || 0,
            });
          }
        });
      });
    }

    return list;
  }, [availableTaluks, taluk, data, postVillages, selectedPostPin]);

  const getCropMeta = (cropName: string): MasterCrop | undefined => {
    return ALL_CROPS.find((c) => c.name_en.toLowerCase() === cropName.toLowerCase());
  };

  const getCropLabel = (cropName: string): string => {
    const meta = getCropMeta(cropName);
    if (!meta) return cropName;
    if (language === "kn") return meta.name_kn || meta.name_en;
    if (language === "hi") return meta.name_hi || meta.name_en;
    return meta.name_en;
  };

  const getDistrictLabel = (d: DistrictLocation): string => {
    if (language === "kn") return `${d.name_kn} (${d.name_en})`;
    if (language === "hi") return `${d.name_hi} (${d.name_en})`;
    return d.name_en;
  };

  const handleDistrictChange = (newDist: string) => {
    setDistrict(newDist);
    setTaluk("All");
    setSelectedPostPin("All");
    setPostVillages([]);
    setVillage("All");
  };

  const handleTalukChange = (newTaluk: string) => {
    setTaluk(newTaluk);
    setSelectedPostPin("All");
    setPostVillages([]);
    setVillage("All");
  };

  const handleResetFilters = () => {
    setDistrict("All");
    setTaluk("All");
    setSelectedPostPin("All");
    setPostVillages([]);
    setVillage("All");
    setSeason("All");
    setYear("All");
  };

  const activeFilterCount = [district, taluk, village, season, year].filter((v) => v !== "All").length;

  const locationDisplay = useMemo(() => {
    const parts: string[] = [];
    if (village !== "All") parts.push(village);
    if (taluk !== "All") parts.push(taluk);
    if (district !== "All") parts.push(district);
    if (parts.length === 0) {
      return language === "kn"
        ? "ಎಲ್ಲಾ ಕರ್ನಾಟಕ ಜಿಲ್ಲೆಗಳು"
        : language === "hi"
        ? "सभी कर्नाटक जिले"
        : "All Karnataka Districts";
    }
    return parts.join(" • ");
  }, [district, taluk, village, language]);

  const handleReadAloud = () => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    if (isSpeaking) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
      return;
    }
    window.speechSynthesis.cancel();
    const totalAcres = data?.total_acres ?? 0;
    const uniqueCrops = data?.unique_crops ?? 0;
    const topCrop = data?.top_crop ? getCropLabel(data.top_crop) : "";
    const text =
      language === "kn"
        ? `${locationDisplay} ನಲ್ಲಿ ಒಟ್ಟು ${uniqueCrops} ಬೆಳೆಗಳ ${totalAcres} ಎಕರೆ ವರದಿಯಾಗಿದೆ.${
            topCrop ? ` ಪ್ರಮುಖ ಬೆಳೆ ${topCrop}.` : ""
          }`
        : language === "hi"
        ? `${locationDisplay} में कुल ${uniqueCrops} फसलों का ${totalAcres} एकड़ दर्ज हुआ है।${
            topCrop ? ` प्रमुख फसल ${topCrop} है।` : ""
          }`
        : `In ${locationDisplay}, ${totalAcres} total acres across ${uniqueCrops} crops have been reported.${
            topCrop ? ` The leading crop is ${topCrop}.` : ""
          }`;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = language === "kn" ? "kn-IN" : language === "hi" ? "hi-IN" : "en-IN";
    utterance.rate = 0.92;
    utterance.onend = () => setIsSpeaking(false);
    utterance.onerror = () => setIsSpeaking(false);
    setIsSpeaking(true);
    window.speechSynthesis.speak(utterance);
  };

  // Build SVG Donut chart segments
  const donutSegments = useMemo(() => {
    const crops = data?.crops || [];
    const total = data?.total_acres || 0;
    if (crops.length === 0 || total <= 0) return [];
    const radius = 58;
    const circumference = 2 * Math.PI * radius;
    let offset = 0;

    return crops.slice(0, 8).map((c, idx) => {
      const fraction = c.total_acres / total;
      const strokeLength = fraction * circumference;
      const seg = {
        crop: c.crop,
        label: getCropLabel(c.crop),
        acres: c.total_acres,
        sharePct: c.share_pct,
        color: CHART_COLORS[idx % CHART_COLORS.length],
        dasharray: `${strokeLength} ${circumference - strokeLength}`,
        dashoffset: -offset,
      };
      offset += strokeLength;
      return seg;
    });
  }, [data, language]);

  const maxCropAcres = useMemo(() => {
    if (!data?.crops?.length) return 1;
    return Math.max(...data.crops.map((c) => c.total_acres), 1);
  }, [data]);

  const maxVillageAcres = useMemo(() => {
    if (!data?.village_breakdown?.length) return 1;
    return Math.max(...data.village_breakdown.map((v) => v.total_acres), 1);
  }, [data]);

  const maxDistrictAcres = useMemo(() => {
    if (!data?.available_districts?.length) return 1;
    return Math.max(...data.available_districts.map((d) => d.total_acres), 1);
  }, [data]);

  // Title copy
  const titleText =
    language === "kn"
      ? "ಬೆಳೆ ವಿಸ್ತೀರ್ಣ ಅವಲೋಕನ"
      : language === "hi"
      ? "फसल क्षेत्र अवलोकन"
      : "Crop Area Overview";

  const subtitleText =
    language === "kn"
      ? "ಜಿಲ್ಲೆ ಮತ್ತು ಗ್ರಾಮವನ್ನು ಆರಿಸಿ ಎಲ್ಲಾ ಬೆಳೆಗಳು, ಒಟ್ಟು ಎಕರೆಗಳು ಮತ್ತು ಗ್ರಾಫ್ ವಿಶ್ಲೇಷಣೆಯನ್ನು ನೋಡಿ."
      : language === "hi"
      ? "जिला और गाँव चुनें और सभी फसलों, कुल एकड़ तथा ग्राफ़ विश्लेषण को देखें।"
      : "Select a district and village to explore all crops, total acres, charts, and area analysis.";

  return (
    <div
      data-testid="crop-area-overview"
      className="w-full space-y-6 pb-12 animate-in fade-in duration-fast"
    >
      {/* Header Banner */}
      <div className="bg-white dark:bg-surface-dark rounded-2xl border border-divider dark:border-divider-dark shadow-sm p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-primary/10 dark:bg-primary/20 text-primary dark:text-primary-dark flex items-center justify-center shrink-0">
              <BarChart3 className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl sm:text-2xl font-black text-ink dark:text-ink-dark tracking-tight">
                  {titleText}
                </h1>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[11px] font-bold">
                  <MapPin className="w-3 h-3" />
                  {locationDisplay}
                </span>
              </div>
              <p className="text-xs sm:text-sm text-ink-muted dark:text-ink-muted-dark mt-1">
                {subtitleText}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              onClick={() => setRefreshTick((n) => n + 1)}
              disabled={loading}
              title="Refresh data"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-divider dark:border-divider-dark bg-cream dark:bg-surface-low-dark text-ink dark:text-ink-dark text-xs font-bold hover:border-primary transition-colors disabled:opacity-60"
            >
              <RotateCcw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>
                {language === "kn" ? "ರಿಫ್ರೆಶ್" : language === "hi" ? "रिफ्रेश" : "Refresh"}
              </span>
            </button>
            <button
              type="button"
              onClick={handleReadAloud}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 text-xs font-bold hover:bg-emerald-100 transition-colors"
            >
              <Volume2 className="w-4 h-4" />
              <span>
                {isSpeaking
                  ? language === "kn"
                    ? "ನಿಲ್ಲಿಸಿ"
                    : language === "hi"
                    ? "रोकें"
                    : "Stop"
                  : language === "kn"
                  ? "ಕೇಳಿ"
                  : language === "hi"
                  ? "सुनें"
                  : "Read Aloud"}
              </span>
            </button>
            {onGoToCropArea && (
              <button
                type="button"
                onClick={onGoToCropArea}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-primary text-white text-xs font-bold hover:bg-primary/90 transition-colors shadow-sm"
              >
                <PlusCircle className="w-4 h-4" />
                <span>
                  {language === "kn"
                    ? "ಬೆಳೆ ವರದಿ ಸೇರಿಸಿ"
                    : language === "hi"
                    ? "फसल क्षेत्र जोड़ें"
                    : "Report Area"}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Filters Card */}
      <div className="bg-white dark:bg-surface-dark rounded-2xl border border-divider dark:border-divider-dark shadow-sm p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs sm:text-sm font-extrabold text-ink dark:text-ink-dark uppercase tracking-wider">
            <Filter className="w-4 h-4 text-primary" />
            <span>
              {language === "kn"
                ? "ಜಿಲ್ಲೆ ಮತ್ತು ಗ್ರಾಮ ಆಯ್ಕೆಮಾಡಿ"
                : language === "hi"
                ? "जिला और गाँव चुनें"
                : "Filter by District & Village"}
            </span>
          </div>
          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1 text-xs font-bold text-ink-muted hover:text-primary transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>
                {language === "kn"
                  ? "ಎಲ್ಲಾ ತೆರವುಗೊಳಿಸಿ"
                  : language === "hi"
                  ? "फ़िल्टर हटाएँ"
                  : `Reset (${activeFilterCount})`}
              </span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          {/* District */}
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-ink-muted dark:text-ink-muted-dark uppercase tracking-wide">
              {language === "kn" ? "ಜಿಲ್ಲೆ" : language === "hi" ? "जिला" : "District"}
            </label>
            <select
              data-testid="overview-district-select"
              value={district}
              onChange={(e) => handleDistrictChange(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-divider dark:border-divider-dark bg-cream/60 dark:bg-surface-low-dark text-sm font-semibold text-ink dark:text-ink-dark focus:outline-none focus:ring-2 focus:ring-primary/40"
            >
              <option value="All">
                {language === "kn"
                  ? "ಎಲ್ಲಾ ಜಿಲ್ಲೆಗಳು"
                  : language === "hi"
                  ? "सभी जिले"
                  : "All Districts"}
              </option>
              {ALL_LOCATIONS.map((d) => {
                const info = districtReportMap.get(d.name_en.toLowerCase());
                return (
                  <option key={d.district_code} value={d.name_en}>
                    {getDistrictLabel(d)}
                    {info ? ` — ${info.total_acres.toFixed(0)} ac (${info.report_count})` : ""}
                  </option>
                );
              })}
            </select>
          </div>

          {/* Taluk */}
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-ink-muted dark:text-ink-muted-dark uppercase tracking-wide">
              {language === "kn" ? "ತಾಲ್ಲೂಕು" : language === "hi" ? "तालुका" : "Taluk"}
            </label>
            <select
              data-testid="overview-taluk-select"
              value={taluk}
              onChange={(e) => handleTalukChange(e.target.value)}
              disabled={district === "All"}
              className="w-full h-11 px-3 rounded-xl border border-divider dark:border-divider-dark bg-cream/60 dark:bg-surface-low-dark text-sm font-semibold text-ink dark:text-ink-dark focus:outline-none focus:ring-2 focus:ring-primary/40 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <option value="All">
                {language === "kn"
                  ? "ಎಲ್ಲಾ ತಾಲ್ಲೂಕುಗಳು"
                  : language === "hi"
                  ? "सभी तालुका"
                  : "All Taluks"}
              </option>
              {availableTaluks.map((tk) => (
                <option key={tk.name_en} value={tk.name_en}>
                  {language === "kn"
                    ? `${tk.name_kn} (${tk.name_en})`
                    : language === "hi"
                    ? `${tk.name_hi} (${tk.name_en})`
                    : tk.name_en}
                </option>
              ))}
            </select>
          </div>

          {/* Post Office / PIN */}
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-ink-muted dark:text-ink-muted-dark uppercase tracking-wide">
              {language === "kn" ? "ಪೋಸ್ಟ್ / ಪಿನ್" : language === "hi" ? "पोस्ट / पिन" : "Post Office"}
            </label>
            <select
              data-testid="overview-post-select"
              value={selectedPostPin}
              onChange={(e) => {
                setSelectedPostPin(e.target.value);
                setVillage("All");
              }}
              disabled={taluk === "All" || postOptions.length === 0}
              className="w-full h-11 px-3 rounded-xl border border-divider dark:border-divider-dark bg-cream/60 dark:bg-surface-low-dark text-sm font-semibold text-ink dark:text-ink-dark focus:outline-none focus:ring-2 focus:ring-primary/40 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <option value="All">
                {language === "kn"
                  ? "ಎಲ್ಲಾ ಪೋಸ್ಟ್‌ಗಳು"
                  : language === "hi"
                  ? "सभी पोस्ट"
                  : "All Posts"}
              </option>
              {postOptions.map((po) => (
                <option key={`${po.name}-${po.pincode}`} value={po.pincode}>
                  {po.name} ({po.pincode})
                </option>
              ))}
            </select>
          </div>

          {/* Village */}
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-ink-muted dark:text-ink-muted-dark uppercase tracking-wide">
              {language === "kn" ? "ಗ್ರಾಮ" : language === "hi" ? "गाँव" : "Village"}
            </label>
            <select
              data-testid="overview-village-select"
              value={village}
              onChange={(e) => setVillage(e.target.value)}
              disabled={district === "All"}
              className="w-full h-11 px-3 rounded-xl border border-divider dark:border-divider-dark bg-cream/60 dark:bg-surface-low-dark text-sm font-semibold text-ink dark:text-ink-dark focus:outline-none focus:ring-2 focus:ring-primary/40 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <option value="All">
                {language === "kn"
                  ? "ಎಲ್ಲಾ ಗ್ರಾಮಗಳು"
                  : language === "hi"
                  ? "सभी गाँव"
                  : "All Villages"}
              </option>
              {availableVillages.map((v) => (
                <option key={v.name} value={v.name}>
                  {v.name}
                  {v.reportCount > 0 ? ` — ${v.totalAcres.toFixed(0)} ac (${v.reportCount})` : ""}
                </option>
              ))}
            </select>
          </div>

          {/* Season */}
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-ink-muted dark:text-ink-muted-dark uppercase tracking-wide">
              {language === "kn" ? "ಹಂಗಾಮು" : language === "hi" ? "मौसम" : "Season"}
            </label>
            <select
              data-testid="overview-season-select"
              value={season}
              onChange={(e) => setSeason(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-divider dark:border-divider-dark bg-cream/60 dark:bg-surface-low-dark text-sm font-semibold text-ink dark:text-ink-dark focus:outline-none focus:ring-2 focus:ring-primary/40"
            >
              {SEASON_OPTIONS.map((s) => (
                <option key={s.value} value={s.value}>
                  {language === "kn" ? s.kn : language === "hi" ? s.hi : s.en}
                </option>
              ))}
            </select>
          </div>

          {/* Year */}
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-ink-muted dark:text-ink-muted-dark uppercase tracking-wide">
              {language === "kn" ? "ವರ್ಷ" : language === "hi" ? "वर्ष" : "Year"}
            </label>
            <select
              data-testid="overview-year-select"
              value={year}
              onChange={(e) => setYear(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-divider dark:border-divider-dark bg-cream/60 dark:bg-surface-low-dark text-sm font-semibold text-ink dark:text-ink-dark focus:outline-none focus:ring-2 focus:ring-primary/40"
            >
              {YEAR_OPTIONS.map((y) => (
                <option key={y.value} value={y.value}>
                  {y.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Quick-pick district chips for districts with submitted data */}
        {data && data.available_districts.length > 0 && (
          <div className="flex items-center gap-2 flex-wrap pt-1">
            <span className="text-[11px] font-bold text-ink-muted dark:text-ink-muted-dark">
              {language === "kn"
                ? "ಡೇಟಾ ಇರುವ ಜಿಲ್ಲೆಗಳು:"
                : language === "hi"
                ? "डेटा वाले जिले:"
                : "Districts with data:"}
            </span>
            <button
              type="button"
              onClick={() => handleDistrictChange("All")}
              className={`px-2.5 py-1 rounded-full text-xs font-bold border transition-all ${
                district === "All"
                  ? "bg-primary text-white border-primary"
                  : "bg-cream dark:bg-surface-low-dark text-ink dark:text-ink-dark border-divider hover:border-primary"
              }`}
            >
              All
            </button>
            {data.available_districts.map((d) => {
              const isActive = district.toLowerCase() === d.district.toLowerCase();
              return (
                <button
                  key={d.district}
                  type="button"
                  onClick={() => handleDistrictChange(d.district)}
                  className={`px-2.5 py-1 rounded-full text-xs font-bold border transition-all ${
                    isActive
                      ? "bg-primary text-white border-primary"
                      : "bg-cream dark:bg-surface-low-dark text-ink dark:text-ink-dark border-divider hover:border-primary"
                  }`}
                >
                  {d.district} • {d.total_acres.toFixed(0)} ac
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Loading State */}
      {loading && (
        <div className="bg-white dark:bg-surface-dark rounded-2xl border border-divider dark:border-divider-dark p-10 text-center space-y-3">
          <div className="w-8 h-8 border-4 border-primary/30 border-t-primary rounded-full animate-spin mx-auto" />
          <p className="text-sm font-semibold text-ink-muted dark:text-ink-muted-dark">
            {language === "kn"
              ? "ಬೆಳೆ ವಿಸ್ತೀರ್ಣ ವಿಶ್ಲೇಷಣೆ ಲೋಡ್ ಆಗುತ್ತಿದೆ..."
              : language === "hi"
              ? "फसल क्षेत्र डेटा लोड हो रहा है..."
              : "Loading crop area overview..."}
          </p>
        </div>
      )}

      {/* Error State */}
      {!loading && errorMsg && (
        <div className="bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 rounded-2xl p-5 flex items-center justify-between gap-3 flex-wrap text-red-800 dark:text-red-300">
          <div className="flex items-center gap-3 min-w-0">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <p className="text-sm font-semibold">{errorMsg}</p>
          </div>
          <button
            type="button"
            onClick={() => setRefreshTick((t) => t + 1)}
            className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-extrabold transition-colors shrink-0"
          >
            {language === "kn" ? "ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ" : language === "hi" ? "पुनः प्रयास करें" : "Retry"}
          </button>
        </div>
      )}

      {/* Loaded Content */}
      {!loading && !errorMsg && data && (
        <>
          {/* KPI Summary Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-white dark:bg-surface-dark rounded-2xl border border-divider dark:border-divider-dark p-4 sm:p-5 shadow-sm">
              <div className="flex items-center justify-between text-ink-muted dark:text-ink-muted-dark mb-1.5">
                <span className="text-xs font-bold uppercase tracking-wide">
                  {language === "kn" ? "ಒಟ್ಟು ಎಕರೆ" : language === "hi" ? "कुल एकड़" : "Total Acres"}
                </span>
                <Layers className="w-4 h-4 text-primary" />
              </div>
              <div className="text-2xl sm:text-3xl font-black text-ink dark:text-ink-dark tabular-nums">
                {data.total_acres.toLocaleString("en-IN", { maximumFractionDigits: 1 })}
              </div>
              <p className="text-[11px] font-semibold text-ink-muted dark:text-ink-muted-dark mt-1">
                {data.total_hectares.toLocaleString("en-IN", { maximumFractionDigits: 1 })} ha •{" "}
                {(data.total_acres * 40).toLocaleString("en-IN", { maximumFractionDigits: 0 })} gunta
              </p>
            </div>

            <div className="bg-white dark:bg-surface-dark rounded-2xl border border-divider dark:border-divider-dark p-4 sm:p-5 shadow-sm">
              <div className="flex items-center justify-between text-ink-muted dark:text-ink-muted-dark mb-1.5">
                <span className="text-xs font-bold uppercase tracking-wide">
                  {language === "kn" ? "ಒಟ್ಟು ಬೆಳೆಗಳು" : language === "hi" ? "कुल फसलें" : "Total Crops"}
                </span>
                <Sprout className="w-4 h-4 text-emerald-600" />
              </div>
              <div className="text-2xl sm:text-3xl font-black text-ink dark:text-ink-dark tabular-nums">
                {data.unique_crops}
              </div>
              <p className="text-[11px] font-semibold text-ink-muted dark:text-ink-muted-dark mt-1">
                {language === "kn"
                  ? "ವರದಿಯಾದ ಬೆಳೆಗಳ ಸಂಖ್ಯೆ"
                  : language === "hi"
                  ? "दर्ज फसलों की संख्या"
                  : "Distinct crops reported"}
              </p>
            </div>

            <div className="bg-white dark:bg-surface-dark rounded-2xl border border-divider dark:border-divider-dark p-4 sm:p-5 shadow-sm">
              <div className="flex items-center justify-between text-ink-muted dark:text-ink-muted-dark mb-1.5">
                <span className="text-xs font-bold uppercase tracking-wide">
                  {language === "kn" ? "ರೈತ ವರದಿಗಳು" : language === "hi" ? "किसान रिपोर्ट" : "Farmer Reports"}
                </span>
                <Users className="w-4 h-4 text-sky-600" />
              </div>
              <div className="text-2xl sm:text-3xl font-black text-ink dark:text-ink-dark tabular-nums">
                {data.total_reports}
              </div>
              <p className="text-[11px] font-semibold text-ink-muted dark:text-ink-muted-dark mt-1">
                {language === "kn"
                  ? `ಸರಾಸರಿ ${data.avg_holding_acres} ಎಕರೆ/ವರದಿ`
                  : language === "hi"
                  ? `औसत ${data.avg_holding_acres} एकड़/रिपोर्ट`
                  : `Avg ${data.avg_holding_acres} ac / report`}
              </p>
            </div>

            <div className="bg-white dark:bg-surface-dark rounded-2xl border border-divider dark:border-divider-dark p-4 sm:p-5 shadow-sm">
              <div className="flex items-center justify-between text-ink-muted dark:text-ink-muted-dark mb-1.5">
                <span className="text-xs font-bold uppercase tracking-wide">
                  {language === "kn" ? "ಪ್ರಮುಖ ಬೆಳೆ" : language === "hi" ? "प्रमुख फसल" : "Leading Crop"}
                </span>
                <TrendingUp className="w-4 h-4 text-amber-600" />
              </div>
              <div className="text-lg sm:text-2xl font-black text-ink dark:text-ink-dark truncate">
                {data.top_crop ? getCropLabel(data.top_crop) : "—"}
              </div>
              <p className="text-[11px] font-semibold text-ink-muted dark:text-ink-muted-dark mt-1">
                {data.top_crop
                  ? `${data.top_crop_acres.toLocaleString("en-IN", { maximumFractionDigits: 1 })} ac (${data.top_crop_share_pct}% share)`
                  : language === "kn"
                  ? "ಡೇಟಾ ಇಲ್ಲ"
                  : language === "hi"
                  ? "कोई डेटा नहीं"
                  : "No reports yet"}
              </p>
            </div>
          </div>

          {/* Empty State if no reports for selection */}
          {data.total_reports === 0 ? (
            <div className="bg-white dark:bg-surface-dark rounded-2xl border border-divider dark:border-divider-dark p-8 sm:p-10 text-center space-y-4 shadow-sm">
              <div className="w-16 h-16 rounded-2xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 flex items-center justify-center mx-auto">
                <Sprout className="w-8 h-8" />
              </div>
              <div className="space-y-1 max-w-md mx-auto">
                <h3 className="text-lg font-extrabold text-ink dark:text-ink-dark">
                  {language === "kn"
                    ? `${locationDisplay} ಗೆ ಇನ್ನೂ ಬೆಳೆ ವಿಸ್ತೀರ್ಣ ವರದಿಗಳಿಲ್ಲ`
                    : language === "hi"
                    ? `${locationDisplay} के लिए अभी कोई फसल क्षेत्र रिपोर्ट नहीं है`
                    : `No crop area reports yet for ${locationDisplay}`}
                </h3>
                <p className="text-sm text-ink-muted dark:text-ink-muted-dark">
                  {language === "kn"
                    ? "ಬೇರೆ ಜಿಲ್ಲೆ/ಗ್ರಾಮ ಆಯ್ಕೆಮಾಡಿ ಅಥವಾ ಹೊಸ ವರದಿ ದಾಖಲಿಸಿ."
                    : language === "hi"
                    ? "दूसरा जिला/गाँव चुनें या नई रिपोर्ट दर्ज करें।"
                    : "Try selecting another district or village with data, or submit the first crop area report for this area."}
                </p>
              </div>
              <div className="flex items-center justify-center gap-2 flex-wrap pt-2">
                {data.available_districts.slice(0, 5).map((d) => (
                  <button
                    key={d.district}
                    type="button"
                    onClick={() => handleDistrictChange(d.district)}
                    className="px-3.5 py-2 rounded-xl bg-cream dark:bg-surface-low-dark border border-divider hover:border-primary text-xs font-bold text-ink dark:text-ink-dark transition-colors"
                  >
                    {d.district} ({d.total_acres.toFixed(0)} ac)
                  </button>
                ))}
                {onGoToCropArea && (
                  <button
                    type="button"
                    onClick={onGoToCropArea}
                    className="px-4 py-2 rounded-xl bg-primary text-white text-xs font-bold hover:bg-primary/90 transition-colors"
                  >
                    + Add Crop Area Report
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              {/* Graphs Grid: Bar Chart + Donut Distribution */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5">
                {/* Bar Chart: Total Acres by Crop */}
                <div className="lg:col-span-7 bg-white dark:bg-surface-dark rounded-2xl border border-divider dark:border-divider-dark shadow-sm p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h2 className="text-base font-extrabold text-ink dark:text-ink-dark flex items-center gap-2">
                        <BarChart3 className="w-4 h-4 text-primary" />
                        <span>
                          {language === "kn"
                            ? "ಬೆಳೆವಾರು ಒಟ್ಟು ಎಕರೆಗಳು"
                            : language === "hi"
                            ? "फसल के अनुसार कुल एकड़"
                            : "Total Acres by Crop"}
                        </span>
                      </h2>
                      <p className="text-xs text-ink-muted dark:text-ink-muted-dark">
                        {locationDisplay}
                      </p>
                    </div>
                    <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-cream dark:bg-surface-low-dark text-ink-muted">
                      {data.crops.length} {data.crops.length === 1 ? "crop" : "crops"}
                    </span>
                  </div>

                  <div className="space-y-3 pt-1">
                    {data.crops.map((item, idx) => {
                      const pctWidth = Math.max(4, Math.round((item.total_acres / maxCropAcres) * 100));
                      const color = CHART_COLORS[idx % CHART_COLORS.length];
                      const meta = getCropMeta(item.crop);
                      const CropIcon = getCropIconComponent(item.crop, meta?.category || "other");
                      const isHovered = hoveredCrop === item.crop;

                      return (
                        <div
                          key={item.crop}
                          onMouseEnter={() => setHoveredCrop(item.crop)}
                          onMouseLeave={() => setHoveredCrop(null)}
                          className={`p-2 rounded-xl transition-colors ${
                            isHovered ? "bg-cream/80 dark:bg-surface-low-dark" : ""
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs sm:text-sm mb-1.5">
                            <div className="flex items-center gap-2 font-bold text-ink dark:text-ink-dark min-w-0">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: color }}
                              />
                              <CropIcon size={16} className="shrink-0 text-primary" />
                              <span className="truncate">{getCropLabel(item.crop)}</span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0 tabular-nums">
                              <span className="font-black text-ink dark:text-ink-dark">
                                {item.total_acres.toLocaleString("en-IN", { maximumFractionDigits: 1 })} ac
                              </span>
                              <span className="text-[11px] font-bold text-ink-muted dark:text-ink-muted-dark w-12 text-right">
                                {item.share_pct}%
                              </span>
                            </div>
                          </div>
                          <div className="w-full h-3.5 bg-surface-low dark:bg-surface-low-dark rounded-full overflow-hidden">
                            <div
                              style={{ width: `${pctWidth}%`, backgroundColor: color }}
                              className="h-full rounded-full transition-all duration-500"
                            />
                          </div>
                          <div className="flex items-center justify-between text-[11px] text-ink-muted dark:text-ink-muted-dark mt-1">
                            <span>
                              {item.report_count} {item.report_count === 1 ? "report" : "reports"}
                            </span>
                            <span>
                              avg {item.avg_acres.toFixed(1)} ac • {item.total_hectares.toFixed(1)} ha
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Donut Chart: Crop Share Distribution */}
                <div className="lg:col-span-5 bg-white dark:bg-surface-dark rounded-2xl border border-divider dark:border-divider-dark shadow-sm p-5 flex flex-col justify-between space-y-4">
                  <div>
                    <h2 className="text-base font-extrabold text-ink dark:text-ink-dark flex items-center gap-2">
                      <PieChartIcon className="w-4 h-4 text-primary" />
                      <span>
                        {language === "kn"
                          ? "ಬೆಳೆ ಪಾಲು ಹಂಚಿಕೆ"
                          : language === "hi"
                          ? "फसल हिस्सेदारी वितरण"
                          : "Crop Area Share (%)"}
                      </span>
                    </h2>
                    <p className="text-xs text-ink-muted dark:text-ink-muted-dark">
                      {language === "kn"
                        ? "ಒಟ್ಟು ವಿಸ್ತೀರ್ಣದಲ್ಲಿ ಪ್ರತಿ ಬೆಳೆಯ ಶೇಕಡಾವಾರು"
                        : language === "hi"
                        ? "कुल क्षेत्र में प्रत्येक फसल का प्रतिशत"
                        : "Proportion of total reported acres by crop"}
                    </p>
                  </div>

                  <div className="flex items-center justify-center py-2">
                    <div className="relative w-44 h-44">
                      <svg viewBox="0 0 160 160" className="w-full h-full -rotate-90">
                        <circle
                          cx="80"
                          cy="80"
                          r="58"
                          fill="none"
                          stroke="currentColor"
                          className="text-surface-low dark:text-surface-low-dark"
                          strokeWidth="22"
                        />
                        {donutSegments.map((seg) => (
                          <circle
                            key={seg.crop}
                            cx="80"
                            cy="80"
                            r="58"
                            fill="none"
                            stroke={seg.color}
                            strokeWidth={hoveredCrop === seg.crop ? "26" : "22"}
                            strokeDasharray={seg.dasharray}
                            strokeDashoffset={seg.dashoffset}
                            className="transition-all duration-300 cursor-pointer"
                            onMouseEnter={() => setHoveredCrop(seg.crop)}
                            onMouseLeave={() => setHoveredCrop(null)}
                          />
                        ))}
                      </svg>
                      <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-3 pointer-events-none">
                        <span className="text-[11px] font-bold text-ink-muted dark:text-ink-muted-dark uppercase">
                          {hoveredCrop ? getCropLabel(hoveredCrop) : "Total"}
                        </span>
                        <span className="text-xl font-black text-ink dark:text-ink-dark tabular-nums">
                          {hoveredCrop
                            ? `${(data.crops.find((c) => c.crop === hoveredCrop)?.total_acres || 0).toLocaleString("en-IN", { maximumFractionDigits: 1 })}`
                            : data.total_acres.toLocaleString("en-IN", { maximumFractionDigits: 1 })}
                        </span>
                        <span className="text-[10px] font-bold text-ink-muted dark:text-ink-muted-dark">
                          {language === "kn" ? "ಎಕರೆಗಳು" : language === "hi" ? "एकड़" : "acres"}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Legend */}
                  <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                    {donutSegments.map((seg) => (
                      <div
                        key={seg.crop}
                        onMouseEnter={() => setHoveredCrop(seg.crop)}
                        onMouseLeave={() => setHoveredCrop(null)}
                        className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg hover:bg-cream dark:hover:bg-surface-low-dark cursor-pointer"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: seg.color }}
                          />
                          <span className="font-semibold text-ink dark:text-ink-dark truncate">
                            {seg.label}
                          </span>
                        </div>
                        <span className="font-extrabold text-ink-muted dark:text-ink-muted-dark tabular-nums shrink-0">
                          {seg.sharePct}%
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Analysis Insights + Season Breakdown + Village/District Comparison */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5">
                {/* Automated Analysis Card */}
                <div className="lg:col-span-6 bg-white dark:bg-surface-dark rounded-2xl border border-divider dark:border-divider-dark shadow-sm p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-extrabold text-ink dark:text-ink-dark flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-primary" />
                      <span>
                        {language === "kn"
                          ? "ಡೇಟಾ ವಿಶ್ಲೇಷಣೆ"
                          : language === "hi"
                          ? "डेटा विश्लेषण"
                          : "Crop Area Analysis"}
                      </span>
                    </h2>
                    {data.too_few_reports && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                        <AlertTriangle className="w-3 h-3" />
                        Low sample
                      </span>
                    )}
                  </div>

                  <ul className="space-y-2.5">
                    {data.insights.map((insight, idx) => (
                      <li
                        key={idx}
                        className="flex items-start gap-2.5 p-3 rounded-xl bg-cream/60 dark:bg-surface-low-dark border border-divider/60 text-xs sm:text-sm text-ink dark:text-ink-dark leading-relaxed"
                      >
                        <CheckCircle2 className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                        <span>{insight}</span>
                      </li>
                    ))}
                  </ul>

                  {/* Season Breakdown */}
                  {data.seasons.length > 0 && (
                    <div className="pt-2 border-t border-divider/60 space-y-2.5">
                      <h3 className="text-xs font-extrabold uppercase tracking-wider text-ink-muted dark:text-ink-muted-dark flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5 text-primary" />
                        <span>
                          {language === "kn"
                            ? "ಹಂಗಾಮುವಾರು ವಿವರ"
                            : language === "hi"
                            ? "मौसम के अनुसार विभाजन"
                            : "Season Breakdown"}
                        </span>
                      </h3>
                      <div className="space-y-2">
                        {data.seasons.map((s) => (
                          <div key={s.season} className="space-y-1">
                            <div className="flex items-center justify-between text-xs font-bold">
                              <span className="text-ink dark:text-ink-dark">{s.season}</span>
                              <span className="text-ink-muted dark:text-ink-muted-dark tabular-nums">
                                {s.total_acres.toLocaleString("en-IN", { maximumFractionDigits: 1 })} ac ({s.share_pct}%)
                              </span>
                            </div>
                            <div className="w-full h-2 bg-surface-low dark:bg-surface-low-dark rounded-full overflow-hidden">
                              <div
                                style={{ width: `${Math.max(4, s.share_pct)}%` }}
                                className="h-full bg-emerald-600 rounded-full"
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* District or Village Comparison */}
                <div className="lg:col-span-6 bg-white dark:bg-surface-dark rounded-2xl border border-divider dark:border-divider-dark shadow-sm p-5 space-y-4">
                  <div>
                    <h2 className="text-base font-extrabold text-ink dark:text-ink-dark flex items-center gap-2">
                      <MapPin className="w-4 h-4 text-primary" />
                      <span>
                        {district === "All"
                          ? language === "kn"
                            ? "ಜಿಲ್ಲಾವಾರು ವಿಸ್ತೀರ್ಣ ಹೋಲಿಕೆ"
                            : language === "hi"
                            ? "जिला-वार क्षेत्र तुलना"
                            : "District Area Comparison"
                          : language === "kn"
                          ? `${district} - ಗ್ರಾಮವಾರು ವಿಸ್ತೀರ್ಣ`
                          : language === "hi"
                          ? `${district} - गाँव-वार क्षेत्र`
                          : `${district} — Village Breakdown`}
                      </span>
                    </h2>
                    <p className="text-xs text-ink-muted dark:text-ink-muted-dark">
                      {district === "All"
                        ? "Click any district to inspect its villages and crops"
                        : "Click any village to filter crops for that village"}
                    </p>
                  </div>

                  {district === "All" ? (
                    <div className="space-y-2.5">
                      {data.available_districts.map((d) => {
                        const widthPct = Math.max(5, Math.round((d.total_acres / maxDistrictAcres) * 100));
                        return (
                          <button
                            key={d.district}
                            type="button"
                            onClick={() => handleDistrictChange(d.district)}
                            className="w-full text-left p-2.5 rounded-xl hover:bg-cream dark:hover:bg-surface-low-dark border border-transparent hover:border-divider transition-all space-y-1.5"
                          >
                            <div className="flex items-center justify-between text-xs sm:text-sm">
                              <span className="font-bold text-ink dark:text-ink-dark">
                                {d.district}
                              </span>
                              <span className="font-black text-primary tabular-nums">
                                {d.total_acres.toLocaleString("en-IN", { maximumFractionDigits: 1 })} ac
                              </span>
                            </div>
                            <div className="w-full h-2.5 bg-surface-low dark:bg-surface-low-dark rounded-full overflow-hidden">
                              <div
                                style={{ width: `${widthPct}%` }}
                                className="h-full bg-primary rounded-full"
                              />
                            </div>
                            <div className="flex items-center justify-between text-[11px] text-ink-muted dark:text-ink-muted-dark">
                              <span>{d.unique_crops} {d.unique_crops === 1 ? "crop" : "crops"}</span>
                              <span>{d.report_count} {d.report_count === 1 ? "report" : "reports"}</span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {data.village_breakdown.map((v, idx) => {
                        const widthPct = Math.max(5, Math.round((v.total_acres / maxVillageAcres) * 100));
                        const isSelected = !v.is_unspecified && village.toLowerCase() === v.village.toLowerCase();
                        return (
                          <button
                            key={`${v.taluk}-${v.village}-${idx}`}
                            type="button"
                            onClick={() => {
                              if (!v.is_unspecified) {
                                setVillage(v.village);
                                if (v.taluk) setTaluk(v.taluk);
                              }
                            }}
                            className={`w-full text-left p-2.5 rounded-xl border transition-all space-y-1.5 ${
                              isSelected
                                ? "bg-primary/5 border-primary/50"
                                : "hover:bg-cream dark:hover:bg-surface-low-dark border-transparent hover:border-divider"
                            } ${v.is_unspecified ? "cursor-default" : "cursor-pointer"}`}
                          >
                            <div className="flex items-center justify-between text-xs sm:text-sm">
                              <span className="font-bold text-ink dark:text-ink-dark">
                                {v.is_unspecified ? "Village not specified" : v.village}
                                {v.taluk ? (
                                  <span className="text-ink-muted font-medium ml-1.5 text-[11px]">
                                    ({v.taluk})
                                  </span>
                                ) : null}
                              </span>
                              <span className="font-black text-primary tabular-nums">
                                {v.total_acres.toLocaleString("en-IN", { maximumFractionDigits: 1 })} ac
                              </span>
                            </div>
                            <div className="w-full h-2.5 bg-surface-low dark:bg-surface-low-dark rounded-full overflow-hidden">
                              <div
                                style={{ width: `${widthPct}%` }}
                                className="h-full bg-sky-600 rounded-full"
                              />
                            </div>
                            <div className="flex items-center justify-between text-[11px] text-ink-muted dark:text-ink-muted-dark">
                              <span>{v.unique_crops} {v.unique_crops === 1 ? "crop" : "crops"}</span>
                              <span>{v.report_count} {v.report_count === 1 ? "report" : "reports"}</span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* This Year's Crop Price Prediction */}
                  <div className="pt-4 border-t border-divider/60 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-extrabold text-ink dark:text-ink-dark flex items-center gap-1.5">
                        <TrendingUp className="w-4 h-4 text-primary" />
                        <span>
                          {language === "kn"
                            ? "ಈ ವರ್ಷದ ಬೆಳೆ ಬೆಲೆ ಮುನ್ಸೂಚನೆ"
                            : language === "hi"
                            ? "इस वर्ष का अनुमानित फसल भाव"
                            : "This Year's Price Prediction"}
                        </span>
                      </h3>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                        {data.too_few_reports ? "Indicative" : "Supply Model"}
                      </span>
                    </div>

                    <div className="space-y-2.5">
                      {data.crops.map((item) => {
                        const meta = getCropMeta(item.crop);
                        const CropIcon = getCropIconComponent(item.crop, meta?.category || "other");
                        const hasPred = item.predicted_price != null && item.predicted_price > 0;
                        const impact = item.price_impact_pct ?? 0;
                        const isDown = impact < -1;
                        const isUp = impact > 1;
                        return (
                          <div
                            key={`pred-${item.crop}`}
                            className="p-3.5 rounded-2xl bg-emerald-50/60 dark:bg-emerald-950/25 border border-emerald-200/80 dark:border-emerald-900 space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <CropIcon size={18} className="text-primary shrink-0" />
                                <span className="font-extrabold text-sm text-ink dark:text-ink-dark truncate">
                                  {getCropLabel(item.crop)}
                                </span>
                              </div>
                              {hasPred ? (
                                <span className="text-lg sm:text-xl font-black text-emerald-800 dark:text-emerald-300 tabular-nums shrink-0">
                                  ₹{Math.round(item.predicted_price!).toLocaleString("en-IN")}
                                  <span className="text-[11px] font-bold text-ink-muted ml-0.5">/qtl</span>
                                </span>
                              ) : (
                                <span className="text-xs font-bold text-ink-muted">No price history</span>
                              )}
                            </div>

                            {hasPred && (
                              <>
                                <div className="flex items-center justify-between gap-2 text-xs text-ink-muted dark:text-ink-muted-dark flex-wrap">
                                  <span>
                                    Range:{" "}
                                    <strong className="text-ink dark:text-ink-dark tabular-nums">
                                      ₹{Math.round(item.predicted_min || 0).toLocaleString("en-IN")} – ₹
                                      {Math.round(item.predicted_max || 0).toLocaleString("en-IN")}
                                    </strong>
                                  </span>
                                  {item.baseline_price ? (
                                    <span>
                                      Baseline:{" "}
                                      <strong className="tabular-nums">
                                        ₹{Math.round(item.baseline_price).toLocaleString("en-IN")}
                                      </strong>
                                    </span>
                                  ) : null}
                                </div>
                                <div className="flex items-center justify-between gap-2 pt-0.5 flex-wrap">
                                  <span
                                    className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold ${
                                      isDown
                                        ? "bg-amber-100 text-amber-900 dark:bg-amber-950/50 dark:text-amber-300"
                                        : isUp
                                        ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300"
                                        : "bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300"
                                    }`}
                                  >
                                    {item.supply_signal === "higher_supply"
                                      ? `Higher supply (${impact}% vs baseline)`
                                      : item.supply_signal === "tighter_supply"
                                      ? `Tighter supply (+${impact}% vs baseline)`
                                      : "Normal supply range"}
                                  </span>
                                  {item.history_points ? (
                                    <span className="text-[10px] font-semibold text-ink-muted">
                                      {item.history_points.toLocaleString("en-IN")} mandi records
                                    </span>
                                  ) : null}
                                </div>
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <p className="text-[11px] text-ink-muted dark:text-ink-muted-dark leading-relaxed">
                      {language === "kn"
                        ? "ಹೆಚ್ಚಿನ ಬಿತ್ತನೆ ವಿಸ್ತೀರ್ಣವು ಮಾರುಕಟ್ಟೆ ಪೂರೈಕೆಯನ್ನು ಹೆಚ್ಚಿಸಿ ಬೆಲೆಯನ್ನು ಸ್ವಲ್ಪ ಕಡಿಮೆ ಮಾಡಬಹುದು. ಇದು ಸೂಚಕ ಅಂದಾಜು ಮಾತ್ರ; ಅಂತಿಮ ನಿರ್ಧಾರ ರೈತರದ್ದು."
                        : language === "hi"
                        ? "अधिक बुवाई क्षेत्र से आपूर्ति बढ़ती है जिससे भाव थोड़ा नरम रह सकता है। यह केवल सांकेतिक अनुमान है; अंतिम निर्णय किसान का है।"
                        : "Larger reported acreage suggests higher harvest supply and slightly softer expected prices. Indicative estimate only — final decision is yours."}
                    </p>
                  </div>
                </div>
              </div>

              {/* Detailed Table: All Crops & Total Acres */}
              <div className="bg-white dark:bg-surface-dark rounded-2xl border border-divider dark:border-divider-dark shadow-sm overflow-hidden">
                <div className="p-5 border-b border-divider/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-extrabold text-ink dark:text-ink-dark">
                      {language === "kn"
                        ? "ಎಲ್ಲಾ ಬೆಳೆಗಳು ಮತ್ತು ಒಟ್ಟು ಎಕರೆ ಪಟ್ಟಿ"
                        : language === "hi"
                        ? "सभी फसलें और कुल एकड़ सूची"
                        : "All Crops & Total Acres Breakdown"}
                    </h2>
                    <p className="text-xs text-ink-muted dark:text-ink-muted-dark">
                      {locationDisplay} • {data.total_acres.toLocaleString("en-IN", { maximumFractionDigits: 1 })} total acres
                    </p>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="bg-cream/80 dark:bg-surface-low-dark text-[11px] font-extrabold uppercase tracking-wider text-ink-muted dark:text-ink-muted-dark">
                      <tr>
                        <th className="px-5 py-3">Crop</th>
                        <th className="px-4 py-3 text-right">Total Acres</th>
                        <th className="px-4 py-3 text-right">Hectares</th>
                        <th className="px-4 py-3 text-right">Avg / Report</th>
                        <th className="px-4 py-3 text-right">Reports</th>
                        <th className="px-5 py-3 text-right">Share</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-divider/60">
                      {data.crops.map((item, idx) => {
                        const meta = getCropMeta(item.crop);
                        const CropIcon = getCropIconComponent(item.crop, meta?.category || "other");
                        const color = CHART_COLORS[idx % CHART_COLORS.length];
                        return (
                          <tr
                            key={item.crop}
                            className="hover:bg-cream/50 dark:hover:bg-surface-low-dark/50 transition-colors"
                          >
                            <td className="px-5 py-3.5 font-bold text-ink dark:text-ink-dark">
                              <div className="flex items-center gap-2.5">
                                <span
                                  className="w-2.5 h-2.5 rounded-full shrink-0"
                                  style={{ backgroundColor: color }}
                                />
                                <CropIcon size={18} className="text-primary shrink-0" />
                                <span>{getCropLabel(item.crop)}</span>
                              </div>
                            </td>
                            <td className="px-4 py-3.5 text-right font-black text-ink dark:text-ink-dark tabular-nums">
                              {item.total_acres.toLocaleString("en-IN", { maximumFractionDigits: 1 })} ac
                            </td>
                            <td className="px-4 py-3.5 text-right font-semibold text-ink-muted dark:text-ink-muted-dark tabular-nums">
                              {item.total_hectares.toLocaleString("en-IN", { maximumFractionDigits: 1 })} ha
                            </td>
                            <td className="px-4 py-3.5 text-right font-semibold text-ink-muted dark:text-ink-muted-dark tabular-nums">
                              {item.avg_acres.toFixed(1)} ac
                            </td>
                            <td className="px-4 py-3.5 text-right font-bold text-ink dark:text-ink-dark tabular-nums">
                              {item.report_count}
                            </td>
                            <td className="px-5 py-3.5 text-right">
                              <span
                                className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-extrabold tabular-nums text-white"
                                style={{ backgroundColor: color }}
                              >
                                {item.share_pct}%
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
};
