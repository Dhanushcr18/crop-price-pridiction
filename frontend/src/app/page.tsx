"use client";

import React, { useState, useEffect } from "react";
import { Header } from "../components/Header";
import { BottomNav } from "../components/BottomNav";
import { Button } from "../components/ui/Button";
import { SelectCard } from "../components/ui/SelectCard";
import { QuantityStepper } from "../components/ui/QuantityStepper";
import { ProgressDots } from "../components/ui/ProgressDots";
import { ConfidenceBadge } from "../components/ui/ConfidenceBadge";
import { SourceBadge } from "../components/ui/SourceBadge";
import { MandiCard } from "../components/ui/MandiCard";
import { LocalMandiStrip } from "../components/ui/LocalMandiStrip";
import { ChartCard } from "../components/ui/ChartCard";
import { BottomSheet } from "../components/ui/BottomSheet";
import { Toast } from "../components/ui/Toast";
import { Skeleton } from "../components/ui/Skeleton";
import { ReadAloudButton } from "../components/ui/ReadAloudButton";
import { speakText } from "../lib/tts";
import { ShareButton } from "../components/ui/ShareButton";
import { CropAreaView } from "../components/CropAreaView";
import { CropAreaOverview } from "../components/CropAreaOverview";
import { CropPicker } from "../components/CropPicker";
import { MandiPicker } from "../components/MandiPicker";
import { ReportedPriceCard } from "../components/ReportedPriceCard";
import { KarnatakaMap } from "../components/KarnatakaMap";
import {
  PotatoIcon,
  TomatoIcon,
  MandiIcon,
  FarmerIcon,
  CropIcon,
  getCropIconComponent,
} from "../components/ui/Icons";
import {
  Language,
  HealthResponse,
  ForecastResponse,
  WhereToSellResponse,
  WhenToSellResponse,
  AdviceResponse,
  HistoryRecord,
  TextSize,
  CropInfo,
  DistrictInfo,
  MandiDetailItem,
  TodayPriceResponse,
  WhereToSellSpatialResponse,
  CoverageSummaryResponse,
} from "../types/api";
import { translations } from "../i18n/translations";
import {
  getHealth,
  getForecast,
  getWhereToSell,
  getWhenToSell,
  getAdvice,
  getCrops,
  getDistricts,
  getMandisFiltered,
  getTodayPrice,
  getPricesCompare,
  postWhereToSellSpatial,
  getCoverageSummary,
  readCachedMandisForCrop,
} from "../lib/api";
import { formatCurrency, formatPercent } from "../lib/formatter";
import defaultCrops from "../data/masterCrops.json";
import defaultDistricts from "../data/masterDistricts.json";
import defaultMandis from "../data/masterMandis.json";

// All crops, districts, and mandis returned by the backend are supported by the trained multi-crop LightGBM model.
function isTrainedCrop(_c: CropInfo): boolean {
  return true;
}

function isTrainedMandi(_m: MandiDetailItem): boolean {
  return true;
}

function isTrainedDistrict(_d: DistrictInfo): boolean {
  return true;
}

const DEFAULT_MANDI_LIST: MandiDetailItem[] = (defaultMandis as any[]).map((m) => ({
  mandi_id: m.mandi_id || "",
  name: m.name_en || m.raw_market_name || m.mandi_id || "",
  name_en: m.name_en || m.raw_market_name || m.mandi_id || "",
  name_kn: m.name_kn || m.name_en || "",
  district: m.district_en || "",
  district_en: m.district_en || "",
  district_kn: m.district_kn || m.district_en || "",
  lat: m.lat ?? null,
  lon: m.lon ?? null,
  tier: "Tier A",
  is_quarantined: false,
  all_quarantined: false,
  has_data: true,
})) as MandiDetailItem[];

export default function HomePage() {
  const [language, setLanguage] = useState<Language>("kn");
  const t = translations[language];

  // App & System state
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [hasStarted, setHasStarted] = useState<boolean>(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [textSize, setTextSize] = useState<TextSize>("normal");
  const [darkMode, setDarkMode] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string>("");
  const [toastVisible, setToastVisible] = useState<boolean>(false);

  // Stepper state: 1 to 6 (1: Crop, 2: Loc, 3: Qty, 4: Storage, 5: Debt, 6: Review)
  const [currentStep, setCurrentStep] = useState<number>(1);
  const totalSteps = 6;
  const [activeMode, setActiveMode] = useState<"advisor" | "crop_area" | "crop_area_overview">("advisor");

  // Dynamic master data loaded from trained Karnataka backend.
  const [crops, setCrops] = useState<CropInfo[]>(() => defaultCrops as any[]);
  const [districts, setDistricts] = useState<DistrictInfo[]>(() => defaultDistricts as any[]);
  const [mandis, setMandis] = useState<MandiDetailItem[]>(() => DEFAULT_MANDI_LIST);
  const [masterDataLoaded, setMasterDataLoaded] = useState<boolean>(false);
  const [previewPrice, setPreviewPrice] = useState<TodayPriceResponse | null>(null);
  const [spatialWhereData, setSpatialWhereData] = useState<WhereToSellSpatialResponse | null>(null);
  const [coverageSummary, setCoverageSummary] = useState<CoverageSummaryResponse | null>(null);

  // Form Inputs (dynamic default from filtered master data)
  const [crop, setCrop] = useState<string>(() => {
    const initial = (defaultCrops as any[]).filter(isTrainedCrop)[0];
    return initial ? (initial.name || initial.name_en || initial.crop_id || "") : "";
  });
  const [farmerLocation, setFarmerLocation] = useState<string>("");
  const [farmerCoords, setFarmerCoords] = useState<{ lat: number; lon: number; label: string } | null>(null);
  const [locatingGps, setLocatingGps] = useState<boolean>(false);
  const [quantity, setQuantity] = useState<number>(30);
  const [storageType, setStorageType] = useState<string>("warehouse");
  const [hasTraderDebt, setHasTraderDebt] = useState<boolean>(false);
  const [debtChoice, setDebtChoice] = useState<"no" | "yes" | "private">("no");

  // Results & Loading
  const [loading, setLoading] = useState<boolean>(false);
  const [hasResults, setHasResults] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [adviceData, setAdviceData] = useState<AdviceResponse | null>(null);
  const [forecastData, setForecastData] = useState<ForecastResponse | null>(null);
  const [whereData, setWhereData] = useState<WhereToSellResponse | null>(null);
  const [whenData, setWhenData] = useState<WhenToSellResponse | null>(null);

  // Simulation Toggle: What if borrow against stored produce?
  const [borrowToggle, setBorrowToggle] = useState<boolean>(false);

  // Feedback state
  const [feedbackGiven, setFeedbackGiven] = useState<boolean>(false);

  // Voice Search Listening State
  const [isListeningMic, setIsListeningMic] = useState<boolean>(false);

  // Initialize preferences and master data on mount
  useEffect(() => {
    if (typeof window !== "undefined") {
      const savedLang = localStorage.getItem("fsa_lang") as Language;
      if (savedLang && ["en", "hi", "kn"].includes(savedLang)) {
        setLanguage(savedLang);
      }

      // Always show the Home / Welcome screen first so it never flashes and disappears after hydration.
      // (Users click "Start Sell Advice" to enter the wizard.)

      const savedTextSize = localStorage.getItem("fsa_text_size") as TextSize;
      if (savedTextSize) {
        setTextSize(savedTextSize);
        applyTextSize(savedTextSize);
      }

      const savedDark = localStorage.getItem("fsa_dark_mode") === "true";
      setDarkMode(savedDark);
      if (savedDark) {
        document.documentElement.classList.add("dark");
      }

      try {
        const savedCoords = localStorage.getItem("fsa_farmer_coords");
        if (savedCoords) {
          const parsed = JSON.parse(savedCoords);
          if (typeof parsed?.lat === "number" && typeof parsed?.lon === "number") {
            setFarmerCoords(parsed);
          }
        }
      } catch {
        // ignore invalid saved coords
      }
    }

    getHealth()
      .then((h) => setHealth(h))
      .catch((err) => console.warn("Health check error:", err));

    // Load crops, districts, and coverage summary on mount; mandis are loaded per-crop below.
    Promise.all([getCrops(), getDistricts(), getCoverageSummary()])
      .then(([cropsRes, distsRes, covRes]) => {
        const trainedCrops = cropsRes.filter(isTrainedCrop);
        const trainedDists = distsRes.filter(isTrainedDistrict);

        const defaultCrop = trainedCrops[0] || cropsRes[0];
        const defaultCropName = defaultCrop
          ? defaultCrop.name || defaultCrop.name_en || defaultCrop.crop_id || ""
          : "";

        setCrops(trainedCrops);
        setDistricts(trainedDists);
        setCoverageSummary(covRes);
        // Only apply default crop if the user hasn't already selected a valid crop
        setCrop((prev) => {
          if (
            prev &&
            trainedCrops.some(
              (c) => (c.name || c.name_en || c.crop_id || "").toLowerCase() === prev.toLowerCase()
            )
          ) {
            return prev;
          }
          return defaultCropName;
        });
      })
      .catch((err) => {
        console.warn("Failed to load master data:", err);
      });
  }, []);

  // Load mandis for the currently selected crop — show cached/default list immediately (0ms)
  useEffect(() => {
    if (!crop) return;
    let cancelled = false;

    const cached = readCachedMandisForCrop(crop);
    if (cached && cached.length > 0) {
      const cachedTrained = cached.filter(
        (m) => isTrainedMandi(m) && !m.is_quarantined && !m.all_quarantined
      );
      if (cachedTrained.length > 0) {
        setMandis(cachedTrained);
        setFarmerLocation((prev) => {
          if (
            prev &&
            cachedTrained.some(
              (m) => (m.name || m.name_en || m.mandi_id || "").toLowerCase() === prev.toLowerCase()
            )
          ) {
            return prev;
          }
          const d =
            cachedTrained.find((m) => m.tier === "Tier A") ||
            cachedTrained.find((m) => m.tier === "Tier B") ||
            cachedTrained[0];
          return d.name || d.name_en || d.mandi_id || "";
        });
      }
    } else {
      setMandis((prev) => (prev.length > 0 ? prev : DEFAULT_MANDI_LIST));
    }

    const loadMandisForCrop = async (attempt: number) => {
      try {
        const mandisRes = await getMandisFiltered({ crop });
        if (cancelled) return;
        const trainedMandis = mandisRes.filter(
          (m) => isTrainedMandi(m) && !m.is_quarantined && !m.all_quarantined
        );
        if (trainedMandis.length > 0) {
          setMandis(trainedMandis);
          setFarmerLocation((prev) => {
            if (
              prev &&
              trainedMandis.some(
                (m) => (m.name || m.name_en || m.mandi_id || "").toLowerCase() === prev.toLowerCase()
              )
            ) {
              return prev;
            }
            const defaultMandi =
              trainedMandis.find((m) => m.tier === "Tier A") ||
              trainedMandis.find((m) => m.tier === "Tier B") ||
              trainedMandis[0];
            return defaultMandi.name || defaultMandi.name_en || defaultMandi.mandi_id || "";
          });
        }
        setMasterDataLoaded(true);
      } catch (err) {
        if (cancelled) return;
        if (attempt < 2) {
          setTimeout(() => {
            if (!cancelled) loadMandisForCrop(attempt + 1);
          }, 1500);
        } else {
          console.warn("Failed to load mandis for crop:", crop, err);
        }
      }
    };

    loadMandisForCrop(0);

    return () => {
      cancelled = true;
    };
  }, [crop]);

  // Update preview price whenever crop or location changes
  useEffect(() => {
    if (!crop || !farmerLocation) {
      setPreviewPrice(null);
      return;
    }
    let cancelled = false;
    setPreviewPrice(null);
    getTodayPrice(crop, farmerLocation)
      .then((p) => {
        if (!cancelled) setPreviewPrice(p);
      })
      .catch((err) => {
        if (!cancelled) console.warn("Preview price error:", err);
      });
    return () => {
      cancelled = true;
    };
  }, [crop, farmerLocation]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setToastVisible(true);
    setTimeout(() => setToastVisible(false), 3000);
  };

  const handleLanguageChange = (newLang: Language) => {
    setLanguage(newLang);
    if (typeof window !== "undefined") {
      localStorage.setItem("fsa_lang", newLang);
    }
    // If advice already calculated, refresh plain language advice
    if (hasResults) {
      getAdvice(farmerLocation, quantity, storageType, hasTraderDebt, newLang, crop)
        .then((res) => setAdviceData(res))
        .catch((e) => console.warn(e));
    }
  };

  const applyTextSize = (size: TextSize) => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    if (size === "large") {
      root.style.setProperty("--font-base-size", "20px");
    } else if (size === "xlarge") {
      root.style.setProperty("--font-base-size", "22px");
    } else {
      root.style.setProperty("--font-base-size", "18px");
    }
  };

  const handleTextSizeChange = (size: TextSize) => {
    setTextSize(size);
    applyTextSize(size);
    if (typeof window !== "undefined") {
      localStorage.setItem("fsa_text_size", size);
    }
  };

  const handleDarkModeToggle = () => {
    const nextDark = !darkMode;
    setDarkMode(nextDark);
    if (typeof document !== "undefined") {
      if (nextDark) {
        document.documentElement.classList.add("dark");
      } else {
        document.documentElement.classList.remove("dark");
      }
    }
    if (typeof window !== "undefined") {
      localStorage.setItem("fsa_dark_mode", String(nextDark));
    }
  };

  const handleStartWelcome = (chosenLang?: Language) => {
    if (chosenLang) {
      handleLanguageChange(chosenLang);
    }
    setHasStarted(true);
    if (typeof window !== "undefined") {
      localStorage.setItem("fsa_welcomed", "true");
    }
  };

  const handleNewFarmerSession = () => {
    setQuantity(30);
    if (crops.length > 0) {
      const defaultCrop = crops.find((c) => (c.reporting_markets_count || c.reporting_mandis_count || 0) > 0) || crops[0];
      setCrop(defaultCrop.name || defaultCrop.name_en || defaultCrop.crop_id || "Onion");
    }
    if (mandis.length > 0) {
      const defaultMandi = mandis.find((m) => m.tier === "Tier B" && !m.is_quarantined) || mandis[0];
      setFarmerLocation(defaultMandi.name || defaultMandi.name_en || defaultMandi.mandi_id || "BENGALURU");
    }
    setStorageType("warehouse");
    setHasTraderDebt(false);
    setDebtChoice("no");
    setCurrentStep(1);
    setHasResults(false);
    setAdviceData(null);
    setWhereData(null);
    setWhenData(null);
    setForecastData(null);
    setSpatialWhereData(null);
    setIsSettingsOpen(false);
    showToast(t.startNewFarmerBtn);
  };

  const handleUseFarmerLocation = () => {
    if (typeof window === "undefined" || !("geolocation" in navigator)) {
      showToast(
        language === "kn"
          ? "ಈ ಬ್ರೌಸರ್‌ನಲ್ಲಿ GPS ಸ್ಥಳ ಬೆಂಬಲಿತವಾಗಿಲ್ಲ."
          : language === "hi"
          ? "इस ब्राउज़र में GPS लोकेशन उपलब्ध नहीं है।"
          : "GPS location is not supported in this browser."
      );
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        const coords = {
          lat,
          lon,
          label: `GPS (${lat.toFixed(2)}, ${lon.toFixed(2)})`,
        };
        setFarmerCoords(coords);
        try {
          localStorage.setItem("fsa_farmer_coords", JSON.stringify(coords));
        } catch {
          // ignore storage errors
        }
        setLocatingGps(false);
        showToast(
          language === "kn"
            ? "ನಿಮ್ಮ ಸ್ಥಳದಿಂದ ದೂರ ಮತ್ತು ಸಾಗಣೆ ವೆಚ್ಚವನ್ನು ಮರುಲೆಕ್ಕಿಸಲಾಗಿದೆ!"
            : language === "hi"
            ? "आपकी लोकेशन से दूरी और भाड़ा अपडेट हो गया!"
            : "Updated distance & transport assumptions from your location!"
        );
        void fetchAdvice(undefined, coords);
      },
      () => {
        setLocatingGps(false);
        showToast(
          language === "kn"
            ? "ಸ್ಥಳ ಅನುಮತಿ ನಿರಾಕರಿಸಲಾಗಿದೆ. ದಯವಿಟ್ಟು GPS ಅನುಮತಿಸಿ."
            : language === "hi"
            ? "लोकेशन की अनुमति नहीं मिली। कृपया GPS चालू करें।"
            : "Location permission denied. Please allow location access."
        );
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  };

  const handleClearFarmerLocation = () => {
    setFarmerCoords(null);
    try {
      localStorage.removeItem("fsa_farmer_coords");
    } catch {
      // ignore storage errors
    }
    showToast(
      language === "kn"
        ? "ಆಯ್ದ ಮಂಡಿ ಸ್ಥಳಕ್ಕೆ ಮರುಹೊಂದಿಸಲಾಗಿದೆ."
        : language === "hi"
        ? "चयनित मंडी लोकेशन पर रीसेट किया गया।"
        : "Reset distance calculation to selected mandi."
    );
    void fetchAdvice(undefined, null);
  };

  const fetchAdvice = async (
    overrideLocation?: string,
    overrideCoords?: { lat: number; lon: number; label: string } | null
  ) => {
    const activeLocation = overrideLocation || farmerLocation;
    const activeCoords = overrideCoords !== undefined ? overrideCoords : farmerCoords;
    if (overrideLocation) {
      setFarmerLocation(overrideLocation);
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const debtParam = debtChoice === "yes";

      const [todayPriceResInitial, spatialResInitial, adviceResInitial, forecastResInitial, whenResInitial] = await Promise.all([
        getTodayPrice(crop, activeLocation).catch(() => null),
        postWhereToSellSpatial({
          crop: crop,
          farmerLocation: activeLocation,
          lat: activeCoords?.lat,
          lon: activeCoords?.lon,
          quantityQuintals: quantity,
          radiusKm: 150
        }).catch(() => null),
        getAdvice(activeLocation, quantity, storageType, debtParam, language, crop).catch(() => null),
        getForecast(activeLocation, crop).catch(() => null),
        getWhenToSell(activeLocation, quantity, storageType, debtParam, crop).catch(() => null),
      ]);

      // Retry any failed calls once (handles Render cold-start / transient timeouts)
      const [todayPriceRes, spatialRes, adviceRes, forecastRes, whenRes] = await Promise.all([
        todayPriceResInitial
          ? Promise.resolve(todayPriceResInitial)
          : getTodayPrice(crop, activeLocation).catch(() => null),
        spatialResInitial
          ? Promise.resolve(spatialResInitial)
          : postWhereToSellSpatial({
              crop: crop,
              farmerLocation: activeLocation,
              lat: activeCoords?.lat,
              lon: activeCoords?.lon,
              quantityQuintals: quantity,
              radiusKm: 150
            }).catch(() => null),
        adviceResInitial
          ? Promise.resolve(adviceResInitial)
          : getAdvice(activeLocation, quantity, storageType, debtParam, language, crop).catch(() => null),
        forecastResInitial
          ? Promise.resolve(forecastResInitial)
          : getForecast(activeLocation, crop).catch(() => null),
        whenResInitial
          ? Promise.resolve(whenResInitial)
          : getWhenToSell(activeLocation, quantity, storageType, debtParam, crop).catch(() => null),
      ]);

      if (todayPriceRes) {
        setPreviewPrice(todayPriceRes);
      } else {
        setPreviewPrice(null);
      }
      if (spatialRes) {
        setSpatialWhereData(spatialRes);
      }

      // Map spatial results into WhereToSellResponse
      let resolvedWhere: WhereToSellResponse | null = null;
      if (spatialRes?.results && spatialRes.results.length > 0) {
        const localRow = spatialRes.results.find((r) => r.is_local);
        const fallbackSpot = todayPriceRes?.headline_price?.modal_price || forecastRes?.spot_price_today || 0;
        const fallbackMin = todayPriceRes?.headline_price?.min_price || fallbackSpot;
        resolvedWhere = {
          farmer_location: farmerLocation,
          quantity_quintals: quantity,
          horizon_days: 7,
          ranked_mandis: spatialRes.results.map((r, idx) => ({
            rank: idx + 1,
            mandi: r.mandi,
            distance_km: r.distance_km,
            is_local: r.is_local,
            gross_price_p50: r.reported_modal_price,
            gross_price_p10: r.reported_min_price,
            gross_price_p90: r.reported_max_price,
            net_price_p50: r.net_price_modal,
            net_price_p10_downside: r.net_price_min,
            net_price_p90_upside: r.net_price_max || r.net_price_modal,
            gain_over_local_per_qtl: r.gain_over_local_per_qtl,
            total_gain_rs: r.total_gain_rs,
            transport_cost_per_qtl: r.transport_cost_per_qtl,
            fees_and_commission_per_qtl: r.fees_and_commission_per_qtl,
            shrinkage_loss_per_qtl: r.transit_shrinkage_per_qtl,
          })),
          local_mandi_net_p10: localRow?.net_price_min || (fallbackMin ? Math.round(fallbackMin * 0.965 - 12) : 0),
          local_mandi_net_p50: localRow?.net_price_modal || (fallbackSpot ? Math.round(fallbackSpot * 0.965 - 12) : 0),
          provenance: "real",
          is_synthetic: false,
          disclaimer: "This is advice, the decision is yours.",
        };
      } else if (todayPriceRes?.headline_price?.modal_price) {
        const spot = todayPriceRes.headline_price.modal_price;
        const minP = todayPriceRes.headline_price.min_price || spot;
        const maxP = todayPriceRes.headline_price.max_price || spot;
        const netMin = Math.round(minP * 0.965 - 12);
        const netModal = Math.round(spot * 0.965 - 12);
        const netMax = Math.round(maxP * 0.965 - 12);
        resolvedWhere = {
          farmer_location: farmerLocation,
          quantity_quintals: quantity,
          horizon_days: 7,
          ranked_mandis: [{
            rank: 1,
            mandi: farmerLocation,
            distance_km: 0,
            is_local: true,
            gross_price_p50: spot,
            gross_price_p10: minP,
            gross_price_p90: maxP,
            net_price_p50: netModal,
            net_price_p10_downside: netMin,
            net_price_p90_upside: netMax,
            gain_over_local_per_qtl: 0,
            total_gain_rs: 0,
            transport_cost_per_qtl: 0,
            fees_and_commission_per_qtl: Math.round(spot * 0.035 + 12),
            shrinkage_loss_per_qtl: 0,
          }],
          local_mandi_net_p10: netMin,
          local_mandi_net_p50: netModal,
          provenance: "real",
          is_synthetic: false,
          disclaimer: "This is advice, the decision is yours.",
        };
      }

      let resolvedAdvice: AdviceResponse | null = adviceRes;
      if (!resolvedAdvice) {
        const modalP = todayPriceRes?.headline_price?.modal_price;
        const topRanked = resolvedWhere?.ranked_mandis?.[0];
        const topDest = topRanked?.mandi || farmerLocation;
        const isUnderReview = todayPriceRes?.status === "Data under review";

        let fallbackSummary = "";
        if (isUnderReview) {
          fallbackSummary = language === "kn"
            ? `${farmerLocation} ಮಾರುಕಟ್ಟೆಯ ದತ್ತಾಂಶ ಪರಿಶೀಲನೆಯಲ್ಲಿದೆ (Data under review).`
            : language === "hi"
            ? `${farmerLocation} मंडी का डेटा समीक्षाधीन है (Data under review)।`
            : `Data under review for ${farmerLocation} APMC.`;
        } else if (modalP) {
          fallbackSummary = language === "kn"
            ? `${farmerLocation} ನಲ್ಲಿ ${crop} ಇಂದಿನ ವರದಿಯಾದ ಮಾದರಿ ದರ ₹${modalP.toLocaleString("en-IN")}/ಕ್ವಿಂಟಾಲ್.`
            : `${crop} at ${farmerLocation}: Latest reported modal price is ₹${modalP.toLocaleString("en-IN")}/qtl.`;
        } else if (topRanked) {
          const netP = Math.round(topRanked.net_price_p50).toLocaleString("en-IN");
          fallbackSummary = language === "kn"
            ? `${farmerLocation} ನಲ್ಲಿ ${crop} ಗೆ ವರದಿ ದಾಖಲಾಗಿಲ್ಲ. ಹತ್ತಿರದ ${topDest} (${topRanked.distance_km} ಕಿ.ಮೀ) ಮಾರುಕಟ್ಟೆಯಲ್ಲಿ ನಿವ್ವಳ ಮಾದರಿ ದರ ₹${netP}/ಕ್ವಿಂಟಾಲ್ ಇದೆ.`
            : language === "hi"
            ? `${farmerLocation} में ${crop} का भाव दर्ज नहीं है। निकटतम ${topDest} (${topRanked.distance_km} किमी) में निवल मॉडल भाव ₹${netP}/क्विंटल है।`
            : `No report for ${crop} at ${farmerLocation} today. Nearby ${topDest} (${topRanked.distance_km} km away) offers a net price of ₹${netP}/qtl.`;
        } else {
          fallbackSummary = language === "kn"
            ? `${farmerLocation} ಮಾರುಕಟ್ಟೆಯಲ್ಲಿ ${crop} ಗೆ ಯಾವುದೇ ಇತ್ತೀಚಿನ ವರದಿ ದಾಖಲಾಗಿಲ್ಲ.`
            : language === "hi"
            ? `${farmerLocation} मंडी में ${crop} के लिए कोई हालिया रिपोर्ट दर्ज नहीं है।`
            : `No recent transaction recorded for ${crop} at ${farmerLocation}.`;
        }

        resolvedAdvice = {
          summary_sentence: fallbackSummary,
          full_advice_text: language === "kn"
            ? "ಅಧಿಕೃತ KSAMB ದೈನಂದಿನ ವರದಿ ಪ್ರಕಾರ ನೈಜ ದರಗಳನ್ನು ನೀಡಲಾಗಿದೆ. ಅಂತಿಮ ನಿರ್ಧಾರ ರೈತರದ್ದು."
            : "Prices are based on verified KSAMB daily reports. The final selling decision belongs to the farmer.",
          language: language,
          recommended_mandi: topDest,
          best_timing_days: 0,
          expected_net_gain_total: topRanked?.total_gain_rs || 0,
          p10_p90_range: todayPriceRes?.headline_price ? `₹${todayPriceRes.headline_price.min_price} - ₹${todayPriceRes.headline_price.max_price}` : "Spot Only",
          has_low_confidence: true,
          low_confidence_notice: "Tier B: Forward ML forecasts disabled until 2-year history exists.",
          provenance: "real",
          is_synthetic: false,
          disclaimer: "This is advice, the decision is yours."
        };
      }

      let resolvedWhen: WhenToSellResponse | null = whenRes;
      if (!resolvedWhen) {
        resolvedWhen = {
          storage_type: storageType,
          has_trader_debt: debtParam,
          price_today: todayPriceRes?.headline_price?.modal_price || 0,
          best_k_days: 0,
          max_expected_gain_per_qtl: 0,
          simulation_results: [],
          storage_options: [],
          provenance: "real",
          is_synthetic: false,
          disclaimer: "This is advice, the decision is yours."
        };
      }

      setAdviceData(resolvedAdvice);
      setForecastData(forecastRes);
      setWhereData(resolvedWhere);
      setWhenData(resolvedWhen);
      setHasResults(true);

      // Auto-save to farmer history
      if (typeof window !== "undefined") {
        try {
          const historyList: HistoryRecord[] = JSON.parse(
            localStorage.getItem("fsa_history") || "[]"
          );
          const newRecord: HistoryRecord = {
            id: `rec_${Date.now()}`,
            timestamp: new Date().toISOString(),
            crop: crop || "Crop",
            mandi: farmerLocation,
            quantity: quantity,
            storage: storageType,
            hasTraderDebt: debtParam,
            recommendation: adviceRes?.summary_sentence || `Reported price: ₹${todayPriceRes?.headline_price?.modal_price || 0}`,
            recommendedMandi: farmerLocation,
            priceRange: todayPriceRes?.headline_price ? `₹${todayPriceRes.headline_price.min_price} - ₹${todayPriceRes.headline_price.max_price}` : "Spot Only",
          };
          historyList.unshift(newRecord);
          localStorage.setItem("fsa_history", JSON.stringify(historyList.slice(0, 20)));
        } catch {
          // ignore storage error
        }
      }

      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err: any) {
      console.error("Advice query failed:", err);
      setErrorMsg(
        err.message || "Network error. Please make sure the service is online."
      );
    } finally {
      setLoading(false);
    }
  };

  const handleVoiceSearch = () => {
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      alert("Voice search is not supported in this browser.");
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognition.lang =
        language === "kn" ? "kn-IN" : language === "hi" ? "hi-IN" : "en-IN";
      recognition.onstart = () => setIsListeningMic(true);
      recognition.onresult = (event: any) => {
        const text = (event.results[0][0].transcript || "").toLowerCase();
        // Dynamically find matching mandi from loaded master data
        const matchedMandi = mandis.find(
          (m) =>
            (m.name || m.name_en || "").toLowerCase().includes(text) ||
            ((m.kannada_name || m.name_kn) && (m.kannada_name || m.name_kn || "").toLowerCase().includes(text)) ||
            ((m.district || m.district_en) && (m.district || m.district_en || "").toLowerCase().includes(text))
        );
        if (matchedMandi) {
          setFarmerLocation(matchedMandi.name || matchedMandi.name_en || matchedMandi.mandi_id || "");
        }
        setIsListeningMic(false);
      };
      recognition.onerror = () => setIsListeningMic(false);
      recognition.onend = () => setIsListeningMic(false);
      recognition.start();
    } catch {
      setIsListeningMic(false);
    }
  };

  const handleVoiceGuidancePreview = () => {
    const modalP = previewPrice?.headline_price?.modal_price || 0;
    const unitP = previewPrice?.headline_price?.unit || "quintal";
    const unitLocalized =
      language === "kn"
        ? unitP.toLowerCase().includes("quint")
          ? "ಕ್ವಿಂಟಾಲ್"
          : unitP
        : language === "hi"
        ? unitP.toLowerCase().includes("quint")
          ? "क्विंटल"
          : unitP
        : unitP;
    const text =
      language === "kn"
        ? `${farmerLocation} ಮಾರುಕಟ್ಟೆಯಲ್ಲಿ ${crop} ಇಂದಿನ ಮಾದರಿ ಬೆಲೆ ಪ್ರತಿ ${unitLocalized}ಗೆ ₹${modalP}.`
        : language === "hi"
        ? `${farmerLocation} मंडी में ${crop} का आज का मॉडल भाव ₹${modalP} प्रति ${unitLocalized} है।`
        : `At ${farmerLocation} APMC, the modal price for ${crop} is ₹${modalP} per ${unitP}.`;
    void speakText({ text, language });
    showToast(t.playAudio);
  };

  const handleShareWhatsApp = () => {
    if (!adviceData) return;
    const bestMandi = whereData?.ranked_mandis?.[0];
    const text = encodeURIComponent(
      `🌾 *${t.appName}*\n\n` +
      `📢 *${t.resultsTitle}:*\n"${adviceData.summary_sentence}"\n\n` +
      `📍 *${t.whereToSellTitle}:* ${bestMandi ? bestMandi.mandi : farmerLocation}\n` +
      `💰 *${t.priceYouMayGet}:* ${adviceData.p10_p90_range}\n\n` +
      `⚠️ _${t.disclaimer}_`
    );
    window.open(`https://api.whatsapp.com/send?text=${text}`, "_blank");
  };

  const handleDownloadSummary = () => {
    if (!adviceData) return;
    const summary =
      `=======================================================\n` +
      `${t.appName.toUpperCase()} - SUMMARY REPORT\n` +
      `=======================================================\n` +
      `Crop: ${crop || "Crop"}\n` +
      `Location: ${farmerLocation}\n` +
      `Quantity: ${quantity} Quintals (${quantity * 2} Bags)\n` +
      `Storage: ${storageType}\n` +
      `Trader Debt: ${hasTraderDebt ? "Yes" : "No"}\n` +
      `Date: ${new Date().toLocaleDateString()}\n\n` +
      `1. RECOMMENDATION:\n"${adviceData.summary_sentence}"\n\n` +
      `2. DETAILS:\n${adviceData.full_advice_text}\n\n` +
      `3. WHERE TO SELL:\n` +
      (whereData?.ranked_mandis || [])
        .map(
          (m, idx) =>
            `   #${idx + 1} ${m.mandi} (${m.distance_km} km): Net ₹${m.net_price_p10_downside} - ₹${m.net_price_p50}/qtl (Gain: +₹${m.gain_over_local_per_qtl}/qtl)`
        )
        .join("\n") +
      `\n\n4. WHEN TO SELL:\n` +
      `   Optimal Timing: ${whenData?.best_k_days === 0 ? t.sellTodayOption : `${t.waitDaysOption.replace("{days}", String(whenData?.best_k_days || 0))}`}\n` +
      `   Extra Gain: ₹${Math.round(whenData?.max_expected_gain_per_qtl || 0)}/qtl\n\n` +
      `DISCLAIMER:\n` +
      `${t.disclaimer} All prices reflect statistical ranges.\n` +
      `=======================================================\n`;

    const blob = new Blob([summary], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `Farmer_Advice_${farmerLocation}_${quantity}qtl.txt`;
    link.click();
    URL.revokeObjectURL(url);
    showToast(t.downloadSummaryBtn);
  };

  return (
    <div className="min-h-screen flex flex-col bg-cream dark:bg-cream-dark text-ink dark:text-ink-dark">
      {/* Top Bar with Logo, Language Switcher, Online Dot */}
      <Header
        language={language}
        onLanguageChange={handleLanguageChange}
        onOpenSettings={() => setIsSettingsOpen(true)}
        health={health}
        onLogoClick={() => {
          setHasStarted(false);
          setActiveMode("advisor");
          setHasResults(false);
          setCurrentStep(1);
          if (typeof window !== "undefined") {
            window.scrollTo({ top: 0, behavior: "smooth" });
          }
        }}
      />

      <main
        className={`flex-1 w-full mx-auto flex flex-col min-w-0 ${
          activeMode === "crop_area" || activeMode === "crop_area_overview"
            ? "max-w-[1440px] px-2 sm:px-4 lg:px-6 py-2"
            : "max-w-7xl px-4 sm:px-6 lg:px-8 py-4 sm:py-6"
        }`}
      >
        {/* ================= 1. WELCOME SCREEN (Stitch Sunlight Agritech Hero) ================= */}
        {!hasStarted && (
          <div className="flex-1 flex flex-col gap-10 py-6 sm:py-10 page-transition w-full">
            {/* Hero 12-Column Grid */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
              <div className="lg:col-span-7 flex flex-col gap-5">
                <div className="inline-flex items-center gap-2 self-start px-3.5 py-1.5 rounded-full bg-official-tint dark:bg-official/30 text-official-ink dark:text-primary-dark font-semibold text-xs sm:text-sm border border-official/15">
                  <span className="material-symbols-outlined text-[18px]" aria-hidden="true">verified</span>
                  <span>{t.stationDepartment}</span>
                </div>

                <h1 className="text-3xl sm:text-4xl lg:text-[44px] lg:leading-[52px] font-bold text-ink dark:text-ink-dark tracking-tight text-balance">
                  {t.welcomeTitle}
                </h1>

                <p className="text-base sm:text-lg text-ink-muted dark:text-ink-muted-dark leading-relaxed max-w-2xl">
                  {t.welcomeSubtitle}
                </p>

                {/* Primary & Secondary Action Row */}
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <div className="w-full sm:w-auto">
                    <Button
                      variant="primary"
                      size="lg"
                      onClick={() => handleStartWelcome()}
                      className="w-full sm:w-auto px-8"
                    >
                      <span>{t.startBtn}</span>
                      <span className="material-symbols-outlined ml-2 text-[20px]">
                        arrow_forward
                      </span>
                    </Button>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setHasStarted(true);
                      setActiveMode("crop_area_overview");
                    }}
                    className="w-full sm:w-auto min-h-[56px] px-5 rounded-xl bg-white dark:bg-surface-dark border border-divider dark:border-divider-dark hover:bg-surface-low text-ink dark:text-ink-dark font-semibold text-sm sm:text-base inline-flex items-center justify-center gap-2 shadow-card transition-colors touch-press"
                  >
                    <span className="material-symbols-outlined text-[20px] text-official dark:text-primary-dark" aria-hidden="true">
                      analytics
                    </span>
                    <span>
                      {language === "kn"
                        ? "ಬೆಳೆ ವಿಸ್ತೀರ್ಣ ಮತ್ತು ಪೂರೈಕೆ"
                        : language === "hi"
                        ? "फसल क्षेत्र और आपूर्ति"
                        : "Explore Crop Area & Supply"}
                    </span>
                  </button>
                </div>

                {/* Native Language Selector Cards */}
                <div className="w-full space-y-2.5 pt-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-ink-subtle dark:text-ink-muted-dark block">
                    {t.chooseLanguage}
                  </span>

                  <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
                    {[
                      { code: "kn" as Language, label: "ಕನ್ನಡ", sub: "ಕರ್ನಾಟಕ ರೈತರಿಗೆ" },
                      { code: "hi" as Language, label: "हिन्दी", sub: "सटीक मंडी भाव" },
                      { code: "en" as Language, label: "English", sub: "Price Intelligence" },
                    ].map((langChoice) => {
                      const isSelected = language === langChoice.code;
                      return (
                        <button
                          key={langChoice.code}
                          data-lang={langChoice.code}
                          type="button"
                          onClick={() => handleStartWelcome(langChoice.code)}
                          className={`w-full min-h-[82px] p-3.5 rounded-xl border flex flex-col justify-between transition-colors duration-fast select-none touch-press text-left shadow-touch ${
                            isSelected
                              ? "bg-white dark:bg-surface-dark border-2 border-primary ring-2 ring-primary/15"
                              : "bg-white dark:bg-surface-dark border-divider dark:border-divider-dark hover:bg-surface-low"
                          }`}
                        >
                          <div className="flex items-center justify-between w-full gap-1">
                            <span className="font-bold text-base sm:text-lg text-ink dark:text-ink-dark truncate">
                              {langChoice.label}
                            </span>
                            {isSelected && (
                              <span className="material-symbols-outlined text-[18px] text-primary shrink-0">
                                check_circle
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] sm:text-xs text-ink-muted dark:text-ink-muted-dark font-medium mt-1 truncate">
                            {langChoice.sub}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <p className="text-xs sm:text-sm text-official dark:text-primary-dark font-semibold flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[18px] text-primary">verified</span>
                  <span>{t.welcomePromise}</span>
                </p>
              </div>

              {/* Right Visual Showcase Card */}
              <div className="lg:col-span-5">
                <div className="rounded-3xl overflow-hidden border border-divider dark:border-divider-dark bg-white dark:bg-surface-dark shadow-elevated">
                  <div className="bg-gradient-to-br from-surface-low via-cream to-primary-tint/60 dark:from-surface-low-dark dark:to-surface-dark p-8 sm:p-10 flex items-center justify-center">
                    <div className="w-60 sm:w-72 aspect-[320/214] rounded-2xl dark:bg-white/95 dark:p-4 flex items-center justify-center">
                      <img
                        src="/logo.webp"
                        alt="Farmer Sell Advisor"
                        width={320}
                        height={214}
                        decoding="async"
                        className="w-full h-full object-contain drop-shadow-sm"
                      />
                    </div>
                  </div>
                  <div className="px-5 py-4 bg-surface-low dark:bg-surface-low-dark border-t border-divider dark:border-divider-dark flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-ink-muted dark:text-ink-muted-dark">
                        {language === "kn"
                          ? "ಕರ್ನಾಟಕ APMC ಮಾರುಕಟ್ಟೆ ಸ್ಥಿತಿ"
                          : language === "hi"
                          ? "कर्नाटक APMC मंडी स्थिति"
                          : "Karnataka APMC Market Pulse"}
                      </p>
                      <p className="text-base font-bold text-ink dark:text-ink-dark tabular-nums truncate">
                        {health?.last_data_date
                          ? `${language === "kn" ? "ಕೊನೆಯ ನವೀಕರಣ" : "Updated"}: ${health.last_data_date}`
                          : "30+ Districts · Live Rates"}
                      </p>
                    </div>
                    <span className="px-2.5 py-1 rounded-full bg-primary-tint text-official-ink text-xs font-semibold border border-primary/20 shrink-0">
                      {language === "kn" ? "ಅಧಿಕೃತ APMC" : language === "hi" ? "आधिकारिक APMC" : "Official APMC"}
                    </span>
                  </div>
                </div>
              </div>
            </section>

            {/* 4 Value-Proposition Feature Cards (Stitch Design) */}
            <section className="flex flex-col gap-4">
              <h2 className="text-lg sm:text-xl font-bold text-ink dark:text-ink-dark">
                {language === "kn"
                  ? "ನಿಜವಾದ ಮಾರಾಟ ನಿರ್ಧಾರಗಳಿಗಾಗಿ ನಿರ್ಮಿಸಲಾಗಿದೆ"
                  : language === "hi"
                  ? "सही बिक्री निर्णयों के लिए बनाया गया"
                  : "Built for real harvest decisions"}
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch">
                {[
                  {
                    icon: "storefront",
                    tone: "bg-primary-tint text-primary",
                    title:
                      language === "kn"
                        ? "ಲೈವ್ APMC ಮಂಡಿ ಹೋಲಿಕೆ"
                        : language === "hi"
                        ? "लाइव APMC मंडी तुलना"
                        : "Live APMC Mandi Comparison",
                    desc:
                      language === "kn"
                        ? "ಸಾಗಣೆ ವೆಚ್ಚ ಮತ್ತು APMC ಸೆಸ್ ಕಳೆದ ನಂತರ ನಿವ್ವಳ ಆದಾಯ ₹/qtl ಆಧಾರದಲ್ಲಿ ಮಂಡಿಗಳ ಶ್ರೇಯಾಂಕ."
                        : language === "hi"
                        ? "भाड़ा और 1.5% APMC सेस घटाकर शुद्ध आमदनी ₹/qtl के आधार पर मंडी रैंकिंग।"
                        : "Ranks nearby mandis by net take-home ₹/qtl after transport cost and 1.5% APMC cess.",
                  },
                  {
                    icon: "trending_up",
                    tone: "bg-caution-light text-[#854500]",
                    title:
                      language === "kn"
                        ? "7–30 ದಿನಗಳ ಬೆಲೆ ಮುನ್ಸೂಚನೆ"
                        : language === "hi"
                        ? "7–30 दिन का भाव पूर्वानुमान"
                        : "7–30 Day Price Forecast",
                    desc:
                      language === "kn"
                        ? "ಬೆಳೆ ಸಂಗ್ರಹಿಸುವ ಮೊದಲು ಅಂದಾಜು ಬೆಲೆ ಶ್ರೇಣಿ ಮತ್ತು ಸಂಗ್ರಹಣಾ ನಷ್ಟದ ಮಾಹಿತಿ."
                        : language === "hi"
                        ? "फसल रोकने से पहले अनुमानित भाव सीमा और भंडारण नुकसान का हिसाब।"
                        : "Shows projected price bands and storage shrinkage trade-offs before you decide to hold.",
                  },
                  {
                    icon: "verified_user",
                    tone: "bg-official-tint text-official-ink",
                    title:
                      language === "kn"
                        ? "ಪ್ರಾಮಾಣಿಕ ವಿಶ್ವಾಸಾರ್ಹತೆ ರೇಟಿಂಗ್"
                        : language === "hi"
                        ? "ईमानदार भरोसेमंद रेटिंग"
                        : "Honest Confidence Rating",
                    desc:
                      language === "kn"
                        ? "ಯಾವಾಗ ನಂಬಬೇಕು ಮತ್ತು ಯಾವಾಗ ಎಚ್ಚರಿಕೆ ವಹಿಸಬೇಕು ಎಂಬುದನ್ನು ಸ್ಪಷ್ಟವಾಗಿ ತೋರಿಸುತ್ತದೆ."
                        : language === "hi"
                        ? "हर पूर्वानुमान की सरल अनुमान से तुलना ताकि आपको सटीक भरोसा मिले।"
                        : "Audits every forecast against simple guesses so you know when to trust or use caution.",
                  },
                  {
                    icon: "record_voice_over",
                    tone: "bg-primary-tint text-primary",
                    title:
                      language === "kn"
                        ? "ಕನ್ನಡ / ಹಿಂದಿ / ಇಂಗ್ಲಿಷ್ ಧ್ವನಿ"
                        : language === "hi"
                        ? "कन्नड़ / हिन्दी / अंग्रेज़ी आवाज़"
                        : "Kannada / Hindi / English Voice",
                    desc:
                      language === "kn"
                        ? "ನಿಮ್ಮ ಮಾರಾಟ ಸಲಹೆ ಮತ್ತು ಮಂಡಿ ವಿವರಗಳನ್ನು ಕನ್ನಡ, ಹಿಂದಿ ಅಥವಾ ಇಂಗ್ಲಿಷ್‌ನಲ್ಲಿ ಕೇಳಿ."
                        : language === "hi"
                        ? "अपनी बिक्री सलाह और मंडी विवरण अपनी भाषा में सुनें।"
                        : "Listen to your sell verdict and mandi breakdown aloud in Kannada, Hindi, or English.",
                  },
                ].map((feat) => (
                  <article
                    key={feat.icon}
                    className="h-full bg-white dark:bg-surface-dark border border-divider dark:border-divider-dark rounded-2xl p-5 shadow-card flex flex-col gap-3"
                  >
                    <div className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${feat.tone}`}>
                      <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
                        {feat.icon}
                      </span>
                    </div>
                    <h3 className="font-semibold text-base text-ink dark:text-ink-dark leading-snug">
                      {feat.title}
                    </h3>
                    <p className="text-xs sm:text-sm text-ink-muted dark:text-ink-muted-dark leading-relaxed">
                      {feat.desc}
                    </p>
                  </article>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* Feature Mode Switcher: Sell Advisor vs Crop Area vs Crop Area Overview */}
        {hasStarted && (
          <div className="flex items-center gap-1.5 sm:gap-2 p-1.5 bg-surface-low dark:bg-surface-low-dark rounded-2xl border border-divider/60 mb-6 select-none max-w-2xl mx-auto sm:mx-0">
            <button
              type="button"
              data-testid="switch-to-advisor-btn"
              onClick={() => setActiveMode("advisor")}
              className={`flex-1 min-h-[44px] px-2.5 py-2 rounded-xl text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 transition-all touch-press whitespace-nowrap ${
                activeMode === "advisor"
                  ? "bg-white dark:bg-surface-dark text-ink dark:text-ink-dark shadow-sm border border-divider/60"
                  : "text-ink-muted hover:text-ink"
              }`}
            >
              <img
                src="/logo-mark.webp"
                alt=""
                aria-hidden="true"
                width={20}
                height={20}
                loading="lazy"
                decoding="async"
                className="w-5 h-5 object-contain shrink-0"
              />
              <span>{t.tabAdvice}</span>
            </button>
            <button
              type="button"
              data-testid="switch-to-crop-area-btn"
              onClick={() => setActiveMode("crop_area")}
              className={`flex-1 min-h-[44px] px-2.5 py-2 rounded-xl text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 transition-all touch-press whitespace-nowrap ${
                activeMode === "crop_area"
                  ? "bg-white dark:bg-surface-dark text-primary dark:text-primary-dark shadow-sm border border-primary/40"
                  : "text-ink-muted hover:text-ink"
              }`}
            >
              <CropIcon size={18} className="text-[#15803D] shrink-0" />
              <span>{t.tabCropArea}</span>
            </button>
            <button
              type="button"
              data-testid="switch-to-crop-area-overview-btn"
              onClick={() => setActiveMode("crop_area_overview")}
              className={`flex-1 min-h-[44px] px-2.5 py-2 rounded-xl text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 transition-all touch-press whitespace-nowrap ${
                activeMode === "crop_area_overview"
                  ? "bg-white dark:bg-surface-dark text-primary dark:text-primary-dark shadow-sm border border-primary/40"
                  : "text-ink-muted hover:text-ink"
              }`}
            >
              <svg
                width={18}
                height={18}
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
                className="shrink-0"
              >
                <rect x="3" y="13" width="4" height="8" rx="1" fill="#0B4F24" />
                <rect x="10" y="9" width="4" height="12" rx="1" fill="#15803D" />
                <rect x="17" y="5" width="4" height="16" rx="1" fill="#0B4F24" />
                <path
                  d="M3 10.5C8 9.2 13 6.8 18.5 2.5"
                  stroke="#E69B00"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
                <path
                  d="M15.2 2.4H19V6.2"
                  stroke="#E69B00"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <span className="truncate">{t.tabCropAreaOverview}</span>
            </button>
          </div>
        )}

        {/* RENDER CROP AREA & SUPPLY OUTLOOK WHEN ACTIVE */}
        {hasStarted && activeMode === "crop_area" && (
          <CropAreaView
            language={language}
            onBackToAdvisor={() => setActiveMode("advisor")}
          />
        )}

        {/* RENDER CROP AREA OVERVIEW WHEN ACTIVE */}
        {hasStarted && activeMode === "crop_area_overview" && (
          <CropAreaOverview
            language={language}
            onGoToCropArea={() => setActiveMode("crop_area")}
          />
        )}

        {/* ================= 2. ADVICE INTAKE (Stitch 12-Column Desktop Grid) ================= */}
        {hasStarted && activeMode === "advisor" && !hasResults && !loading && (
          <div className="flex flex-col gap-6 animate-in fade-in duration-fast">
            {/* Top Consultation & Kiosk Node Bar */}
            <div className="w-full bg-white dark:bg-surface-dark rounded-2xl p-4 sm:p-5 border border-divider dark:border-divider-dark shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-2xl bg-primary text-white flex items-center justify-center shrink-0 shadow-sm">
                  <FarmerIcon size={26} className="text-white" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2.5 py-0.5 rounded-full bg-primary-tint dark:bg-primary/20 text-primary dark:text-primary-dark font-extrabold text-xs tracking-wider uppercase">
                      {t.jointAssistedMode}
                    </span>
                    <span className="text-xs text-ink-muted dark:text-ink-muted-dark">
                      • {t.jointAssistedSub}
                    </span>
                  </div>
                  <h2 className="text-lg sm:text-xl font-black text-ink dark:text-ink-dark mt-0.5">
                    {t.stepLocationDesc}
                  </h2>
                </div>
              </div>

              <div className="flex items-center gap-3 w-full md:w-auto justify-between md:justify-end flex-wrap">
                <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-surface-low dark:bg-surface-low-dark border border-divider/60 text-xs font-bold text-ink-muted">
                  <span className="w-2.5 h-2.5 rounded-full bg-primary animate-pulse" />
                  <span>
                    {previewPrice?.headline_price
                      ? `${farmerLocation} (${previewPrice.headline_price.variety}): ₹${previewPrice.headline_price.modal_price} / ${previewPrice.headline_price.unit}`
                      : `${farmerLocation || "Mandi"}: ${previewPrice?.status || "Live APMC"}`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleNewFarmerSession}
                  className="px-3.5 py-1.5 rounded-xl bg-surface-low dark:bg-surface-low-dark hover:bg-surface-high border border-divider/60 text-xs font-bold text-ink flex items-center gap-1.5 transition-colors"
                >
                  <span className="material-symbols-outlined text-[16px]">restart_alt</span>
                  <span>{t.startNewFarmerBtn}</span>
                </button>
              </div>
            </div>

            {/* Main 12-Column Grid: 5 Cols Form | 7 Cols Spatial Live Mandi Map */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* LEFT COLUMN: 5 COLS (Stepper Form Card) */}
              <div className="lg:col-span-5 bg-white dark:bg-surface-dark border border-divider dark:border-divider-dark rounded-3xl p-5 sm:p-6 shadow-card flex flex-col justify-between gap-6">
                {/* Stepper Progress Indicator */}
                <ProgressDots
                  currentStep={currentStep}
                  totalSteps={totalSteps}
                  stepLabel={
                    currentStep <= 5
                      ? t.stepCounter
                          .replace("{current}", String(currentStep))
                          .replace("{total}", "5")
                      : t.stepReviewTitle
                  }
                />

                {/* Error Notification */}
                {errorMsg && (
                  <div className="p-4 rounded-2xl bg-risk-light dark:bg-risk/20 border border-risk text-risk dark:text-risk-dark text-sm font-bold flex items-center gap-2">
                    <span className="material-symbols-outlined text-[20px]">error</span>
                    <span>{errorMsg}</span>
                  </div>
                )}

                {/* STEP 1: CROP SELECTION */}
                {currentStep === 1 && (
                  <section className="space-y-4 flex-1">
                    <div className="space-y-1">
                      <h3 className="text-xl sm:text-2xl font-black text-ink dark:text-ink-dark">
                        {t.stepCropTitle}
                      </h3>
                      <p className="text-sm text-ink-muted dark:text-ink-muted-dark">
                        {t.stepCropDesc}
                      </p>
                    </div>

                    <CropPicker
                      crops={crops}
                      selectedCrop={crop}
                      onSelectCrop={(c) => setCrop(c)}
                      language={language}
                    />
                  </section>
                )}

                {/* STEP 2: LOCATION INTAKE */}
                {currentStep === 2 && (
                  <section className="space-y-4 flex-1">
                    <div className="space-y-1">
                      <h3 className="text-xl sm:text-2xl font-black text-ink dark:text-ink-dark">
                        {t.stepLocationTitle}
                      </h3>
                      <p className="text-sm text-ink-muted dark:text-ink-muted-dark">
                        {t.stepLocationDesc}
                      </p>
                    </div>

                    <MandiPicker
                      districts={districts}
                      mandis={mandis}
                      selectedMandi={farmerLocation}
                      onSelectMandi={(m) => setFarmerLocation(m)}
                      language={language}
                    />

                    <div className="pt-2">
                      <Button
                        variant="voice"
                        size="touch"
                        isListening={isListeningMic}
                        onClick={handleVoiceSearch}
                        type="button"
                      >
                        <span className="material-symbols-outlined text-[24px] mr-2">
                          mic
                        </span>
                        <span>{isListeningMic ? t.listening : t.speakVillage}</span>
                      </Button>
                    </div>
                  </section>
                )}

                {/* STEP 3: QUANTITY INTAKE */}
                {currentStep === 3 && (
                  <section className="space-y-4 flex-1">
                    <div className="space-y-1">
                      <h3 className="text-xl sm:text-2xl font-black text-ink dark:text-ink-dark">
                        {t.stepQuantityTitle}
                      </h3>
                      <p className="text-sm text-ink-muted dark:text-ink-muted-dark">
                        {t.stepQuantityDesc}
                      </p>
                    </div>

                    <QuantityStepper
                      value={quantity}
                      onChange={(val) => setQuantity(val)}
                      unitLabel={t.quintalsUnit}
                      bagEstimateLabel={t.bagConversion}
                      min={1}
                      max={500}
                      step={5}
                    />
                  </section>
                )}

                {/* STEP 4: STORAGE CONDITIONS */}
                {currentStep === 4 && (
                  <section className="space-y-4 flex-1">
                    <div className="space-y-1">
                      <h3 className="text-xl sm:text-2xl font-black text-ink dark:text-ink-dark">
                        {t.stepStorageTitle}
                      </h3>
                      <p className="text-sm text-ink-muted dark:text-ink-muted-dark">
                        {t.stepStorageDesc}
                      </p>
                    </div>

                    <div className="space-y-3 pt-1">
                      <SelectCard
                        selected={storageType === "open"}
                        title={t.storageNoneTitle}
                        description={t.storageNoneDesc}
                        badge={t.rotRiskHigh}
                        badgeColor="risk"
                        icon="🌱"
                        onClick={() => setStorageType("open")}
                      />
                      <SelectCard
                        selected={storageType === "warehouse"}
                        title={t.storageWarehouseTitle}
                        description={t.storageWarehouseDesc}
                        badge={t.rotRiskMedium}
                        badgeColor="caution"
                        icon="🏠"
                        onClick={() => setStorageType("warehouse")}
                      />
                      <SelectCard
                        selected={storageType === "cold_storage"}
                        title={t.storageColdTitle}
                        description={t.storageColdDesc}
                        badge={t.rotRiskLow}
                        badgeColor="primary"
                        icon="❄️"
                        onClick={() => setStorageType("cold_storage")}
                      />
                    </div>
                  </section>
                )}

                {/* STEP 5: TRADER ADVANCE / DEBT */}
                {currentStep === 5 && (
                  <section className="space-y-4 flex-1">
                    <div className="space-y-1">
                      <h3 className="text-xl sm:text-2xl font-black text-ink dark:text-ink-dark">
                        {t.stepDebtTitle}
                      </h3>
                      <p className="text-sm text-ink-muted dark:text-ink-muted-dark">
                        {t.stepDebtDesc}
                      </p>
                    </div>

                    <div className="space-y-3 pt-1">
                      <SelectCard
                        selected={debtChoice === "no"}
                        title={t.debtNo}
                        description={t.debtNoDesc}
                        badgeColor="primary"
                        icon="✅"
                        onClick={() => {
                          setDebtChoice("no");
                          setHasTraderDebt(false);
                        }}
                      />
                      <SelectCard
                        selected={debtChoice === "yes"}
                        title={t.debtYes}
                        description={t.debtYesDesc}
                        badgeColor="caution"
                        icon="💳"
                        onClick={() => {
                          setDebtChoice("yes");
                          setHasTraderDebt(true);
                        }}
                      />
                      <SelectCard
                        selected={debtChoice === "private"}
                        title={t.debtPrivate}
                        description={t.debtPrivateDesc}
                        badgeColor="neutral"
                        icon="🔒"
                        onClick={() => {
                          setDebtChoice("private");
                          setHasTraderDebt(false);
                        }}
                      />
                    </div>

                    <div className="p-4 rounded-2xl bg-surface-low dark:bg-surface-low-dark border border-divider dark:border-divider-dark text-xs sm:text-sm text-ink-muted dark:text-ink-muted-dark space-y-1">
                      <span className="font-bold text-ink dark:text-ink-dark block">
                        💡 {t.whyWeAskTitle}
                      </span>
                      <p className="leading-relaxed">{t.whyWeAskDesc}</p>
                    </div>
                  </section>
                )}

                {/* STEP 6: REVIEW SCREEN */}
                {currentStep === 6 && (
                  <section className="space-y-4 flex-1">
                    <div className="space-y-1">
                      <h3 className="text-xl sm:text-2xl font-black text-ink dark:text-ink-dark">
                        {t.reviewSummaryHeading}
                      </h3>
                    </div>

                    <div className="bg-surface-low dark:bg-surface-low-dark border border-divider dark:border-divider-dark rounded-2xl p-4 sm:p-5 space-y-3 divide-y divide-divider/60 dark:divide-divider-dark text-sm">
                      <div className="flex items-center justify-between pt-1">
                        <div>
                          <span className="text-xs text-ink-muted dark:text-ink-muted-dark block">
                            {t.reviewCropLabel}
                          </span>
                          <span className="font-bold text-ink dark:text-ink-dark flex items-center gap-1.5">
                            <CropIcon size={18} /> {crop || "Crop"}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setCurrentStep(1)}
                          className="text-xs font-bold text-primary dark:text-primary-dark underline p-1"
                        >
                          {t.editLink}
                        </button>
                      </div>

                      <div className="flex items-center justify-between pt-3">
                        <div>
                          <span className="text-xs text-ink-muted dark:text-ink-muted-dark block">
                            {t.reviewLocationLabel}
                          </span>
                          <span className="font-bold text-ink dark:text-ink-dark">
                            📍 {farmerLocation}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setCurrentStep(2)}
                          className="text-xs font-bold text-primary dark:text-primary-dark underline p-1"
                        >
                          {t.editLink}
                        </button>
                      </div>

                      <div className="flex items-center justify-between pt-3">
                        <div>
                          <span className="text-xs text-ink-muted dark:text-ink-muted-dark block">
                            {t.reviewQuantityLabel}
                          </span>
                          <span className="font-bold text-ink dark:text-ink-dark tabular-nums">
                            ⚖️ {quantity} {t.quintalsUnit} ({quantity * 2} bags)
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setCurrentStep(3)}
                          className="text-xs font-bold text-primary dark:text-primary-dark underline p-1"
                        >
                          {t.editLink}
                        </button>
                      </div>

                      <div className="flex items-center justify-between pt-3">
                        <div>
                          <span className="text-xs text-ink-muted dark:text-ink-muted-dark block">
                            {t.reviewStorageLabel}
                          </span>
                          <span className="font-bold text-ink dark:text-ink-dark">
                            🏠 {storageType === "cold_storage" ? t.storageColdTitle : storageType === "warehouse" ? t.storageWarehouseTitle : t.storageNoneTitle}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setCurrentStep(4)}
                          className="text-xs font-bold text-primary dark:text-primary-dark underline p-1"
                        >
                          {t.editLink}
                        </button>
                      </div>

                      <div className="flex items-center justify-between pt-3">
                        <div>
                          <span className="text-xs text-ink-muted dark:text-ink-muted-dark block">
                            {t.reviewDebtLabel}
                          </span>
                          <span className="font-bold text-ink dark:text-ink-dark">
                            💳 {debtChoice === "yes" ? t.debtYes : debtChoice === "no" ? t.debtNo : t.debtPrivate}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setCurrentStep(5)}
                          className="text-xs font-bold text-primary dark:text-primary-dark underline p-1"
                        >
                          {t.editLink}
                        </button>
                      </div>
                    </div>
                  </section>
                )}

                {/* STEPPER NAVIGATION BUTTONS */}
                <div className="pt-4 flex items-center gap-3 w-full">
                  {currentStep > 1 && (
                    <Button
                      data-testid="back-step-btn"
                      variant="secondary"
                      size="touch"
                      className="w-1/3"
                      onClick={() => setCurrentStep((prev) => prev - 1)}
                      type="button"
                    >
                      <span className="material-symbols-outlined text-[20px] mr-1">
                        arrow_back
                      </span>
                      <span>{t.backBtn}</span>
                    </Button>
                  )}

                  {currentStep < totalSteps ? (
                    <Button
                      data-testid="next-step-btn"
                      variant="primary"
                      size="touch"
                      className={currentStep === 1 ? "w-full" : "w-2/3"}
                      disabled={currentStep === 2 && !farmerLocation}
                      onClick={() => setCurrentStep((prev) => prev + 1)}
                      type="button"
                    >
                      <span>{t.nextBtn}</span>
                      <span className="material-symbols-outlined text-[20px] ml-1">
                        arrow_forward
                      </span>
                    </Button>
                  ) : (
                    <Button
                      data-testid="get-advice-btn"
                      variant="primary"
                      size="touch"
                      className="w-2/3"
                      disabled={!crop || !farmerLocation}
                      onClick={() => fetchAdvice()}
                      type="button"
                    >
                      <span>{t.getAdviceBtn}</span>
                      <span className="material-symbols-outlined text-[20px] ml-1">
                        insights
                      </span>
                    </Button>
                  )}
                </div>
              </div>

              {/* RIGHT COLUMN: 7 COLS (Reported Spot Price & Karnataka Tier Map) */}
              <div className="lg:col-span-7 flex flex-col gap-6">
                <ReportedPriceCard
                  priceData={previewPrice}
                  crop={crop}
                  mandi={farmerLocation}
                  language={language}
                  onSelectMandi={(target) => {
                    const low = target.toLowerCase();
                    const match = mandis.find(
                      (m) =>
                        (m.name || "").toLowerCase() === low ||
                        (m.name_en || "").toLowerCase() === low ||
                        (m.raw_market_name || "").toLowerCase() === low
                    );
                    const resolvedName = match
                      ? match.name || match.name_en || match.raw_market_name || target
                      : target;
                    setFarmerLocation(resolvedName);
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                />

                <KarnatakaMap
                  mandis={mandis}
                  selectedMandi={farmerLocation}
                  onSelectMandi={(m) => setFarmerLocation(m)}
                  language={language}
                />
              </div>
            </div>
          </div>
        )}

        {/* ================= 3. LOADING SKELETONS ================= */}
        {loading && (
          <div className="flex-1 flex flex-col items-center justify-center py-12 space-y-6 text-center animate-in fade-in duration-fast">
            <span className="material-symbols-outlined text-5xl text-primary animate-spin">
              refresh
            </span>
            <div className="space-y-2 max-w-sm">
              <h3 className="text-xl font-bold text-ink dark:text-ink-dark">
                {t.calculatingAdvice}
              </h3>
              <p className="text-xs text-ink-muted dark:text-ink-muted-dark">
                Checking reporting Karnataka APMCs...
              </p>
            </div>

            <div className="w-full space-y-3 pt-4 max-w-3xl">
              <Skeleton className="h-32 w-full" />
              <Skeleton className="h-44 w-full" />
              <Skeleton className="h-44 w-full" />
            </div>
          </div>
        )}

        {/* ================= 4. RESULTS SECTION (Full 12-Column Desktop Grid) ================= */}
        {activeMode === "advisor" && hasResults && !loading && (
          <div data-testid="results-deck" className="space-y-8 py-2 sm:py-6 animate-in fade-in duration-fast">
            {/* Top Bar for Resetting / Modifying Inputs */}
            <div className="flex items-center justify-between pb-3 border-b border-divider dark:border-divider-dark">
              <div className="flex items-center gap-2 text-xs sm:text-sm text-ink-muted dark:text-ink-muted-dark font-bold flex-wrap">
                <span className="px-3 py-1 rounded-full bg-surface-low dark:bg-surface-low-dark border border-divider/60">
                  📍 {farmerLocation}
                </span>
                <span className="px-3 py-1 rounded-full bg-surface-low dark:bg-surface-low-dark border border-divider/60 tabular-nums">
                  ⚖️ {quantity} {t.quintalsUnit} ({quantity * 2} bags)
                </span>
                <span className="px-3 py-1 rounded-full bg-surface-low dark:bg-surface-low-dark border border-divider/60 flex items-center gap-1.5">
                  <CropIcon size={16} /> {crop || "Crop"}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setHasResults(false);
                  setCurrentStep(6);
                }}
                className="text-xs sm:text-sm font-extrabold text-primary dark:text-primary-dark underline select-none p-1"
              >
                {t.editLink}
              </button>
            </div>

            {/* Reported Spot Price Card */}
            <ReportedPriceCard
              priceData={previewPrice}
              crop={crop}
              mandi={farmerLocation}
              language={language}
              onSelectMandi={(target) => {
                const low = target.toLowerCase();
                const match = mandis.find(
                  (m) =>
                    (m.name || "").toLowerCase() === low ||
                    (m.name_en || "").toLowerCase() === low ||
                    (m.raw_market_name || "").toLowerCase() === low
                );
                const resolvedName = match
                  ? match.name || match.name_en || match.raw_market_name || target
                  : target;
                fetchAdvice(resolvedName);
              }}
            />

            {/* NOTICE: No real price history yet, forecasts disabled */}
            {(!forecastData?.horizons?.length || adviceData?.notice) && (
              <div className="bg-amber-100 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 px-5 py-4 rounded-2xl flex items-center gap-3.5 shadow-sm">
                <span className="text-2xl">⚠️</span>
                <div className="text-sm sm:text-base font-bold">
                  {t.forecastsDisabledNotice}
                </div>
              </div>
            )}

            {/* a. PRIMARY ANSWER BANNER (Deep Forest Green with Large Range & Impact Cards) */}
            <section
              aria-label="Recommendation Summary"
              className="bg-primary-container text-white rounded-3xl p-6 sm:p-8 shadow-elevated space-y-6 relative overflow-hidden"
            >
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2.5">
                  <span className="text-3xl">📢</span>
                  <span className="text-xs font-black tracking-wider uppercase bg-white/20 px-3 py-1 rounded-full">
                    {t.resultsTitle}
                  </span>
                </div>

                <div className="flex items-center gap-2.5 flex-wrap">
                  <ConfidenceBadge
                    level={adviceData?.has_low_confidence ? "low" : "high"}
                    label={
                      adviceData?.has_low_confidence
                        ? t.lowConfidenceBadge
                        : t.confidenceHigh
                    }
                    reason={adviceData?.low_confidence_notice}
                    className="text-white"
                  />
                  <ReadAloudButton
                    text={adviceData?.summary_sentence || ""}
                    language={language}
                    playLabel={t.readAloud}
                    stopLabel={t.stopVoice}
                  />
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="h-10 px-3.5 rounded-xl bg-white/15 hover:bg-white/25 text-white font-bold text-xs flex items-center gap-1.5 transition-colors"
                  >
                    <span className="material-symbols-outlined text-[18px]">print</span>
                    <span>{t.printSlipBtn}</span>
                  </button>
                </div>
              </div>

              {/* Plain Sentence with Range */}
              <div className="space-y-2">
                <h2 className="text-2xl sm:text-4xl font-black leading-tight tracking-tight text-white">
                  "{adviceData?.summary_sentence || ""}"
                </h2>
                <p className="text-sm sm:text-base text-white/80 leading-relaxed max-w-3xl">
                  {adviceData?.full_advice_text || ""}
                </p>
              </div>

              {/* 3 Financial Impact Callout Cards */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
                <div className="bg-white/15 backdrop-blur-md rounded-2xl p-4 flex flex-col justify-between">
                  <span className="text-xs uppercase font-extrabold text-white/80">
                    {t.todayRealization}
                  </span>
                  <div className="flex items-baseline gap-2 mt-2">
                    {(() => {
                      const localUnitPrice =
                        forecastData?.spot_price_today ||
                        whereData?.local_mandi_net_p50 ||
                        previewPrice?.headline_price?.modal_price ||
                        whenData?.price_today ||
                        0;
                      return (
                        <span className="text-2xl sm:text-3xl font-black text-white tabular-nums">
                          {localUnitPrice > 0 ? `₹${Math.round(quantity * localUnitPrice).toLocaleString("en-IN")}` : t.notAvailable}
                        </span>
                      );
                    })()}
                    <span className="text-xs text-white/70">
                      ({quantity} Qtl)
                    </span>
                  </div>
                </div>

                <div className="bg-white text-ink rounded-2xl p-4 shadow-md flex flex-col justify-between">
                  <div className="flex items-center justify-between">
                    <span className="text-xs uppercase font-extrabold text-primary">
                      {t.expectedRealizationWait}
                    </span>
                    <span className="material-symbols-outlined text-primary text-[20px]">
                      trending_up
                    </span>
                  </div>
                  <div className="flex items-baseline gap-2 mt-2">
                    <span className="text-2xl sm:text-3xl font-black text-primary tabular-nums">
                      {whenData?.price_today
                        ? `₹${Math.round(quantity * (whenData.price_today + (whenData.max_expected_gain_per_qtl || 0))).toLocaleString("en-IN")}`
                        : t.notAvailable}
                    </span>
                    {whenData?.price_today && (whenData?.max_expected_gain_per_qtl || 0) > 0 ? (
                      <span className="text-xs font-bold text-primary">
                        (+₹{Math.round(quantity * whenData.max_expected_gain_per_qtl).toLocaleString("en-IN")})
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="bg-white/15 backdrop-blur-md rounded-2xl p-4 flex flex-col justify-between">
                  <span className="text-xs uppercase font-extrabold text-white/80">
                    {t.storageRotAllowance}
                  </span>
                  <div className="flex items-baseline gap-2 mt-2">
                    <span className="text-xl sm:text-2xl font-black text-white tabular-nums">
                      ~2.5% Loss
                    </span>
                    <span className="text-xs text-white/70">
                      {t.rotAllowanceDeducted}
                    </span>
                  </div>
                </div>
              </div>

              {/* Action Buttons: WhatsApp Share & Download */}
              <div className="pt-2 border-t border-white/20 flex items-center justify-between gap-3 flex-wrap">
                <ShareButton
                  onShareWhatsApp={handleShareWhatsApp}
                  onDownloadSummary={handleDownloadSummary}
                  whatsAppLabel={t.shareWhatsAppBtn}
                  downloadLabel={t.downloadSummaryBtn}
                />
              </div>
            </section>

            {/* b. WHERE TO SELL: TOP 3 MANDIS & SEPARATE LOCAL MANDI STRIP */}
            <section aria-label="Where to Sell" className="space-y-5">
              <div className="space-y-1">
                <h3 className="text-xl sm:text-3xl font-black text-ink dark:text-ink-dark">
                  {t.whereToSellTitle}
                </h3>
                <p className="text-sm text-ink-muted dark:text-ink-muted-dark">
                  {t.whereToSellSubtitle}
                </p>
              </div>

              {/* Separate Local Mandi Comparison Strip */}
              <LocalMandiStrip
                mandiName={farmerLocation}
                netP10={whereData?.local_mandi_net_p10 || 0}
                netP50={whereData?.local_mandi_net_p50 || 0}
                language={language}
                title={t.localMandiComparisonTitle}
                desc={t.localMandiComparisonDesc}
                sourceMeasuredLabel={t.sourceMeasured}
              />

              {/* 3 Top Mandi Cards in 3-Column Desktop Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                {(whereData?.ranked_mandis || [])
                  .filter((m) => !m.is_local || (whereData?.ranked_mandis?.length || 0) <= 1)
                  .slice(0, 3)
                  .map((mandiCard, idx) => (
                    <MandiCard
                      key={mandiCard.mandi}
                      card={mandiCard}
                      language={language}
                      quantityQuintals={quantity}
                      isBest={idx === 0}
                      bestOptionBadgeText={t.bestOptionBadge}
                      priceYouMayGetText={t.priceYouMayGet}
                      worstCaseText={t.worstCasePrice}
                      gainVsLocalText={t.gainVsLocal}
                      gainTotalLotText={t.gainTotalLot}
                      costsTakenOffText={t.costsTakenOffTitle}
                      transportCostText={t.transportCost}
                      mandiFeesText={t.mandiFeesCommission}
                      shrinkageText={t.transitShrinkage}
                      sourceAssumptionText={t.sourceAssumption}
                      sourceMeasuredText={t.sourceMeasured}
                      originLabel={farmerCoords ? farmerCoords.label : farmerLocation}
                      isUsingGps={Boolean(farmerCoords)}
                      locatingGps={locatingGps}
                      onUseFarmerLocation={handleUseFarmerLocation}
                      onClearFarmerLocation={handleClearFarmerLocation}
                      onSelectMandi={
                        whereData?.provenance === "real" && !whereData?.is_synthetic
                          ? (target) => {
                              const low = target.toLowerCase();
                              const match = mandis.find(
                                (m) =>
                                  (m.name || "").toLowerCase() === low ||
                                  (m.name_en || "").toLowerCase() === low ||
                                  (m.raw_market_name || "").toLowerCase() === low
                              );
                              const resolvedName = match
                                ? match.name || match.name_en || match.raw_market_name || target
                                : target;
                              fetchAdvice(resolvedName);
                            }
                          : undefined
                      }
                    />
                  ))}
              </div>
            </section>

            {/* c. WHEN TO SELL: HOLD VS SELL TODAY */}
            <section
              aria-label="When to Sell Simulation"
              className="bg-white dark:bg-surface-dark border border-divider dark:border-divider-dark rounded-3xl p-6 sm:p-8 shadow-card space-y-6"
            >
              <div className="space-y-1">
                <h3 className="text-xl sm:text-2xl font-black text-ink dark:text-ink-dark">
                  {t.whenToSellTitle}
                </h3>
                <p className="text-sm text-ink-muted dark:text-ink-muted-dark">
                  {t.whenToSellSubtitle}
                </p>
              </div>

              {/* Hold Decision Ring & Callout */}
              <div className="bg-surface-low dark:bg-surface-low-dark p-5 rounded-2xl border border-divider/60 dark:border-divider-dark flex flex-col sm:flex-row items-center justify-between gap-6">
                <div className="flex items-center gap-4">
                  <div className="relative w-16 h-16 rounded-full border-4 border-primary flex items-center justify-center shrink-0">
                    <span className="text-sm font-black text-primary dark:text-primary-dark tabular-nums">
                      {whenData?.simulation_results?.[0]
                        ? formatPercent(whenData.simulation_results[0].prob_wait_beats_today_pct)
                        : t.notAvailable}
                    </span>
                  </div>
                  <div>
                    <span className="text-xs font-bold uppercase tracking-wider text-ink-muted dark:text-ink-muted-dark block">
                      {t.chanceWaitingPays}
                    </span>
                    <span className="text-xl font-black text-ink dark:text-ink-dark">
                      {!whenData?.price_today
                        ? t.notAvailable
                        : whenData.best_k_days === 0
                        ? t.sellTodayOption
                        : t.waitDaysOption.replace("{days}", String(whenData.best_k_days))}
                    </span>
                  </div>
                </div>

                <div className="text-right">
                  <span className="text-xs text-ink-muted dark:text-ink-muted-dark block">
                    {t.expectedGainWait}
                  </span>
                  <span className="text-2xl font-black text-primary dark:text-primary-dark tabular-nums">
                    {whenData?.price_today
                      ? `+${formatCurrency(whenData.max_expected_gain_per_qtl, false)} / qtl`
                      : t.notAvailable}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-1.5 text-xs text-ink-muted dark:text-ink-muted-dark">
                <span className="material-symbols-outlined text-caution text-[16px]">
                  warning
                </span>
                <span>{t.worstCaseWait}:</span>
                <span className="font-bold text-ink dark:text-ink-dark tabular-nums">
                  {whenData?.simulation_results?.[0]
                    ? `${formatCurrency(whenData.simulation_results[0].worst_case_p10_gain, false)} / qtl`
                    : t.notAvailable}
                </span>
              </div>
            </section>

            {/* d. PRICE OUTLOOK FAN CHART (7, 14, 30 DAYS) or TIER B NOTICE */}
            <section aria-label="Price Outlook Forecast">
              {forecastData?.horizons && forecastData.horizons.length > 0 ? (
                <ChartCard
                  horizons={forecastData.horizons}
                  spotPriceToday={forecastData.spot_price_today}
                  language={language}
                  title={t.chartTitle}
                  subtitle={t.chartSubtitle}
                  axisPriceText={t.axisPrice}
                  axisDaysText={t.axisDays}
                  rangeLegendText={t.rangeLegend}
                  medianLegendText={t.medianLegend}
                />
              ) : (
                <div className="bg-surface-low dark:bg-surface-low-dark border border-divider dark:border-divider-dark rounded-3xl p-6 shadow-sm space-y-3">
                  <div className="flex items-center gap-2.5">
                    <span className="material-symbols-outlined text-[24px] text-primary">schedule</span>
                    <h4 className="font-extrabold text-base text-ink dark:text-ink-dark">
                      {t.tierBBadge}
                    </h4>
                  </div>
                  <p className="text-sm text-ink-muted dark:text-ink-muted-dark leading-relaxed font-medium">
                    {t.forecastNotAvailableNotice}
                  </p>
                </div>
              )}
            </section>

            {/* e. BORROW TOGGLE: E-NWR PLEDGE LOAN VS TRADER ADVANCE */}
            <section
              aria-label="Pledge Credit Comparison"
              className="bg-white dark:bg-surface-dark border border-divider dark:border-divider-dark rounded-3xl p-6 sm:p-8 shadow-card space-y-4"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <h4 className="font-bold text-base sm:text-lg text-ink dark:text-ink-dark">
                    {t.borrowToggleTitle}
                  </h4>
                  <p className="text-xs sm:text-sm text-ink-muted dark:text-ink-muted-dark">
                    {t.borrowToggleDesc}
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={borrowToggle}
                  onClick={() => setBorrowToggle(!borrowToggle)}
                  className={`w-14 h-8 rounded-full transition-colors p-1 flex items-center select-none touch-press ${
                    borrowToggle ? "bg-primary justify-end" : "bg-surface-high dark:bg-surface-high-dark justify-start"
                  }`}
                >
                  <span className="w-6 h-6 rounded-full bg-white shadow-sm block" />
                </button>
              </div>

              {borrowToggle && (
                <div className="p-4 rounded-2xl bg-primary-tint dark:bg-primary/10 border border-primary/20 space-y-2 text-xs sm:text-sm animate-in fade-in duration-fast">
                  <span className="font-bold text-primary dark:text-primary-dark block">
                    ✓ {t.borrowActiveStatus}
                  </span>
                  <p className="text-ink-muted dark:text-ink-muted-dark leading-relaxed">
                    Pledge credit at 7% p.a. reduces emergency distress selling. If you hold produce in accredited cold storage, bank pledge loans can finance your operational needs while waiting for higher mandi prices.
                  </p>
                  <p className="text-caution font-semibold">
                    ⚠️ {t.borrowWarning}
                  </p>
                </div>
              )}
            </section>

            {/* f. NEARBY STORAGE OPTIONS */}
            <section
              aria-label="Nearby Storage Facilities"
              className="bg-white dark:bg-surface-dark border border-divider dark:border-divider-dark rounded-3xl p-6 sm:p-8 shadow-card space-y-4"
            >
              <div className="space-y-1">
                <h3 className="text-xl sm:text-2xl font-black text-ink dark:text-ink-dark">
                  {t.storageNearbyTitle}
                </h3>
                <p className="text-sm text-ink-muted dark:text-ink-muted-dark">
                  {t.storageNearbySubtitle}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {(whenData?.storage_options || []).map((opt) => (
                  <div
                    key={opt.type_key}
                    className="p-4 rounded-2xl bg-surface-low dark:bg-surface-low-dark border border-divider/60 dark:border-divider-dark flex flex-col justify-between space-y-3"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-extrabold text-sm text-ink dark:text-ink-dark">
                          {opt.name}
                        </span>
                        <SourceBadge source="assumption" label={t.sourceAssumption} />
                      </div>
                      <span className="text-xs text-ink-muted dark:text-ink-muted-dark block">
                        {opt.distance_km} km away
                      </span>
                      <div className="text-xs text-ink dark:text-ink-dark font-bold tabular-nums pt-1">
                        {t.costPerDay}: ₹{opt.rental_cost_per_qtl_day}/qtl
                      </div>
                    </div>

                    <a
                      href="tel:18001801551"
                      className="w-full h-10 rounded-xl bg-white dark:bg-surface-dark border border-divider dark:border-divider-dark text-xs font-bold text-ink dark:text-ink-dark flex items-center justify-center gap-1 hover:bg-surface-high transition-colors"
                    >
                      <span className="material-symbols-outlined text-[16px]">call</span>
                      <span>{t.callBtn}</span>
                    </a>
                  </div>
                ))}
              </div>
            </section>

            {/* g. FIELD FEEDBACK PROMPT */}
            <div className="bg-white dark:bg-surface-dark border border-divider dark:border-divider-dark rounded-3xl p-6 text-center space-y-3 shadow-card">
              <span className="text-sm sm:text-base font-bold text-ink dark:text-ink-dark block">
                {t.feedbackPrompt}
              </span>
              {!feedbackGiven ? (
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setFeedbackGiven(true);
                      showToast(t.feedbackThankYou);
                    }}
                    className="w-full sm:w-auto px-6 py-3 rounded-2xl bg-primary-tint dark:bg-primary/20 text-primary dark:text-primary-dark font-bold text-sm flex items-center justify-center gap-1.5 touch-press min-h-[48px]"
                  >
                    <span>👍</span>
                    <span>{t.feedbackHelpful}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFeedbackGiven(true);
                      showToast(t.feedbackThankYou);
                    }}
                    className="w-full sm:w-auto px-6 py-3 rounded-2xl bg-surface-low dark:bg-surface-low-dark text-ink-muted font-bold text-sm flex items-center justify-center gap-1.5 touch-press min-h-[48px]"
                  >
                    <span>👎</span>
                    <span>{t.feedbackNotHelpful}</span>
                  </button>
                </div>
              ) : (
                <p className="text-sm font-bold text-primary dark:text-primary-dark">
                  ✓ {t.feedbackThankYou}
                </p>
              )}
            </div>

            {/* h. FOOTER & HARD RULE: FARMER SOVEREIGNTY */}
            <div className="text-center space-y-2 py-4">
              <div className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl bg-primary-tint dark:bg-primary/20 text-primary dark:text-primary-dark font-bold text-xs sm:text-sm">
                <span className="material-symbols-outlined text-[18px]">verified</span>
                <span>{t.disclaimer}</span>
              </div>
              <p className="text-xs text-ink-muted dark:text-ink-muted-dark">
                Model: {health?.model_version || "1.0.0-lgb-cqr"} • Data sync: {health?.last_data_date || "2026-11-03"}
              </p>
            </div>
          </div>
        )}
      </main>

      {/* Persistent Bottom 4-Tab Navigation */}
      <BottomNav language={language} />

      {/* Settings BottomSheet Modal */}
      <BottomSheet
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        title={t.settingsTitle}
      >
        <div className="space-y-5 text-sm">
          {/* Text Size Control */}
          <div className="space-y-2">
            <span className="font-bold text-ink dark:text-ink-dark block">
              {t.textSizeLabel}
            </span>
            <div className="grid grid-cols-3 gap-2">
              {[
                { size: "normal" as TextSize, label: t.textSizeNormal },
                { size: "large" as TextSize, label: t.textSizeLarge },
                { size: "xlarge" as TextSize, label: t.textSizeXLarge },
              ].map((item) => (
                <button
                  key={item.size}
                  type="button"
                  onClick={() => handleTextSizeChange(item.size)}
                  className={`py-2 px-3 rounded-xl font-bold text-xs transition-colors ${
                    textSize === item.size
                      ? "bg-primary text-white"
                      : "bg-surface-low dark:bg-surface-low-dark text-ink dark:text-ink-dark border border-divider"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {/* Dark Mode Toggle */}
          <div className="flex items-center justify-between pt-2 border-t border-divider/60 dark:border-divider-dark">
            <span className="font-bold text-ink dark:text-ink-dark">
              {t.darkModeLabel}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={darkMode}
              onClick={handleDarkModeToggle}
              className={`w-14 h-8 rounded-full transition-colors p-1 flex items-center select-none ${
                darkMode ? "bg-primary justify-end" : "bg-surface-high justify-start"
              }`}
            >
              <span className="w-6 h-6 rounded-full bg-white shadow-sm block" />
            </button>
          </div>

          {/* Start New Farmer Session Button */}
          <div className="pt-3 border-t border-divider/60 dark:border-divider-dark space-y-1">
            <button
              type="button"
              onClick={handleNewFarmerSession}
              className="w-full min-h-[56px] rounded-2xl bg-surface-low dark:bg-surface-low-dark border border-divider dark:border-divider-dark text-ink dark:text-ink-dark font-bold text-sm flex items-center justify-center gap-2 hover:bg-surface-high transition-colors"
            >
              <span className="material-symbols-outlined text-[20px]">person_add</span>
              <span>{t.startNewFarmerBtn}</span>
            </button>
            <span className="text-[11px] text-ink-muted dark:text-ink-muted-dark block text-center">
              {t.startNewFarmerDesc}
            </span>
          </div>
        </div>
      </BottomSheet>

      {/* Floating Action Toast */}
      <Toast message={toastMessage} visible={toastVisible} />
    </div>
  );
}