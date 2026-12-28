"use client";

import React, { useState, useEffect, useMemo } from "react";
import {
  Sprout,
  Volume2,
  ChevronDown,
  ArrowRight,
  ArrowLeft,
  MapPin,
  ShieldCheck,
  Share2,
  Printer,
  Download,
  Shield,
  ThumbsUp,
  ThumbsDown,
  Mic,
  UserPlus,
  Edit3,
  BarChart3,
  BookOpen,
  MessageSquare,
  Scale,
  CheckCircle,
  AlertTriangle,
  Search,
  Check,
  Sun,
  CloudRain,
  Snowflake,
  PieChart,
  Trash2,
} from "lucide-react";
import { getCropIconComponent, OnionIcon } from "./ui/Icons";
import { speakText, stopSpeech } from "../lib/tts";
import { CropAreaOverview } from "./CropAreaOverview";
import {
  Language,
  AreaSummaryResponse,
  SupplyPriceOutlookResponse,
  OfficerReviewResponse,
} from "../types/api";
import { translations } from "../i18n/translations";
import {
  submitAreaReport,
  getAreaSummary,
  getSupplyPriceOutlook,
  getOfficerReview,
  getCrops,
  getMyAreaReports,
  deleteAreaReport,
  MyAreaReportItem,
} from "../lib/api";
import {
  fetchPostOfficesByName,
  fetchVillagesByPincode,
  fetchPincodeFullVillages,
  IndiaPostOffice,
} from "../lib/indiaPost";
import masterCropsData from "../data/masterCrops.json";
import karnatakaLocationsData from "../data/karnatakaLocations.json";

export interface CropAreaViewProps {
  language: Language;
  onLanguageChange?: (lang: Language) => void;
  onBackToAdvisor?: () => void;
  isStandalone?: boolean;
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

const POPULAR_CROP_NAMES = [
  "Onion",
  "Tomato",
  "Potato",
  "Maize",
  "Ragi (Finger Millet)",
  "Paddy(Dhan)(Common)",
  "Groundnut",
  "Cotton",
  "Dry Chillies",
  "Banana",
  "Coconut",
  "Arecanut",
];

const SEASON_CARDS = [
  {
    id: "Kharif",
    en: "Kharif (Monsoon)",
    kn: "ಮುಂಗಾರು (ಜೂನ್ – ಅಕ್ಟೋಬರ್)",
    hi: "खरीफ (जून – अक्टूबर)",
    monthsEn: "Jun – Oct",
    icon: CloudRain,
  },
  {
    id: "Rabi",
    en: "Rabi (Winter)",
    kn: "ಹಿಂಗಾರು (ನವೆಂಬರ್ – ಫೆಬ್ರವರಿ)",
    hi: "रबी (नवंबर – फरवरी)",
    monthsEn: "Nov – Feb",
    icon: Snowflake,
  },
  {
    id: "Late Kharif",
    en: "Summer / Late Kharif",
    kn: "ಬೇಸಿಗೆ / ತಡ ಮುಂಗಾರು",
    hi: "गर्मी / जायद (मार्च – मई)",
    monthsEn: "Mar – May",
    icon: Sun,
  },
];

export const CropAreaView: React.FC<CropAreaViewProps> = ({
  language,
  onLanguageChange,
  onBackToAdvisor,
}) => {
  const t = translations[language];

  const [activeScreen, setActiveScreen] = useState<
    "entry" | "results" | "overview" | "officer" | "methodology" | "feedback"
  >("entry");

  // 3-step farmer-friendly form state
  const [formStep, setFormStep] = useState<1 | 2 | 3>(1);
  const [selectedCrop, setSelectedCrop] = useState<string>("Onion");
  const [cropSearch, setCropSearch] = useState<string>("");
  const [cropCategory, setCropCategory] = useState<string>("all");

  const [district, setDistrict] = useState<string>("Mysuru");
  const [taluk, setTaluk] = useState<string>("Mysuru");
  const [postOfficeQuery, setPostOfficeQuery] = useState<string>("");
  const [postOptions, setPostOptions] = useState<IndiaPostOffice[]>([]);
  const [selectedPost, setSelectedPost] = useState<IndiaPostOffice | null>(null);
  const [postVillages, setPostVillages] = useState<IndiaPostOffice[]>([]);
  const [surroundingVillages, setSurroundingVillages] = useState<string[]>([]);
  const [loadingPosts, setLoadingPosts] = useState<boolean>(false);
  const [loadingVillages, setLoadingVillages] = useState<boolean>(false);
  const [postError, setPostError] = useState<string | null>(null);
  const [village, setVillage] = useState<string>("");
  const [season, setSeason] = useState<string>("Kharif");
  const [year, setYear] = useState<string>("2024-25");
  const [acres, setAcres] = useState<number>(5);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Results state
  const [hasResults, setHasResults] = useState(false);
  const [areaSummary, setAreaSummary] = useState<AreaSummaryResponse | null>(null);
  const [priceOutlook, setPriceOutlook] = useState<SupplyPriceOutlookResponse | null>(null);
  const [officerData, setOfficerData] = useState<OfficerReviewResponse | null>(null);
  const [officerLoading, setOfficerLoading] = useState<boolean>(false);
  const [officerError, setOfficerError] = useState<string | null>(null);
  const [officerScope, setOfficerScope] = useState<"all" | "selection">("all");

  // Only crops with verified price data available in Karnataka
  const [availableCrops, setAvailableCrops] = useState<MasterCrop[]>(ALL_CROPS);

  useEffect(() => {
    let cancelled = false;
    getCrops()
      .then((apiCrops) => {
        if (cancelled || !Array.isArray(apiCrops) || apiCrops.length === 0) return;
        const mapped: MasterCrop[] = apiCrops.map((c) => {
          const nameEn = c.name_en || c.name || c.crop_id || "";
          const localMatch = ALL_CROPS.find(
            (m) => m.name_en.toLowerCase() === nameEn.toLowerCase()
          );
          return {
            crop_id: c.crop_id || localMatch?.crop_id || nameEn.toLowerCase(),
            name_en: nameEn,
            name_kn: c.name_kn || localMatch?.name_kn || nameEn,
            name_hi: c.name_hi || localMatch?.name_hi || nameEn,
            category: c.category || localMatch?.category || "other",
            unit: c.unit || localMatch?.unit || "Quintal",
          };
        });
        setAvailableCrops(mapped);
        setSelectedCrop((prev) => {
          if (mapped.some((m) => m.name_en.toLowerCase() === prev.toLowerCase())) {
            return prev;
          }
          const onion = mapped.find((m) => m.name_en.toLowerCase() === "onion");
          return onion ? onion.name_en : mapped[0].name_en;
        });
      })
      .catch(() => {
        // Keep fallback masterCropsData if offline
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // UI helpers
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [myReports, setMyReports] = useState<MyAreaReportItem[]>([]);
  const [deletingReportId, setDeletingReportId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [feedbackVote, setFeedbackVote] = useState<"helpful" | "not-helpful" | null>(null);
  const [isDuplicateDetected, setIsDuplicateDetected] = useState(false);

  // Derived location helpers
  const currentDistrictObj = useMemo(
    () => ALL_LOCATIONS.find((d) => d.name_en === district) || ALL_LOCATIONS[0],
    [district]
  );

  const availableTaluks = useMemo(
    () => currentDistrictObj?.taluks || [],
    [currentDistrictObj]
  );

  const currentTalukObj = useMemo(
    () => availableTaluks.find((tk) => tk.name_en === taluk) || availableTaluks[0],
    [availableTaluks, taluk]
  );

  const availableVillages = useMemo(
    () => currentTalukObj?.villages || [],
    [currentTalukObj]
  );

  // Auto-load Post Offices / PIN codes when district or taluk changes
  useEffect(() => {
    if (!taluk) {
      setPostOptions([]);
      setSelectedPost(null);
      setPostVillages([]);
      return;
    }
    let cancelled = false;
    setLoadingPosts(true);
    setPostError(null);
    setSelectedPost(null);
    setPostVillages([]);

    const seedNames = [taluk, ...availableVillages];
    Promise.all(seedNames.map((n) => fetchPostOfficesByName(n, district).catch(() => [])))
      .then(async (batches) => {
        if (cancelled) return;
        const uniquePins = new Set<string>();
        const keyMap = new Map<string, IndiaPostOffice>();
        for (const list of batches) {
          for (const po of list) {
            uniquePins.add(po.pincode);
            keyMap.set(`${po.name.toLowerCase()}|${po.pincode}`, po);
          }
        }
        // Expand every discovered PIN code to pull ALL sub/branch post offices in the taluk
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
        // Auto-select post office matching taluk name if found
        const exactMatch =
          deduped.find((po) => po.name.toLowerCase() === taluk.toLowerCase()) ||
          deduped[0] ||
          null;
        if (exactMatch) {
          setSelectedPost(exactMatch);
        }
      })
      .catch(() => {
        if (!cancelled) setPostError("Could not load post offices right now.");
      })
      .finally(() => {
        if (!cancelled) setLoadingPosts(false);
      });

    return () => {
      cancelled = true;
    };
  }, [district, taluk, availableVillages]);

  // Load ALL post-office hubs AND surrounding villages under the selected Post / PIN code
  useEffect(() => {
    if (!selectedPost?.pincode) {
      setPostVillages([]);
      setSurroundingVillages([]);
      return;
    }
    let cancelled = false;
    setLoadingVillages(true);
    fetchPincodeFullVillages(selectedPost.pincode)
      .then((full) => {
        if (!cancelled) {
          setPostVillages(full.postOfficeHubs);
          setSurroundingVillages(full.surroundingVillages);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPostVillages([]);
          setSurroundingVillages([]);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingVillages(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedPost]);

  const handleSearchPost = async () => {
    const q = postOfficeQuery.trim();
    if (q.length < 2) return;
    setLoadingPosts(true);
    setPostError(null);
    try {
      const results = await fetchPostOfficesByName(q, district);
      if (results.length === 0) {
        setPostError(
          language === "kn"
            ? `"${q}" ಗೆ ಯಾವುದೇ ಪೋಸ್ಟ್ ಆಫೀಸ್ ಕಂಡುಬಂದಿಲ್ಲ`
            : language === "hi"
            ? `"${q}" के लिए कोई डाकघर नहीं मिला`
            : `No Karnataka post office found for "${q}".`
        );
      } else {
        setPostOptions((prev) => {
          const map = new Map<string, IndiaPostOffice>();
          [...results, ...prev].forEach((p) => {
            const k = `${p.name.toLowerCase()}|${p.pincode}`;
            if (!map.has(k)) map.set(k, p);
          });
          return Array.from(map.values()).sort(
            (a, b) => a.name.localeCompare(b.name) || a.pincode.localeCompare(b.pincode)
          );
        });
        setSelectedPost(results[0]);
      }
    } catch {
      setPostError("Could not reach India Post service. Please try again.");
    } finally {
      setLoadingPosts(false);
    }
  };

  // Combined villages list: all villages under selected Post first, fallback to taluk list
  const displayedVillageNames = useMemo(() => {
    if (postVillages.length > 0) {
      return postVillages.map((v) => v.name);
    }
    return availableVillages;
  }, [postVillages, availableVillages]);

  // Keep taluk valid when district changes
  const handleDistrictChange = (newDist: string) => {
    setDistrict(newDist);
    const distObj = ALL_LOCATIONS.find((d) => d.name_en === newDist);
    if (distObj && distObj.taluks.length > 0) {
      setTaluk(distObj.taluks[0].name_en);
    } else {
      setTaluk("");
    }
    setPostOfficeQuery("");
    setSelectedPost(null);
    setPostVillages([]);
    setVillage("");
  };

  const handleTalukChange = (newTaluk: string) => {
    setTaluk(newTaluk);
    setPostOfficeQuery("");
    setSelectedPost(null);
    setPostVillages([]);
    setVillage("");
  };

  // Localized name helpers
  const getCropLabel = (c: MasterCrop) => {
    if (language === "kn") return c.name_kn || c.name_en;
    if (language === "hi") return c.name_hi || c.name_en;
    return c.name_en;
  };

  const selectedCropObj = useMemo(
    () =>
      availableCrops.find((c) => c.name_en.toLowerCase() === selectedCrop.toLowerCase()) || {
        crop_id: selectedCrop.toLowerCase(),
        name_en: selectedCrop,
        name_kn: selectedCrop,
        name_hi: selectedCrop,
        category: "other",
        unit: "Quintal",
      },
    [availableCrops, selectedCrop]
  );

  const getDistrictLabel = (d: DistrictLocation) => {
    if (language === "kn") return `${d.name_kn} (${d.name_en})`;
    if (language === "hi") return `${d.name_hi} (${d.name_en})`;
    return d.name_en;
  };

  const getTalukLabel = (tk: TalukEntry) => {
    if (language === "kn") return `${tk.name_kn} (${tk.name_en})`;
    if (language === "hi") return `${tk.name_hi} (${tk.name_en})`;
    return tk.name_en;
  };

  // Filtered crops
  const filteredCrops = useMemo(() => {
    const q = cropSearch.trim().toLowerCase();
    return availableCrops.filter((c) => {
      const catMatch =
        cropCategory === "all" || c.category.toLowerCase() === cropCategory.toLowerCase();
      if (!catMatch) return false;
      if (!q) return true;
      return (
        c.name_en.toLowerCase().includes(q) ||
        (c.name_kn && c.name_kn.toLowerCase().includes(q)) ||
        (c.name_hi && c.name_hi.toLowerCase().includes(q))
      );
    });
  }, [availableCrops, cropSearch, cropCategory]);

  const popularCrops = useMemo(() => {
    return availableCrops.filter((c) =>
      POPULAR_CROP_NAMES.some((p) => c.name_en.toLowerCase() === p.toLowerCase())
    );
  }, [availableCrops]);

  const getDeviceId = (): string => {
    if (typeof window === "undefined") return "server_device";
    let devId = localStorage.getItem("fsa_device_id");
    if (!devId) {
      devId =
        "dev_" +
        Math.random().toString(36).substring(2, 12) +
        Date.now().toString(36);
      localStorage.setItem("fsa_device_id", devId);
    }
    return devId;
  };

  const hectaresValue = (acres * 0.404686).toFixed(2);
  const guntaValue = (acres * 40).toLocaleString("en-IN");

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3500);
  };

  useEffect(() => {
    loadAreaAndOutlook(district, season, year, selectedCrop, taluk, village, false);
  }, [district, season, year, selectedCrop, taluk]);

  useEffect(() => {
    if (officerScope === "all") {
      loadOfficerData("all", "all", "");
    } else {
      loadOfficerData(district, selectedCrop, taluk);
    }
  }, [officerScope, district, selectedCrop, taluk, activeScreen]);

  const loadAreaAndOutlook = async (
    dist: string,
    seas: string,
    yr: string,
    crp: string,
    tlk?: string,
    vlg?: string,
    autoSwitchToResults: boolean = false
  ) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [sum, out] = await Promise.all([
        getAreaSummary(dist, seas, yr, crp, tlk, vlg),
        getSupplyPriceOutlook(dist, seas, yr, crp, tlk, vlg),
      ]);
      setAreaSummary(sum);
      setPriceOutlook(out);
      if (autoSwitchToResults) {
        setHasResults(true);
        setActiveScreen("results");
      }
    } catch (err: any) {
      console.error("Failed to load crop area outlook:", err);
      setErrorMsg(err.message || "Failed to load area summary");
    } finally {
      setLoading(false);
    }
  };

  const loadOfficerData = async (dist: string, crp?: string, tlk?: string) => {
    setOfficerLoading(true);
    setOfficerError(null);
    try {
      const data = await getOfficerReview(dist, 50, crp, tlk);
      setOfficerData(data);
    } catch (e: any) {
      console.warn("Officer data fetch notice:", e);
      setOfficerError(e?.message || "Failed to load officer review submissions.");
    } finally {
      setOfficerLoading(false);
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (acres <= 0) {
      setErrorMsg(
        language === "kn"
          ? "ದಯವಿಟ್ಟು 0 ಕ್ಕಿಂತ ಹೆಚ್ಚಿನ ಎಕರೆ ನಮೂದಿಸಿ"
          : language === "hi"
          ? "कृपया 0 से अधिक एकड़ दर्ज करें"
          : "Please enter acres greater than 0"
      );
      return;
    }
    if (acres > 500) {
      setErrorMsg(
        language === "kn"
          ? "ಒಂದೇ ಹಿಡುವಳಿಗೆ 500 ಎಕರೆಗಿಂತ ಹೆಚ್ಚು ನಮೂದಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ"
          : language === "hi"
          ? "एक जोत के लिए 500 एकड़ से अधिक दर्ज नहीं कर सकते"
          : "Acreage cannot exceed 500 acres for a single holding"
      );
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    try {
      const devId = getDeviceId();
      const payload = {
        crop: selectedCrop,
        district,
        taluk,
        village,
        season,
        year,
        acres,
        device_id: devId,
      };
      let res;
      let lastErr: any;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          res = await submitAreaReport(payload);
          break;
        } catch (err: any) {
          lastErr = err;
          const isNetworkErr =
            err instanceof TypeError ||
            String(err?.message || "").toLowerCase().includes("failed to fetch");
          if (isNetworkErr && attempt < 2) {
            await new Promise((r) => setTimeout(r, 2500));
            continue;
          }
          if (isNetworkErr) {
            throw new Error(
              language === "kn"
                ? "ಸರ್ವರ್ ಸಂಪರ್ಕಿಸಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಇಂಟರ್ನೆಟ್ ಸಂಪರ್ಕ ಪರಿಶೀಲಿಸಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ."
                : language === "hi"
                ? "सर्वर से कनेक्ट नहीं हो सका। कृपया अपना इंटरनेट जांचें और पुनः प्रयास करें।"
                : "Could not reach the server. Please check your connection or try again in a few seconds."
            );
          }
          throw err;
        }
      }
      if (!res) throw lastErr || new Error("Could not submit report.");

      if (res.action === "updated") {
        setIsDuplicateDetected(true);
      }

      await loadAreaAndOutlook(district, season, year, selectedCrop, taluk, village, true);
      await (officerScope === "all"
        ? loadOfficerData("all", "all", "")
        : loadOfficerData(district, selectedCrop, taluk));
      await loadMyReports();
      showToast(
        language === "kn"
          ? "ನಿಮ್ಮ ಬೆಳೆ ವರದಿ ಯಶಸ್ವಿಯಾಗಿ ದಾಖಲಾಗಿದೆ!"
          : language === "hi"
          ? "आपकी फसल की जानकारी दर्ज हो गई!"
          : "Your crop area report is saved!"
      );
    } catch (err: any) {
      setErrorMsg(err.message || "Could not submit report.");
    } finally {
      setLoading(false);
    }
  };

  const loadMyReports = async () => {
    try {
      const devId = getDeviceId();
      const rows = await getMyAreaReports(devId);
      setMyReports(rows);
    } catch {
      // ignore if offline
    }
  };

  useEffect(() => {
    loadMyReports();
  }, []);

  const handleDeleteMyReport = async (reportId: number) => {
    setDeletingReportId(reportId);
    setErrorMsg(null);
    // Optimistic UI: remove immediately and roll back if the server request fails
    const previousReports = myReports;
    setMyReports((prev) => prev.filter((r) => r.id !== reportId));
    setConfirmDeleteId(null);
    try {
      const devId = getDeviceId();
      await deleteAreaReport(reportId, devId);
      await loadMyReports();
      await loadAreaAndOutlook(district, season, year, selectedCrop, taluk, village, false);
      await (officerScope === "all"
        ? loadOfficerData("all", "all", "")
        : loadOfficerData(district, selectedCrop, taluk));
      showToast(
        language === "kn"
          ? "ನಿಮ್ಮ ವರದಿಯನ್ನು ಅಳಿಸಲಾಗಿದೆ."
          : language === "hi"
          ? "आपकी प्रविष्टि हटा दी गई है।"
          : "Your report has been deleted."
      );
    } catch (err: any) {
      setMyReports(previousReports);
      setErrorMsg(err?.message || "Could not delete report.");
    } finally {
      setDeletingReportId(null);
    }
  };

  const currentUserReport = useMemo(() => {
    const cropL = selectedCrop.toLowerCase();
    const distL = district.toLowerCase();
    const talukL = taluk.toLowerCase();
    const villageL = village.toLowerCase();
    const seasonL = season.toLowerCase();
    const yearStr = String(year);
    return (
      myReports.find(
        (r) =>
          r.crop.toLowerCase() === cropL &&
          r.district.toLowerCase() === distL &&
          r.taluk.toLowerCase() === talukL &&
          r.village.toLowerCase() === villageL &&
          r.season.toLowerCase() === seasonL &&
          String(r.year) === yearStr
      ) || null
    );
  }, [myReports, selectedCrop, district, taluk, village, season, year]);

  useEffect(() => {
    return () => stopSpeech();
  }, []);

  const handleReadAloud = (textToRead: string) => {
    if (isSpeaking) {
      stopSpeech();
      setIsSpeaking(false);
      return;
    }
    void speakText({
      text: textToRead,
      language,
      onStart: () => setIsSpeaking(true),
      onEnd: () => setIsSpeaking(false),
      onError: () => setIsSpeaking(false),
    });
  };

  const handleWhatsAppShare = () => {
    if (typeof window === "undefined") return;
    const url = window.location.href;
    const place = [village, taluk, district].filter(Boolean).join(", ");
    const summaryText =
      priceOutlook?.supply_summary_sentence ||
      `${getCropLabel(selectedCropObj)} in ${place} (${season})`;
    const shareText = `*Farmer Sell Advisor - Crop Area & Price Outlook*\n\n${summaryText}\n\nCheck live projections: ${url}`;
    if (navigator.clipboard) {
      navigator.clipboard.writeText(shareText);
      showToast(
        language === "kn"
          ? "ವಾಟ್ಸಾಪ್ ಸಂದೇಶ ಕಾಪಿ ಮಾಡಲಾಗಿದೆ!"
          : language === "hi"
          ? "व्हाट्सएप संदेश कॉपी हो गया!"
          : "Summary copied for WhatsApp!"
      );
    }
    window.open(`https://api.whatsapp.com/send?text=${encodeURIComponent(shareText)}`, "_blank");
  };

  const handleExportCsv = () => {
    if (!officerData || !officerData.submissions) return;
    const headers = [
      "Device_Hash",
      "Crop",
      "District",
      "Taluk",
      "Village",
      "Acres",
      "Hectares",
      "Season",
      "Year",
      "Is_Anomaly",
      "Created_At",
    ];
    const rows = officerData.submissions.map((s) => [
      s.device_hash,
      s.crop || "Onion",
      s.district,
      s.taluk || "",
      s.village || "",
      s.acres,
      s.hectares,
      s.season,
      s.year,
      s.is_anomaly ? "YES" : "NO",
      s.created_at,
    ]);
    const escapeCsvCell = (val: unknown): string => {
      let s = String(val ?? "");
      // Neutralize spreadsheet formula injection (CSV Injection)
      if (/^[=+\-@\t\r]/.test(s)) {
        s = `'${s}`;
      }
      return `"${s.replace(/"/g, '""')}"`;
    };
    const csvContent = [
      headers.map(escapeCsvCell).join(","),
      ...rows.map((r) => r.map(escapeCsvCell).join(",")),
    ].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute(
      "download",
      `crop_area_${selectedCrop.replace(/[^a-zA-Z0-9_-]/g, "_")}_${district.replace(/[^a-zA-Z0-9_-]/g, "_")}_${season.replace(/[^a-zA-Z0-9_-]/g, "_")}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast("CSV exported!");
  };

  const handleResetKiosk = () => {
    setSelectedCrop("Onion");
    setCropSearch("");
    setCropCategory("all");
    setDistrict("Mysuru");
    setTaluk("Mysuru");
    setVillage("");
    setSeason("Kharif");
    setYear("2024-25");
    setAcres(5);
    setFormStep(1);
    setErrorMsg(null);
    setIsDuplicateDetected(false);
    setActiveScreen("entry");
    showToast(
      language === "kn"
        ? "ಹೊಸ ರೈತರ ನಮೂದು ಆರಂಭವಾಗಿದೆ."
        : language === "hi"
        ? "नए किसान का सत्र शुरू हुआ।"
        : "New farmer session started."
    );
  };

  const CropIcon = getCropIconComponent(selectedCrop, selectedCropObj.category);
  const placeLabel = [village, taluk, district].filter(Boolean).join(" • ");

  return (
    <div
      data-testid="crop-area-view"
      className="w-full bg-fsa-cream dark:bg-fsa-creamDark text-fsa-textMainLight dark:text-fsa-textMainDark font-sans min-h-screen flex flex-col selection:bg-fsa-greenLight selection:text-fsa-green antialiased"
    >
      {/* PERSISTENT TOP APP BAR */}
      <header className="bg-white dark:bg-fsa-surfaceDark border-b border-fsa-borderLight dark:border-fsa-borderDark sticky top-0 z-40 px-4 sm:px-6 py-3 shadow-xs">
        <div className="max-w-[1440px] mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setActiveScreen("entry")}
              className="flex items-center gap-3 text-left group focus:ring-2 focus:ring-fsa-green rounded-xl p-1"
            >
              <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-fsa-green flex items-center justify-center text-white shadow-md group-hover:scale-105 transition-transform">
                <Sprout className="w-5 h-5 sm:w-6 sm:h-6" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-extrabold text-base sm:text-xl tracking-tight text-fsa-textMainLight dark:text-fsa-textMainDark">
                    {t.appName}
                  </span>
                  <span className="bg-fsa-greenLight dark:bg-fsa-greenDark text-fsa-green dark:text-emerald-300 text-[11px] sm:text-xs px-2 py-0.5 rounded-full font-bold uppercase tracking-wider">
                    Karnataka
                  </span>
                </div>
                <p className="text-[11px] sm:text-xs text-fsa-textMutedLight dark:text-fsa-textMutedDark font-medium">
                  {language === "kn"
                    ? "ಎಲ್ಲಾ ಬೆಳೆಗಳು • ಎಲ್ಲಾ ಜಿಲ್ಲೆ, ತಾಲ್ಲೂಕು ಮತ್ತು ಗ್ರಾಮಗಳು"
                    : language === "hi"
                    ? "सभी फसलें • सभी जिले, तालुका और गाँव"
                    : "All Crops • All Districts, Taluks & Villages"}
                </p>
              </div>
            </button>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {onBackToAdvisor && (
              <button
                type="button"
                onClick={onBackToAdvisor}
                className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-stone-300 dark:border-stone-700 text-xs font-bold text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
              >
                <OnionIcon size={16} />
                <span>{t.tabAdvice}</span>
              </button>
            )}

            {onLanguageChange && (
              <div className="flex items-center bg-stone-100 dark:bg-stone-800 p-1 rounded-xl border border-fsa-borderLight dark:border-fsa-borderDark text-xs font-semibold">
                {(["en", "kn", "hi"] as Language[]).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => onLanguageChange(lang)}
                    className={`px-2.5 py-1 rounded-lg transition-all ${
                      language === lang
                        ? "bg-white dark:bg-stone-700 shadow-xs text-fsa-green dark:text-emerald-400 font-bold"
                        : "text-stone-600 dark:text-stone-300 hover:text-fsa-green"
                    }`}
                  >
                    {lang === "en" ? "English" : lang === "kn" ? "ಕನ್ನಡ" : "हिन्दी"}
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={handleResetKiosk}
              className="flex items-center gap-1.5 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 px-3 py-1.5 sm:px-3.5 sm:py-2 rounded-xl text-xs sm:text-sm font-bold transition-all shadow-xs"
            >
              <UserPlus className="w-4 h-4 text-amber-700 dark:text-amber-400" />
              <span className="hidden sm:inline">{t.startNewFarmer}</span>
            </button>
          </div>
        </div>
      </header>

      {/* MAIN WORKSPACE */}
      <div className="flex-1 max-w-[1440px] w-full mx-auto flex flex-col md:flex-row">
        {/* LEFT SIDEBAR NAVIGATION */}
        <aside className="w-full md:w-64 bg-white/70 dark:bg-fsa-surfaceDark/70 backdrop-blur-md border-r border-fsa-borderLight dark:border-fsa-borderDark p-4 flex flex-col justify-between shrink-0">
          <div className="space-y-4">
            <nav className="flex md:flex-col gap-1.5 overflow-x-auto pb-1 md:pb-0">
              <button
                type="button"
                onClick={() => setActiveScreen("entry")}
                id="nav-btn-entry"
                className={`flex items-center gap-2.5 px-3.5 py-3 rounded-xl font-bold text-sm text-left whitespace-nowrap transition-all ${
                  activeScreen === "entry"
                    ? "bg-fsa-green text-white shadow-sm"
                    : "text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800"
                }`}
              >
                <Edit3 className="w-4 h-4 shrink-0" />
                <span>{t.navEntry}</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveScreen("results")}
                id="nav-btn-results"
                className={`flex items-center gap-2.5 px-3.5 py-3 rounded-xl font-semibold text-sm text-left whitespace-nowrap transition-all ${
                  activeScreen === "results"
                    ? "bg-fsa-green text-white shadow-sm"
                    : "text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800"
                }`}
              >
                <BarChart3 className="w-4 h-4 shrink-0" />
                <span>{t.navResults}</span>
                {hasResults && (
                  <span className="ml-auto bg-emerald-100 text-emerald-800 text-[10px] font-extrabold px-1.5 py-0.5 rounded-md">
                    LIVE
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setActiveScreen("overview")}
                id="nav-btn-overview"
                className={`flex items-center gap-2.5 px-3.5 py-3 rounded-xl font-semibold text-sm text-left whitespace-nowrap transition-all ${
                  activeScreen === "overview"
                    ? "bg-fsa-green text-white shadow-sm"
                    : "text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800"
                }`}
              >
                <PieChart className="w-4 h-4 shrink-0" />
                <span>{t.tabCropAreaOverview}</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveScreen("officer")}
                id="nav-btn-officer"
                className={`flex items-center gap-2.5 px-3.5 py-3 rounded-xl font-semibold text-sm text-left whitespace-nowrap transition-all ${
                  activeScreen === "officer"
                    ? "bg-fsa-green text-white shadow-sm"
                    : "text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800"
                }`}
              >
                <ShieldCheck className="w-4 h-4 text-fsa-reported shrink-0" />
                <span>{t.navOfficer}</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveScreen("methodology")}
                id="nav-btn-methodology"
                className={`flex items-center gap-2.5 px-3.5 py-3 rounded-xl font-semibold text-sm text-left whitespace-nowrap transition-all ${
                  activeScreen === "methodology"
                    ? "bg-fsa-green text-white shadow-sm"
                    : "text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800"
                }`}
              >
                <BookOpen className="w-4 h-4 shrink-0" />
                <span>{t.navSources}</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveScreen("feedback")}
                id="nav-btn-feedback"
                className={`flex items-center gap-2.5 px-3.5 py-3 rounded-xl font-semibold text-sm text-left whitespace-nowrap transition-all ${
                  activeScreen === "feedback"
                    ? "bg-fsa-green text-white shadow-sm"
                    : "text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800"
                }`}
              >
                <MessageSquare className="w-4 h-4 shrink-0" />
                <span>{t.navFeedback}</span>
              </button>
            </nav>

            {/* Quick Summary of Current Selection */}
            <div className="hidden md:block p-3.5 bg-emerald-50/70 dark:bg-emerald-950/30 rounded-2xl border border-emerald-200 dark:border-emerald-900 space-y-2 text-xs">
              <div className="font-extrabold text-emerald-900 dark:text-emerald-200 uppercase tracking-wider text-[11px]">
                {language === "kn"
                  ? "ನಿಮ್ಮ ಆಯ್ಕೆ"
                  : language === "hi"
                  ? "आपकी पसंद"
                  : "Your Selection"}
              </div>
              <div className="flex items-center gap-2 font-bold text-stone-800 dark:text-stone-100">
                <CropIcon size={18} className="text-fsa-green shrink-0" />
                <span>{getCropLabel(selectedCropObj)}</span>
              </div>
              <div className="text-stone-600 dark:text-stone-300 font-medium">
                📍 {placeLabel}
              </div>
              <div className="text-stone-600 dark:text-stone-300 font-medium">
                🌾 {acres} {t.acresLabel} • {season}
              </div>
            </div>
          </div>

          <div className="hidden md:block pt-4 border-t border-fsa-borderLight dark:border-fsa-borderDark text-xs text-fsa-textMutedLight dark:text-fsa-textMutedDark">
            <p className="font-semibold text-stone-800 dark:text-stone-200">
              {language === "kn"
                ? "ರೈತ ಸಹಾಯಕ ಮೋಡ್"
                : language === "hi"
                ? "किसान सहायक मोड"
                : "Farmer-Friendly Mode"}
            </p>
            <p className="text-[11px] mt-0.5">{t.kioskAssistedNote}</p>
          </div>
        </aside>

        {/* MAIN INTERACTIVE CANVAS */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 overflow-y-auto">
          {/* =============================================================== */}
          {/* SCREEN 1: SIMPLE 3-STEP FARMER ENTRY                            */}
          {/* =============================================================== */}
          {activeScreen === "entry" && (
            <section id="screen-entry" className="space-y-6">
              {/* Screen Header & Read Aloud */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-fsa-textMainLight dark:text-fsa-textMainDark">
                    {language === "kn"
                      ? "ನಿಮ್ಮ ಬೆಳೆ ಮತ್ತು ಭೂಮಿ ವಿಸ್ತೀರ್ಣ ತಿಳಿಸಿ"
                      : language === "hi"
                      ? "अपनी फसल और रकबे की जानकारी दें"
                      : "Tell Us Your Crop & Farm Area"}
                  </h1>
                  <p className="text-fsa-textMutedLight dark:text-fsa-textMutedDark text-sm sm:text-base mt-1 font-medium">
                    {language === "kn"
                      ? "3 ಸರಳ ಹಂತಗಳಲ್ಲಿ ನಿಮ್ಮ ಊರಿನ ಬೆಳೆ ಸ್ಥಿತಿ ಮತ್ತು ಬೆಲೆ ಅಂದಾಜು ನೋಡಿ."
                      : language === "hi"
                      ? "3 आसान चरणों में अपने क्षेत्र की फसल स्थिति और भाव का अनुमान देखें।"
                      : "Check local sowing trends and price outlook in 3 easy steps."}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    handleReadAloud(
                      language === "kn"
                        ? "ಮೊದಲು ನಿಮ್ಮ ಬೆಳೆಯನ್ನು ಆರಿಸಿ, ನಂತರ ಜಿಲ್ಲೆ, ತಾಲ್ಲೂಕು ಮತ್ತು ಗ್ರಾಮವನ್ನು ಆರಿಸಿ, ಕೊನೆಗೆ ಎಷ್ಟು ಎಕರೆ ಬಿತ್ತನೆ ಮಾಡಿದ್ದೀರಿ ಎಂದು ನಮೂದಿಸಿ."
                        : language === "hi"
                        ? "पहले अपनी फसल चुनें, फिर अपना जिला, तालुका और गाँव चुनें, और फिर अपनी जमीन के एकड़ दर्ज करें।"
                        : "First choose your crop, then select your district, taluk, and village, and finally enter your acres."
                    )
                  }
                  className="self-start sm:self-auto flex items-center gap-2 px-4 py-2.5 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 font-bold text-xs sm:text-sm hover:bg-emerald-100 transition-colors shadow-xs"
                >
                  <Volume2 className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-600 dark:text-emerald-400" />
                  <span>{t.readAloud}</span>
                </button>
              </div>

              {/* 3-Step Visual Progress Bar */}
              <div className="grid grid-cols-3 gap-2 sm:gap-4 max-w-2xl">
                {[
                  {
                    step: 1 as const,
                    en: "1. Crop",
                    kn: "1. ಬೆಳೆ",
                    hi: "1. फसल",
                  },
                  {
                    step: 2 as const,
                    en: "2. Village & Season",
                    kn: "2. ಊರು ಮತ್ತು ಹಂಗಾಮು",
                    hi: "2. गाँव और मौसम",
                  },
                  {
                    step: 3 as const,
                    en: "3. Acres",
                    kn: "3. ಎಕರೆ",
                    hi: "3. एकड़",
                  },
                ].map((item) => (
                  <button
                    key={item.step}
                    type="button"
                    onClick={() => setFormStep(item.step)}
                    className={`p-2.5 sm:p-3 rounded-2xl border-2 text-xs sm:text-sm font-extrabold text-center transition-all ${
                      formStep === item.step
                        ? "border-fsa-green bg-fsa-green text-white shadow-sm"
                        : formStep > item.step
                        ? "border-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300"
                        : "border-stone-200 dark:border-stone-700 bg-white dark:bg-fsa-surfaceDark text-stone-500"
                    }`}
                  >
                    {language === "kn"
                      ? item.kn
                      : language === "hi"
                      ? item.hi
                      : item.en}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                {/* LEFT FORM CARD (6 cols) */}
                <form
                  onSubmit={handleSubmit}
                  className="lg:col-span-6 bg-white dark:bg-fsa-surfaceDark rounded-3xl p-5 sm:p-7 border border-fsa-borderLight dark:border-fsa-borderDark shadow-sm space-y-6"
                >
                  {/* STEP 1: CHOOSE CROP (ALL 102 CROPS) */}
                  {formStep === 1 && (
                    <div className="space-y-5">
                      <div className="flex items-center justify-between">
                        <h2 className="text-lg sm:text-xl font-extrabold text-stone-900 dark:text-white flex items-center gap-2">
                          <span className="w-7 h-7 rounded-full bg-fsa-green text-white text-sm flex items-center justify-center font-extrabold">
                            1
                          </span>
                          <span>
                            {language === "kn"
                              ? "ನೀವು ಬೆಳೆದ ಬೆಳೆ ಆರಿಸಿ"
                              : language === "hi"
                              ? "अपनी फसल चुनें"
                              : "Which crop did you grow?"}
                          </span>
                        </h2>
                        <span className="text-xs font-bold text-fsa-green bg-emerald-50 dark:bg-emerald-950/50 px-2.5 py-1 rounded-full">
                          {availableCrops.length}{" "}
                          {language === "kn" ? "ಬೆಳೆಗಳು" : language === "hi" ? "फसलें" : "Crops"}
                        </span>
                      </div>

                      {/* Popular Crops 1-Tap Grid */}
                      <div className="space-y-2">
                        <span className="text-xs font-bold uppercase tracking-wider text-stone-500">
                          {language === "kn"
                            ? "ಪ್ರಮುಖ ಬೆಳೆಗಳು (ಒಂದು ಟ್ಯಾಪ್‌ನಲ್ಲಿ ಆರಿಸಿ)"
                            : language === "hi"
                            ? "प्रमुख फसलें (तुरंत चुनें)"
                            : "Popular Crops (Tap to select)"}
                        </span>
                        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                          {popularCrops.map((c) => {
                            const Icon = getCropIconComponent(c.name_en, c.category);
                            const active =
                              selectedCrop.toLowerCase() === c.name_en.toLowerCase();
                            return (
                              <button
                                key={c.crop_id}
                                type="button"
                                onClick={() => setSelectedCrop(c.name_en)}
                                className={`p-2.5 rounded-2xl border-2 flex flex-col items-center gap-1.5 text-center transition-all ${
                                  active
                                    ? "border-fsa-green bg-emerald-50 dark:bg-emerald-950/50 text-fsa-green dark:text-emerald-300 shadow-xs"
                                    : "border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-900 text-stone-700 dark:text-stone-300 hover:border-fsa-green/50"
                                }`}
                              >
                                <Icon size={22} />
                                <span className="text-xs font-bold leading-tight line-clamp-2">
                                  {getCropLabel(c)}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Search & Category Filter for ALL 102 Crops */}
                      <div className="space-y-3 pt-2 border-t border-stone-200 dark:border-stone-700">
                        <div className="relative">
                          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400" />
                          <input
                            type="text"
                            value={cropSearch}
                            onChange={(e) => setCropSearch(e.target.value)}
                            placeholder={
                              language === "kn"
                                ? "ಬೆಳೆ ಹುಡುಕಿ (ಉದಾ: ಟೊಮೆಟೊ, ರಾಗಿ, ಕಬ್ಬು)..."
                                : language === "hi"
                                ? "फसल खोजें (जैसे: टमाटर, मक्का, गेहूँ)..."
                                : "Search any of 102 crops (e.g. Tomato, Ragi, Maize)..."
                            }
                            className="w-full pl-10 pr-4 py-3 rounded-2xl border-2 border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-900 text-sm font-semibold focus:border-fsa-green focus:outline-none"
                          />
                        </div>

                        {/* Category Chips */}
                        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                          {[
                            { id: "all", en: "All", kn: "ಎಲ್ಲಾ", hi: "सभी" },
                            { id: "vegetable", en: "Vegetables", kn: "ತರಕಾರಿ", hi: "सब्जी" },
                            { id: "cereal", en: "Cereals", kn: "ಧಾನ್ಯ", hi: "अनाज" },
                            { id: "pulse", en: "Pulses", kn: "ಬೇಳೆ", hi: "दाल" },
                            { id: "fruit", en: "Fruits", kn: "ಹಣ್ಣು", hi: "फल" },
                            { id: "spice", en: "Spices", kn: "ಮಸಾಲೆ", hi: "मसाले" },
                            { id: "oilseed", en: "Oilseeds", kn: "ಎಣ್ಣೆಕಾಳು", hi: "तिलहन" },
                            { id: "plantation", en: "Plantation", kn: "ತೋಟಗಾರಿಕೆ", hi: "बागान" },
                          ].map((cat) => (
                            <button
                              key={cat.id}
                              type="button"
                              onClick={() => setCropCategory(cat.id)}
                              className={`px-3 py-1 rounded-full text-xs font-bold whitespace-nowrap transition-all ${
                                cropCategory === cat.id
                                  ? "bg-fsa-green text-white"
                                  : "bg-stone-100 dark:bg-stone-800 text-stone-600 dark:text-stone-300"
                              }`}
                            >
                              {language === "kn"
                                ? cat.kn
                                : language === "hi"
                                ? cat.hi
                                : cat.en}
                            </button>
                          ))}
                        </div>

                        {/* Full Crop Dropdown */}
                        <div className="relative">
                          <select
                            data-testid="area-crop-select"
                            value={selectedCrop}
                            onChange={(e) => setSelectedCrop(e.target.value)}
                            className="w-full text-base font-bold py-3.5 pl-4 pr-10 rounded-2xl border-2 border-stone-300 dark:border-stone-600 bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 focus:border-fsa-green appearance-none"
                          >
                            {filteredCrops.map((c) => (
                              <option key={c.crop_id} value={c.name_en}>
                                {getCropLabel(c)} ({c.name_en})
                              </option>
                            ))}
                          </select>
                          <ChevronDown className="w-5 h-5 absolute right-4 top-1/2 -translate-y-1/2 text-stone-500 pointer-events-none" />
                        </div>
                      </div>

                      <button
                        type="button"
                        data-testid="area-step1-next-btn"
                        onClick={() => setFormStep(2)}
                        className="w-full py-4 px-6 rounded-2xl bg-fsa-green hover:bg-fsa-greenHover text-white font-extrabold text-base sm:text-lg flex items-center justify-center gap-3 shadow-md transition-all"
                      >
                        <span>
                          {language === "kn"
                            ? "ಮುಂದೆ: ಜಿಲ್ಲೆ, ತಾಲ್ಲೂಕು ಮತ್ತು ಗ್ರಾಮ ಆರಿಸಿ"
                            : language === "hi"
                            ? "आगे: जिला, तालुका और गाँव चुनें"
                            : "Next: Choose District, Taluk & Village"}
                        </span>
                        <ArrowRight className="w-5 h-5" />
                      </button>
                    </div>
                  )}

                  {/* STEP 2: DISTRICT, TALUK, VILLAGE & SEASON */}
                  {formStep === 2 && (
                    <div className="space-y-5">
                      <div className="flex items-center justify-between">
                        <button
                          type="button"
                          onClick={() => setFormStep(1)}
                          className="text-xs font-bold text-fsa-green flex items-center gap-1 hover:underline"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                          <span>
                            {language === "kn"
                              ? "ಹಿಂದೆ (ಬೆಳೆ ಬದಲಿಸಿ)"
                              : language === "hi"
                              ? "पीछे (फसल बदलें)"
                              : "Back (Change Crop)"}
                          </span>
                        </button>
                        <span className="text-xs font-bold bg-emerald-50 dark:bg-emerald-950/50 text-fsa-green px-2.5 py-1 rounded-full">
                          {getCropLabel(selectedCropObj)}
                        </span>
                      </div>

                      {/* District (All 31 Karnataka Districts) */}
                      <div className="space-y-1.5">
                        <label
                          htmlFor="districtSelect"
                          className="font-bold text-sm text-stone-800 dark:text-stone-100 flex items-center justify-between"
                        >
                          <span>
                            {language === "kn"
                              ? "1. ಜಿಲ್ಲೆ (ಎಲ್ಲಾ 31 ಜಿಲ್ಲೆಗಳು)"
                              : language === "hi"
                              ? "1. जिला (सभी 31 जिले)"
                              : "1. District (All 31 Karnataka Districts)"}
                          </span>
                        </label>
                        <div className="relative">
                          <select
                            id="districtSelect"
                            data-testid="area-district-select"
                            value={district}
                            onChange={(e) => handleDistrictChange(e.target.value)}
                            className="w-full text-base font-bold py-3.5 pl-4 pr-10 rounded-2xl border-2 border-stone-300 dark:border-stone-600 bg-stone-50 dark:bg-stone-900 text-stone-900 dark:text-stone-100 focus:border-fsa-green appearance-none"
                          >
                            {ALL_LOCATIONS.map((d) => (
                              <option key={d.district_code} value={d.name_en}>
                                {getDistrictLabel(d)}
                              </option>
                            ))}
                          </select>
                          <ChevronDown className="w-5 h-5 absolute right-4 top-1/2 -translate-y-1/2 text-stone-500 pointer-events-none" />
                        </div>
                      </div>

                      {/* Taluk (All Taluks in Selected District) */}
                      <div className="space-y-1.5">
                        <label
                          htmlFor="talukSelect"
                          className="font-bold text-sm text-stone-800 dark:text-stone-100 flex items-center justify-between"
                        >
                          <span>
                            {language === "kn"
                              ? "2. ತಾಲ್ಲೂಕು"
                              : language === "hi"
                              ? "2. तालुका"
                              : "2. Taluk"}
                          </span>
                          <span className="text-xs font-semibold text-stone-500">
                            {availableTaluks.length}{" "}
                            {language === "kn" ? "ತಾಲ್ಲೂಕುಗಳು" : language === "hi" ? "तालुका" : "Taluks"}
                          </span>
                        </label>
                        <div className="relative">
                          <select
                            id="talukSelect"
                            data-testid="area-taluk-select"
                            value={taluk}
                            onChange={(e) => handleTalukChange(e.target.value)}
                            className="w-full text-base font-bold py-3.5 pl-4 pr-10 rounded-2xl border-2 border-stone-300 dark:border-stone-600 bg-stone-50 dark:bg-stone-900 text-stone-900 dark:text-stone-100 focus:border-fsa-green appearance-none"
                          >
                            {availableTaluks.map((tk) => (
                              <option key={tk.name_en} value={tk.name_en}>
                                {getTalukLabel(tk)}
                              </option>
                            ))}
                          </select>
                          <ChevronDown className="w-5 h-5 absolute right-4 top-1/2 -translate-y-1/2 text-stone-500 pointer-events-none" />
                        </div>
                      </div>

                      {/* Post Office / PIN Code Selector */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <label
                            htmlFor="postOfficeSelect"
                            className="font-bold text-sm text-stone-800 dark:text-stone-100 block"
                          >
                            {language === "kn"
                              ? "3. ಪೋಸ್ಟ್ ಆಫೀಸ್ / ಪಿನ್ ಕೋಡ್ (Post)"
                              : language === "hi"
                              ? "3. डाकघर / पिन कोड (Post)"
                              : "3. Post Office / PIN Code"}
                          </label>
                          <span className="text-[11px] font-bold text-stone-500">
                            {loadingPosts
                              ? "Loading..."
                              : `${postOptions.length} ${postOptions.length === 1 ? "Post" : "Posts"}`}
                          </span>
                        </div>

                        {postOptions.length > 0 && (
                          <div className="relative">
                            <select
                              id="postOfficeSelect"
                              data-testid="area-post-select"
                              value={selectedPost ? `${selectedPost.name}|${selectedPost.pincode}` : ""}
                              onChange={(e) => {
                                const found = postOptions.find(
                                  (p) => `${p.name}|${p.pincode}` === e.target.value
                                );
                                setSelectedPost(found || null);
                                setVillage("");
                              }}
                              className="w-full appearance-none px-4 py-3.5 rounded-2xl border-2 border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-sm sm:text-base font-bold text-stone-900 dark:text-stone-100 focus:border-fsa-green focus:outline-none pr-10"
                            >
                              {postOptions.map((po) => (
                                <option
                                  key={`${po.name}|${po.pincode}`}
                                  value={`${po.name}|${po.pincode}`}
                                >
                                  {po.name} — {po.pincode} ({po.branchType.replace(" Post Office", "") || po.district})
                                </option>
                              ))}
                            </select>
                            <ChevronDown className="w-5 h-5 absolute right-4 top-1/2 -translate-y-1/2 text-stone-500 pointer-events-none" />
                          </div>
                        )}

                        <div className="flex gap-2">
                          <input
                            data-testid="area-post-search"
                            type="text"
                            value={postOfficeQuery}
                            onChange={(e) => setPostOfficeQuery(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                handleSearchPost();
                              }
                            }}
                            placeholder={
                              language === "kn"
                                ? "ಪೋಸ್ಟ್ ಹೆಸರು ಅಥವಾ 6 ಅಂಕಿಯ ಪಿನ್ ಕೋಡ್ ಹುಡುಕಿ..."
                                : language === "hi"
                                ? "पोस्ट का नाम या 6 अंकों का पिन कोड खोजें..."
                                : "Search any Post name or 6-digit PIN code (e.g. 577548)..."
                            }
                            className="flex-1 px-4 py-2.5 rounded-2xl border-2 border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs sm:text-sm font-semibold focus:border-fsa-green focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={handleSearchPost}
                            disabled={loadingPosts}
                            className="px-4 py-2.5 rounded-2xl bg-fsa-green text-white text-xs sm:text-sm font-bold hover:opacity-95 disabled:opacity-60 flex items-center gap-1.5 shrink-0"
                          >
                            <Search className="w-4 h-4" />
                            <span>
                              {language === "kn" ? "ಹುಡುಕಿ" : language === "hi" ? "खोजें" : "Find"}
                            </span>
                          </button>
                        </div>

                        {postError && (
                          <p className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                            {postError}
                          </p>
                        )}
                      </div>

                      {/* Village / Grama (Post-office hubs + ALL surrounding villages + Free-text) */}
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <label
                            htmlFor="villageInput"
                            className="font-bold text-sm text-stone-800 dark:text-stone-100 block"
                          >
                            {language === "kn"
                              ? "4. ನಿಮ್ಮ ಗ್ರಾಮ / ಹಳ್ಳಿ (ಆರಿಸಿ ಅಥವಾ ಟೈಪ್ ಮಾಡಿ)"
                              : language === "hi"
                              ? "4. आपका गाँव (चुनें या नाम लिखें)"
                              : "4. Your Village / Grama (Tap or type any village)"}
                          </label>
                          <span className="text-[11px] font-bold text-fsa-green dark:text-emerald-400">
                            {loadingVillages
                              ? "Loading hubs & surrounding villages..."
                              : selectedPost
                              ? `${displayedVillageNames.length + surroundingVillages.length} total • ${selectedPost.pincode}`
                              : `${displayedVillageNames.length} villages`}
                          </span>
                        </div>

                        {displayedVillageNames.length > 0 && (
                          <div className="space-y-1.5">
                            <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                              {language === "kn"
                                ? `ಪೋಸ್ಟ್ ಆಫೀಸ್ ಹಬ್‌ಗಳು (${displayedVillageNames.length})`
                                : language === "hi"
                                ? `डाकघर हब (${displayedVillageNames.length})`
                                : `Post-Office Hubs (${displayedVillageNames.length})`}
                            </p>
                            <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto p-1">
                              {displayedVillageNames.map((v) => (
                                <button
                                  key={`hub-${v}`}
                                  type="button"
                                  onClick={() => setVillage(v)}
                                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all border ${
                                    village === v
                                      ? "bg-fsa-green text-white border-fsa-green shadow-xs"
                                      : "bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100"
                                  }`}
                                >
                                  {v}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {surroundingVillages.length > 0 && (
                          <div className="space-y-1.5">
                            <p className="text-[11px] font-bold uppercase tracking-wider text-stone-600 dark:text-stone-400">
                              {language === "kn"
                                ? `ಸುತ್ತಮುತ್ತಲಿನ ಗ್ರಾಮಗಳು (${surroundingVillages.length})`
                                : language === "hi"
                                ? `आस-पास के गाँव (${surroundingVillages.length})`
                                : `Surrounding Villages (${surroundingVillages.length})`}
                            </p>
                            <div className="flex flex-wrap gap-1.5 max-h-48 overflow-y-auto p-1">
                              {surroundingVillages.map((v) => (
                                <button
                                  key={`sur-${v}`}
                                  type="button"
                                  onClick={() => setVillage(v)}
                                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                                    village === v
                                      ? "bg-fsa-green text-white shadow-xs"
                                      : "bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300 hover:bg-emerald-50"
                                  }`}
                                >
                                  {v}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        <input
                          id="villageInput"
                          data-testid="area-village-input"
                          type="text"
                          value={village}
                          onChange={(e) => setVillage(e.target.value)}
                          placeholder={
                            language === "kn"
                              ? "ನಿಮ್ಮ ಹಳ್ಳಿಯ ಹೆಸರು ಬರೆಯಿರಿ (ಉದಾ: ಹುಲ್ಲಹಳ್ಳಿ)..."
                              : language === "hi"
                              ? "अपने गाँव का नाम लिखें..."
                              : "Or type your village name..."
                          }
                          className="w-full px-4 py-3 rounded-2xl border-2 border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-sm font-semibold focus:border-fsa-green focus:outline-none"
                        />
                        {selectedPost && (
                          <p className="text-[11px] text-stone-500 dark:text-stone-400">
                            {language === "kn"
                              ? `PIN ${selectedPost.pincode} ನ ಪೋಸ್ಟ್ ಆಫೀಸ್ ಹಬ್‌ಗಳು ಮತ್ತು ಸುತ್ತಮುತ್ತಲಿನ ಗ್ರಾಮಗಳನ್ನು ತೋರಿಸಲಾಗಿದೆ.`
                              : language === "hi"
                              ? `PIN ${selectedPost.pincode} के डाकघर हब और आस-पास के गाँव दिखाए गए हैं।`
                              : `Showing both India Post hubs and official LGD Karnataka surrounding villages for PIN ${selectedPost.pincode}.`}
                          </p>
                        )}
                      </div>

                      {/* Season (Visual Cards with Months) */}
                      <div className="space-y-2">
                        <label className="font-bold text-sm text-stone-800 dark:text-stone-100 block">
                          {language === "kn"
                            ? "5. ಹಂಗಾಮು (ಬೆಳೆ ಸಮಯ)"
                            : language === "hi"
                            ? "5. बुवाई का मौसम"
                            : "5. Sowing Season"}
                        </label>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          {SEASON_CARDS.map((sc) => {
                            const Icon = sc.icon;
                            const active = season === sc.id;
                            return (
                              <button
                                key={sc.id}
                                type="button"
                                onClick={() => setSeason(sc.id)}
                                className={`p-3 rounded-2xl border-2 text-left transition-all flex items-center sm:flex-col sm:items-start gap-2.5 ${
                                  active
                                    ? "border-fsa-green bg-emerald-50 dark:bg-emerald-950/50 text-fsa-green dark:text-emerald-300"
                                    : "border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-900 text-stone-700 dark:text-stone-300"
                                }`}
                              >
                                <Icon className="w-5 h-5 shrink-0" />
                                <div>
                                  <div className="text-xs font-extrabold">
                                    {language === "kn"
                                      ? sc.kn
                                      : language === "hi"
                                      ? sc.hi
                                      : sc.en}
                                  </div>
                                  <div className="text-[11px] opacity-75">{sc.monthsEn}</div>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <button
                        type="button"
                        data-testid="area-step2-next-btn"
                        onClick={() => setFormStep(3)}
                        className="w-full py-4 px-6 rounded-2xl bg-fsa-green hover:bg-fsa-greenHover text-white font-extrabold text-base sm:text-lg flex items-center justify-center gap-3 shadow-md transition-all"
                      >
                        <span>
                          {language === "kn"
                            ? "ಮುಂದೆ: ಎಷ್ಟು ಎಕರೆ ಎಂದು ನಮೂದಿಸಿ"
                            : language === "hi"
                            ? "आगे: एकड़ दर्ज करें"
                            : "Next: Enter Your Acres"}
                        </span>
                        <ArrowRight className="w-5 h-5" />
                      </button>
                    </div>
                  )}

                  {/* STEP 3: ENTER ACRES & SUBMIT */}
                  {formStep === 3 && (
                    <div className="space-y-5">
                      <div className="flex items-center justify-between">
                        <button
                          type="button"
                          onClick={() => setFormStep(2)}
                          className="text-xs font-bold text-fsa-green flex items-center gap-1 hover:underline"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                          <span>
                            {language === "kn"
                              ? "ಹಿಂದೆ (ಊರು ಬದಲಿಸಿ)"
                              : language === "hi"
                              ? "पीछे (गाँव बदलें)"
                              : "Back (Change Location)"}
                          </span>
                        </button>
                        <span className="text-xs text-stone-500 font-semibold">
                          {getCropLabel(selectedCropObj)} • {placeLabel}
                        </span>
                      </div>

                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <label
                            htmlFor="acresInput"
                            className="font-bold text-base text-stone-900 dark:text-white flex items-center gap-2"
                          >
                            <span className="w-7 h-7 rounded-full bg-fsa-green text-white text-sm flex items-center justify-center font-extrabold">
                              3
                            </span>
                            <span>
                              {language === "kn"
                                ? "ಎಷ್ಟು ಎಕರೆ ಬಿತ್ತನೆ ಮಾಡಿದ್ದೀರಿ?"
                                : language === "hi"
                                ? "आपने कितने एकड़ में बुवाई की?"
                                : "How many acres did you sow?"}
                            </span>
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              const val = prompt("Enter acres:", String(acres));
                              if (val && !isNaN(Number(val))) setAcres(Number(val));
                            }}
                            className="flex items-center gap-1 text-xs font-bold text-fsa-green bg-emerald-50 dark:bg-emerald-950/50 px-2.5 py-1 rounded-lg border border-emerald-200 dark:border-emerald-800"
                          >
                            <Mic className="w-3.5 h-3.5 text-red-500" />
                            <span>{t.voiceSpeakAcre}</span>
                          </button>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setAcres(Math.max(1, acres - 1))}
                            className="w-12 h-14 rounded-2xl border-2 border-stone-300 dark:border-stone-700 bg-stone-100 dark:bg-stone-800 text-2xl font-bold flex items-center justify-center hover:bg-stone-200 active:scale-95"
                          >
                            -
                          </button>
                          <div className="relative flex-1">
                            <input
                              type="number"
                              id="acresInput"
                              value={acres === 0 ? "" : String(acres)}
                              placeholder="0"
                              min={0.5}
                              max={500}
                              step="0.5"
                              onChange={(e) => {
                                const raw = e.target.value.replace(/^0+(?=\d)/, "");
                                if (raw === "") {
                                  setAcres(0);
                                  return;
                                }
                                const parsed = Number(raw);
                                if (!Number.isNaN(parsed)) {
                                  setAcres(Math.min(500, Math.max(0, parsed)));
                                }
                              }}
                              className="w-full text-center text-3xl font-extrabold py-2.5 px-3 rounded-2xl border-2 border-stone-300 dark:border-stone-600 bg-white dark:bg-stone-900 text-stone-900 dark:text-white tabular-nums focus:border-fsa-green"
                            />
                            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-stone-400">
                              {t.acresLabel}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setAcres(Math.min(500, acres + 1))}
                            className="w-12 h-14 rounded-2xl border-2 border-stone-300 dark:border-stone-700 bg-stone-100 dark:bg-stone-800 text-2xl font-bold flex items-center justify-center hover:bg-stone-200 active:scale-95"
                          >
                            +
                          </button>
                        </div>

                        {/* Quick Tap Chips */}
                        <div className="flex items-center gap-2 flex-wrap">
                          {[1, 2, 5, 10, 25, 50].map((num) => (
                            <button
                              key={num}
                              type="button"
                              onClick={() => setAcres(num)}
                              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                                acres === num
                                  ? "border-2 border-fsa-green bg-fsa-greenLight dark:bg-fsa-greenDark text-fsa-green dark:text-emerald-300"
                                  : "border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 text-stone-700 dark:text-stone-300"
                              }`}
                            >
                              {num} {t.acresLabel}
                            </button>
                          ))}
                        </div>

                        {/* Gunta & Hectare Helper */}
                        <div className="p-3 bg-stone-100 dark:bg-stone-800/80 rounded-2xl flex items-center justify-between text-xs sm:text-sm font-semibold border border-stone-200 dark:border-stone-700">
                          <span className="text-stone-600 dark:text-stone-300 flex items-center gap-1.5">
                            <Scale className="w-4 h-4 text-stone-500" />
                            <span>
                              {language === "kn"
                                ? "ಅಳತೆ:"
                                : language === "hi"
                                ? "माप:"
                                : "Size:"}
                            </span>
                          </span>
                          <span className="text-fsa-green dark:text-emerald-400 font-extrabold tabular-nums">
                            {acres} {t.acresLabel} = {guntaValue}{" "}
                            {language === "kn" ? "ಗುಂಟೆ" : "Gunta"} ({hectaresValue} ha)
                          </span>
                        </div>
                      </div>

                      <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 flex items-start gap-2.5">
                        <Shield className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                        <p className="text-xs text-amber-900 dark:text-amber-200 font-medium leading-relaxed">
                          {t.farmerAcreageIsolatedNote}
                        </p>
                      </div>

                      {errorMsg && (
                        <div className="p-3 rounded-xl bg-red-100 text-red-800 text-xs font-bold">
                          {errorMsg}
                        </div>
                      )}

                      <button
                        type="submit"
                        data-testid="area-submit-btn"
                        disabled={loading}
                        className="w-full py-4 px-6 rounded-2xl bg-fsa-green hover:bg-fsa-greenHover text-white font-extrabold text-base sm:text-lg flex items-center justify-center gap-3 shadow-md transition-all disabled:opacity-50"
                      >
                        <span>
                          {loading
                            ? "..."
                            : language === "kn"
                            ? "ದಾಖಲಿಸಿ ಮತ್ತು ಬೆಲೆ ಮುನ್ನೋಟ ನೋಡಿ"
                            : language === "hi"
                            ? "दर्ज करें और भाव का अनुमान देखें"
                            : "Save & See Crop Outlook"}
                        </span>
                        <ArrowRight className="w-5 h-5" />
                      </button>
                    </div>
                  )}
                </form>

                {/* RIGHT COLUMN: LIVE LOCAL CONTEXT (6 cols) */}
                <div className="lg:col-span-6 space-y-6">
                  <div className="bg-white dark:bg-fsa-surfaceDark rounded-3xl p-5 sm:p-6 border border-fsa-borderLight dark:border-fsa-borderDark shadow-sm space-y-5">
                    <div className="flex items-center justify-between pb-4 border-b border-fsa-borderLight dark:border-fsa-borderDark">
                      <div className="flex items-center gap-3">
                        <div className="w-11 h-11 rounded-xl bg-emerald-50 dark:bg-emerald-950 text-fsa-green flex items-center justify-center">
                          <MapPin className="w-6 h-6" />
                        </div>
                        <div>
                          <h2 className="text-base sm:text-lg font-extrabold text-stone-900 dark:text-stone-100">
                            {getCropLabel(selectedCropObj)} • {district}
                          </h2>
                          <p className="text-xs text-stone-500">
                            {taluk ? `${taluk} Taluk` : ""}{" "}
                            {village ? `• ${village}` : ""} • {season} {year}
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div className="p-4 rounded-2xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800">
                        <span className="text-xs font-bold text-stone-500 block">
                          {language === "kn"
                            ? "ಜಿಲ್ಲೆಯ ರೈತರು ವರದಿ ಮಾಡಿದ ವಿಸ್ತೀರ್ಣ"
                            : language === "hi"
                            ? "जिले में किसानों द्वारा दर्ज रकबा"
                            : "Farmers Reported in District"}
                        </span>
                        <p className="text-2xl font-extrabold text-stone-900 dark:text-white mt-1 tabular-nums">
                          {areaSummary?.farmer_reported.reported_acres?.toLocaleString("en-IN") ||
                            0}{" "}
                          <span className="text-sm font-bold text-stone-500">
                            {t.acresLabel}
                          </span>
                        </p>
                        <span className="text-xs text-stone-500">
                          {areaSummary?.farmer_reported.entry_count || 0}{" "}
                          {language === "kn"
                            ? "ರೈತರು"
                            : language === "hi"
                            ? "किसान"
                            : "farmers reported"}
                        </span>
                      </div>

                      <div className="p-4 rounded-2xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800">
                        <span className="text-xs font-bold text-stone-500 block">
                          {language === "kn"
                            ? "ಅಂದಾಜು ಮಾರುಕಟ್ಟೆ ಬೆಲೆ (30 ದಿನ)"
                            : language === "hi"
                            ? "अनुमानित मंडी भाव (30 दिन)"
                            : "Expected Market Price (30 Days)"}
                        </span>
                        <p className="text-xl font-extrabold text-fsa-green dark:text-emerald-400 mt-1">
                          {priceOutlook?.horizons?.[0]?.price_range_text || "₹3,200 to ₹4,600"}
                        </p>
                        <span className="text-xs text-stone-500">
                          {language === "kn"
                            ? "ಪ್ರತಿ ಕ್ವಿಂಟಲ್‌ಗೆ"
                            : language === "hi"
                            ? "प्रति क्विंटल"
                            : "per Quintal"}
                        </span>
                      </div>
                    </div>

                    <div className="p-4 rounded-2xl bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs sm:text-sm text-emerald-950 dark:text-emerald-200 leading-relaxed">
                      <strong>
                        {language === "kn"
                          ? "ಸರಳ ಸಲಹೆ:"
                          : language === "hi"
                          ? "आसान सलाह:"
                          : "Simple Tip:"}
                      </strong>{" "}
                      {priceOutlook?.supply_summary_sentence ||
                        (language === "kn"
                          ? "ನಿಮ್ಮ ವರದಿ ಸಲ್ಲಿಸಿದ ನಂತರ ಜಿಲ್ಲಾ ಪೂರೈಕೆ ಮತ್ತು ಬೆಲೆ ಮುನ್ನೋಟ ಇಲ್ಲಿ ಕಾಣಿಸುತ್ತದೆ. ಅಂತಿಮ ನಿರ್ಧಾರ ರೈತರದ್ದು."
                          : language === "hi"
                          ? "रिपोर्ट सबमिट करने के बाद जिले की आपूर्ति और मूल्य अनुमान यहाँ दिखेंगे। अंतिम निर्णय किसान का है।"
                          : "Submit your acreage to see district supply trends and price outlook. The final decision is yours.")}
                    </div>
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* =============================================================== */}
          {/* SCREEN 2: FARMER-FRIENDLY RESULTS                               */}
          {/* =============================================================== */}
          {activeScreen === "results" && (
            <section id="screen-results" data-testid="area-results-deck" className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setActiveScreen("entry")}
                  className="flex items-center gap-2 text-sm font-bold text-fsa-green dark:text-emerald-400 hover:underline"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>{t.editLink}</span>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleWhatsAppShare}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs"
                  >
                    <Share2 className="w-4 h-4" />
                    <span>{t.shareWhatsApp}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => typeof window !== "undefined" && window.print()}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-300 font-bold text-xs"
                  >
                    <Printer className="w-4 h-4" />
                    <span>{t.printPdf}</span>
                  </button>
                </div>
              </div>

              {isDuplicateDetected && (
                <div className="p-3.5 rounded-2xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-xs sm:text-sm text-blue-900 dark:text-blue-200 font-semibold">
                  {language === "kn"
                    ? "ನಿಮ್ಮ ಹಿಂದಿನ ವರದಿಯನ್ನು ಹೊಸ ಎಕರೆಯೊಂದಿಗೆ ನವೀಕರಿಸಲಾಗಿದೆ."
                    : language === "hi"
                    ? "आपकी पिछली प्रविष्टि को नए रकबे से अपडेट किया गया है।"
                    : "Your earlier entry for this crop and village was updated with your new acres."}
                </div>
              )}

              {/* PLAIN-LANGUAGE EXECUTIVE BANNER */}
              <div className="p-6 rounded-3xl bg-emerald-900 text-white shadow-md flex flex-col md:flex-row md:items-center justify-between gap-6 border-l-8 border-emerald-400">
                <div className="space-y-2 max-w-3xl">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="bg-emerald-400/20 text-emerald-300 border border-emerald-400/30 text-xs px-2.5 py-0.5 rounded-full font-bold">
                      {getCropLabel(selectedCropObj)}
                    </span>
                    <span className="text-xs text-emerald-200">
                      📍 {placeLabel} • {season} {year}
                    </span>
                  </div>
                  <h2 className="text-xl sm:text-2xl font-extrabold leading-snug">
                    {language === "kn"
                      ? `${placeLabel}: ನೀವು ${acres} ಎಕರೆ ${getCropLabel(selectedCropObj)} ದಾಖಲಿಸಿದ್ದೀರಿ.`
                      : language === "hi"
                      ? `${placeLabel}: आपने ${acres} एकड़ ${getCropLabel(selectedCropObj)} दर्ज किया है।`
                      : `${placeLabel}: You reported ${acres} acres of ${getCropLabel(selectedCropObj)}.`}
                  </h2>
                  <p className="text-xs sm:text-sm text-emerald-100 font-medium leading-relaxed">
                    {priceOutlook?.supply_summary_sentence}
                  </p>
                </div>

                <div className="self-start md:self-center flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      handleReadAloud(
                        language === "kn"
                          ? `${getCropLabel(selectedCropObj)}, ${placeLabel}. ${acres} ಎಕರೆ. ${
                              priceOutlook?.supply_summary_sentence || ""
                            }`
                          : language === "hi"
                          ? `${getCropLabel(selectedCropObj)}, ${placeLabel}। ${acres} एकड़। ${
                              priceOutlook?.supply_summary_sentence || ""
                            }`
                          : `${getCropLabel(selectedCropObj)}, ${placeLabel}. ${acres} acres. ${
                              priceOutlook?.supply_summary_sentence || ""
                            }`
                      )
                    }
                    className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 text-white font-bold text-xs sm:text-sm transition-colors"
                  >
                    <Volume2 className="w-4 h-4 text-emerald-300" />
                    <span>{t.readAloud}</span>
                  </button>

                  {currentUserReport && (
                    confirmDeleteId === currentUserReport.id ? (
                      <div className="flex items-center gap-1.5 bg-red-950/70 border border-red-400/50 rounded-xl px-2.5 py-1.5">
                        <button
                          type="button"
                          disabled={deletingReportId === currentUserReport.id}
                          onClick={() => handleDeleteMyReport(currentUserReport.id)}
                          className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold text-xs disabled:opacity-60"
                        >
                          {deletingReportId === currentUserReport.id
                            ? "..."
                            : language === "kn"
                            ? "ಖಚಿತ ಅಳಿಸಿ"
                            : language === "hi"
                            ? "हटाएं"
                            : "Confirm Delete"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white font-bold text-xs"
                        >
                          {language === "kn" ? "ರದ್ದು" : language === "hi" ? "रद्द" : "Cancel"}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(currentUserReport.id)}
                        className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-red-600/85 hover:bg-red-600 text-white font-bold text-xs sm:text-sm transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                        <span>
                          {language === "kn"
                            ? "ನನ್ನ ವರದಿ ಅಳಿಸಿ"
                            : language === "hi"
                            ? "मेरी प्रविष्टि हटाएं"
                            : "Delete My Entry"}
                        </span>
                      </button>
                    )
                  )}
                </div>
              </div>

              {/* 3 SIMPLE FARMER CARDS */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                {/* Card 1: Average & Total Farmer Reports */}
                <div className="p-5 rounded-3xl bg-white dark:bg-fsa-surfaceDark border border-stone-200 dark:border-stone-800 shadow-sm space-y-2">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-stone-500">
                    {language === "kn"
                      ? "1. ಜಿಲ್ಲೆಯ ಸರಾಸರಿ ಬಿತ್ತನೆ ವಿಸ್ತೀರ್ಣ"
                      : language === "hi"
                      ? "1. जिले का औसत बुवाई रकबा"
                      : "1. District Average Acres"}
                  </span>
                  <p className="text-2xl font-black text-stone-900 dark:text-white tabular-nums">
                    {(areaSummary?.farmer_reported.avg_acres ?? priceOutlook?.avg_acres ?? acres).toFixed(1)}{" "}
                    <span className="text-sm font-bold text-stone-500">
                      {t.acresLabel} / {language === "kn" ? "ರೈತ" : language === "hi" ? "किसान" : "farmer"}
                    </span>
                  </p>
                  <p className="text-xs text-stone-600 dark:text-stone-300">
                    {language === "kn"
                      ? `ಒಟ್ಟು ${areaSummary?.farmer_reported.reported_acres?.toLocaleString("en-IN") || acres} ಎಕರೆ (${areaSummary?.farmer_reported.entry_count || 1} ರೈತರು, ${district})`
                      : language === "hi"
                      ? `कुल ${areaSummary?.farmer_reported.reported_acres?.toLocaleString("en-IN") || acres} एकड़ (${areaSummary?.farmer_reported.entry_count || 1} किसान, ${district})`
                      : `Total ${areaSummary?.farmer_reported.reported_acres?.toLocaleString("en-IN") || acres} acres across ${areaSummary?.farmer_reported.entry_count || 1} farmer(s) in ${district}`}
                    {areaSummary?.farmer_reported.taluk_entry_count !== null &&
                    areaSummary?.farmer_reported.taluk_entry_count !== undefined
                      ? ` (${areaSummary.farmer_reported.taluk_entry_count} in ${taluk})`
                      : ""}
                    .
                  </p>
                </div>

                {/* Card 2: Predicted Average Price from Average Acres */}
                <div className="p-5 rounded-3xl bg-white dark:bg-fsa-surfaceDark border border-stone-200 dark:border-stone-800 shadow-sm space-y-2">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-stone-500">
                    {language === "kn"
                      ? "2. ಸರಾಸರಿ ಎಕರೆ ಆಧಾರಿತ ಅಂದಾಜು ಬೆಲೆ"
                      : language === "hi"
                      ? "2. औसत रकबे से अनुमानित औसत भाव"
                      : "2. Predicted Average Price"}
                  </span>
                  <div className="flex items-baseline gap-2 flex-wrap">
                    <p className="text-2xl font-black text-fsa-green dark:text-emerald-400 tabular-nums">
                      ₹{Math.round(priceOutlook?.predicted_avg_price || priceOutlook?.horizons?.[0]?.p50_expected || 0).toLocaleString("en-IN")}
                      <span className="text-xs font-bold text-stone-500"> / qtl</span>
                    </p>
                    {priceOutlook?.price_impact_pct !== undefined && priceOutlook.price_impact_pct !== 0 && (
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold ${
                          priceOutlook.price_impact_pct < 0
                            ? "bg-amber-100 text-amber-900"
                            : "bg-emerald-100 text-emerald-900"
                        }`}
                      >
                        {priceOutlook.price_impact_pct > 0 ? "+" : ""}
                        {priceOutlook.price_impact_pct}% vs baseline
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 pt-0.5">
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold uppercase ${
                        priceOutlook?.supply_signal === "higher"
                          ? "bg-amber-100 text-amber-900"
                          : priceOutlook?.supply_signal === "lower"
                          ? "bg-blue-100 text-blue-900"
                          : "bg-emerald-100 text-emerald-900"
                      }`}
                    >
                      {priceOutlook?.supply_signal === "higher"
                        ? language === "kn"
                          ? "ಹೆಚ್ಚು ಬಿತ್ತನೆ (ಹೆಚ್ಚು ಪೂರೈಕೆ)"
                          : language === "hi"
                          ? "ज्यादा बुवाई (अधिक आवक)"
                          : "Higher Supply Expected"
                        : priceOutlook?.supply_signal === "lower"
                        ? language === "kn"
                          ? "ಕಡಿಮೆ ಬಿತ್ತನೆ (ಕಡಿಮೆ ಪೂರೈಕೆ)"
                          : language === "hi"
                          ? "कम बुवाई (कम आवक)"
                          : "Lower Supply Expected"
                        : language === "kn"
                        ? "ಸಾಮಾನ್ಯ ಪೂರೈಕೆ"
                        : language === "hi"
                        ? "सामान्य आवक"
                        : "Normal Supply"}
                    </span>
                  </div>
                </div>

                {/* Card 3: Decision Reminder */}
                <div className="p-5 rounded-3xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 space-y-2">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
                    {language === "kn"
                      ? "3. ರೈತರಿಗೆ ಸೂಚನೆ"
                      : language === "hi"
                      ? "3. किसान के लिए सलाह"
                      : "3. Your Decision"}
                  </span>
                  <p className="text-sm font-bold text-emerald-950 dark:text-emerald-100">
                    {priceOutlook?.autonomy_disclaimer || "This is advice, the decision is yours."}
                  </p>
                  <p className="text-xs text-emerald-800 dark:text-emerald-300">
                    {priceOutlook?.explanation_text}
                  </p>
                </div>
              </div>

              {/* MY SUBMITTED REPORTS (ONLY THIS USER CAN DELETE THEIR OWN) */}
              {myReports.length > 0 && (
                <div className="bg-white dark:bg-fsa-surfaceDark rounded-3xl p-5 sm:p-6 border border-stone-200 dark:border-stone-800 shadow-sm space-y-3">
                  <h3 className="text-base sm:text-lg font-extrabold text-stone-900 dark:text-white flex items-center gap-2">
                    <Trash2 className="w-4 h-4 text-red-600" />
                    <span>
                      {language === "kn"
                        ? "ನೀವು ದಾಖಲಿಸಿದ ವರದಿಗಳು (ಅಳಿಸಬಹುದು)"
                        : language === "hi"
                        ? "आपकी दर्ज की गई प्रविष्टियां (हटा सकते हैं)"
                        : "Your Added Reports (Delete anytime)"}
                    </span>
                  </h3>
                  <div className="divide-y divide-stone-100 dark:divide-stone-800">
                    {myReports.map((rep) => (
                      <div
                        key={rep.id}
                        className="py-3 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="space-y-0.5">
                          <p className="text-sm font-bold text-stone-900 dark:text-white">
                            {rep.crop} • {rep.acres} {t.acresLabel}
                          </p>
                          <p className="text-xs text-stone-500 dark:text-stone-400">
                            {[rep.district, rep.taluk, rep.village].filter(Boolean).join(" • ")} •{" "}
                            {rep.season} {rep.year}
                          </p>
                        </div>

                        {confirmDeleteId === rep.id ? (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={deletingReportId === rep.id}
                              onClick={() => handleDeleteMyReport(rep.id)}
                              className="px-3 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold disabled:opacity-60"
                            >
                              {deletingReportId === rep.id
                                ? "..."
                                : language === "kn"
                                ? "ಖಚಿತ ಅಳಿಸಿ"
                                : language === "hi"
                                ? "हटाएं"
                                : "Confirm"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2.5 py-1.5 rounded-xl border border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-300 text-xs font-bold"
                            >
                              {language === "kn" ? "ರದ್ದು" : language === "hi" ? "रद्द" : "Cancel"}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(rep.id)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 hover:bg-red-100 text-xs font-bold transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>
                              {language === "kn" ? "ಅಳಿಸಿ" : language === "hi" ? "हटाएं" : "Delete"}
                            </span>
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* DISTRICT-WISE AVERAGE ACRES & PREDICTED PRICE GRAPH */}
              {(() => {
                const distRows =
                  (priceOutlook?.district_breakdown && priceOutlook.district_breakdown.length > 0
                    ? priceOutlook.district_breakdown
                    : areaSummary?.district_breakdown) || [];
                const maxAvg = Math.max(...distRows.map((d) => d.avg_acres), 1);

                return (
                  <div className="bg-white dark:bg-fsa-surfaceDark rounded-3xl p-5 sm:p-6 border border-stone-200 dark:border-stone-800 shadow-sm space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-base sm:text-lg font-extrabold text-stone-900 dark:text-white flex items-center gap-2">
                          <BarChart3 className="w-5 h-5 text-fsa-green" />
                          <span>
                            {language === "kn"
                              ? `ಜಿಲ್ಲಾವಾರು ಸರಾಸರಿ ಎಕರೆ ಮತ್ತು ಅಂದಾಜು ಬೆಲೆ (${getCropLabel(selectedCropObj)} • ${year})`
                              : language === "hi"
                              ? `जिलेवार औसत एकड़ और अनुमानित भाव (${getCropLabel(selectedCropObj)} • ${year})`
                              : `District-wise Average Acres & Predicted Price (${getCropLabel(selectedCropObj)} • ${year})`}
                          </span>
                        </h3>
                        <p className="text-xs text-stone-500 dark:text-stone-400">
                          {language === "kn"
                            ? "ರೈತರು ದಾಖಲಿಸಿದ ಸರಾಸರಿ ಎಕರೆ ಆಧಾರದ ಮೇಲೆ ಜಿಲ್ಲಾವಾರು ಬೆಲೆ ಅಂದಾಜು"
                            : language === "hi"
                            ? "किसानों द्वारा दर्ज औसत रकबे के आधार पर जिलेवार भाव अनुमान"
                            : "Average reported acres per farmer by district and the predicted average harvest price."}
                        </p>
                      </div>
                      <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-stone-100 dark:bg-stone-800 text-stone-600 dark:text-stone-300">
                        {distRows.length} {distRows.length === 1 ? "District" : "Districts"}
                      </span>
                    </div>

                    {distRows.length === 0 ? (
                      <p className="text-xs text-stone-500 py-4 text-center">
                        No district acreage reports recorded yet for {getCropLabel(selectedCropObj)} ({season} {year}).
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {distRows.map((row) => {
                          const pct = Math.max(8, Math.round((row.avg_acres / maxAvg) * 100));
                          const isCurrent = row.district.toLowerCase() === district.toLowerCase();
                          return (
                            <div
                              key={row.district}
                              className={`p-3 rounded-2xl border transition-colors ${
                                isCurrent
                                  ? "bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800"
                                  : "bg-stone-50/60 dark:bg-stone-900/60 border-stone-200/80 dark:border-stone-800"
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm font-bold mb-1.5">
                                <div className="flex items-center gap-2">
                                  <span className="text-stone-900 dark:text-white">{row.district}</span>
                                  {isCurrent && (
                                    <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-emerald-600 text-white">
                                      Your District
                                    </span>
                                  )}
                                  <span className="text-[11px] font-medium text-stone-500">
                                    ({row.entry_count} {row.entry_count === 1 ? "farmer" : "farmers"} • {row.total_acres.toLocaleString("en-IN")} ac total)
                                  </span>
                                </div>
                                <div className="flex items-center gap-3 tabular-nums">
                                  <span className="text-stone-900 dark:text-white font-black">
                                    Avg: {row.avg_acres.toFixed(1)} ac
                                  </span>
                                  {row.predicted_avg_price ? (
                                    <span className="text-fsa-green dark:text-emerald-400 font-black">
                                      Pred: ₹{Math.round(row.predicted_avg_price).toLocaleString("en-IN")}/qtl
                                    </span>
                                  ) : null}
                                </div>
                              </div>
                              <div className="w-full h-3 rounded-full bg-stone-200 dark:bg-stone-800 overflow-hidden">
                                <div
                                  className={`h-full rounded-full transition-all duration-500 ${
                                    isCurrent ? "bg-emerald-600" : "bg-emerald-400 dark:bg-emerald-500"
                                  }`}
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* EXPECTED PRICE NEXT 1-3 MONTHS */}
              <div className="bg-white dark:bg-fsa-surfaceDark rounded-3xl p-5 sm:p-6 border border-stone-200 dark:border-stone-800 shadow-sm space-y-4">
                <h3 className="text-base sm:text-lg font-extrabold text-stone-900 dark:text-white">
                  {language === "kn"
                    ? "ಮುಂದಿನ 1–3 ತಿಂಗಳ ಅಂದಾಜು ಬೆಲೆ (ಪ್ರತಿ ಕ್ವಿಂಟಲ್)"
                    : language === "hi"
                    ? "अगले 1–3 महीनों का अनुमानित भाव (प्रति क्विंटल)"
                    : "Expected Price Range (Next 1–3 Months, per Quintal)"}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  {(priceOutlook?.horizons || []).map((h) => (
                    <div
                      key={h.horizon_days}
                      className="p-4 rounded-2xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-1.5"
                    >
                      <span className="text-xs font-bold text-stone-500">
                        {h.horizon_days}{" "}
                        {language === "kn" ? "ದಿನಗಳು" : language === "hi" ? "दिन" : "Days"}
                      </span>
                      <p className="text-xl font-black text-fsa-green dark:text-emerald-400">
                        {h.price_range_text}
                      </p>
                      <span className="inline-block text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300">
                        {h.confidence_badge}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}

          {/* =============================================================== */}
          {/* SCREEN: CROP AREA OVERVIEW (GRAPHS & ANALYSIS)                  */}
          {/* =============================================================== */}
          {activeScreen === "overview" && (
            <section id="screen-overview">
              <CropAreaOverview
                language={language}
                onGoToCropArea={() => setActiveScreen("entry")}
              />
            </section>
          )}

          {/* =============================================================== */}
          {/* SCREEN 3: FPO OFFICER REVIEW                                    */}
          {/* =============================================================== */}
          {activeScreen === "officer" && (
            <section id="screen-officer" className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h2 className="text-xl sm:text-2xl font-black text-stone-900 dark:text-stone-100">
                    {t.fpoOfficerTitle}
                  </h2>
                  <p className="text-xs text-stone-500 mt-1">
                    {t.fpoOfficerSubtitle} (
                    {officerScope === "all"
                      ? language === "kn"
                        ? "ಎಲ್ಲಾ ಬೆಳೆಗಳು • ಎಲ್ಲಾ ಜಿಲ್ಲೆಗಳು"
                        : language === "hi"
                        ? "सभी फसलें • सभी जिले"
                        : "All Crops • All Districts"
                      : `${selectedCrop} • ${district}`}
                    )
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-fsa-surfaceDark p-1">
                    <button
                      type="button"
                      onClick={() => setOfficerScope("all")}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                        officerScope === "all"
                          ? "bg-fsa-green text-white"
                          : "text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800"
                      }`}
                    >
                      {language === "kn"
                        ? "ಎಲ್ಲಾ ವರದಿಗಳು"
                        : language === "hi"
                        ? "सभी रिपोर्ट"
                        : "All Submissions"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setOfficerScope("selection")}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                        officerScope === "selection"
                          ? "bg-fsa-green text-white"
                          : "text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800"
                      }`}
                    >
                      {selectedCrop} • {district}
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={officerLoading}
                    onClick={() =>
                      officerScope === "all"
                        ? loadOfficerData("all", "all", "")
                        : loadOfficerData(district, selectedCrop, taluk)
                    }
                    className="flex items-center gap-1.5 px-3 py-2.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-fsa-surfaceDark text-stone-700 dark:text-stone-200 font-bold text-xs hover:bg-stone-50 disabled:opacity-60"
                  >
                    <span>
                      {officerLoading
                        ? language === "kn"
                          ? "ಲೋಡ್ ಆಗುತ್ತಿದೆ..."
                          : language === "hi"
                          ? "लोड हो रहा है..."
                          : "Loading..."
                        : language === "kn"
                        ? "ರಿಫ್ರೆಶ್"
                        : language === "hi"
                        ? "रिफ्रेश"
                        : "Refresh"}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    disabled={!officerData?.submissions?.length}
                    className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 font-bold text-xs disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Download className="w-4 h-4" />
                    <span>{t.exportCsvBtn}</span>
                  </button>
                </div>
              </div>

              {officerError && (
                <div className="p-4 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-red-800 dark:text-red-300">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>{officerError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      officerScope === "all"
                        ? loadOfficerData("all", "all", "")
                        : loadOfficerData(district, selectedCrop, taluk)
                    }
                    className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold hover:bg-red-700 self-start sm:self-auto"
                  >
                    Retry
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="p-4 rounded-2xl bg-white dark:bg-fsa-surfaceDark border border-stone-200 dark:border-stone-800">
                  <span className="text-xs font-bold text-stone-500">
                    {t.totalValidSubmissions}
                  </span>
                  <p className="text-2xl font-black text-stone-900 dark:text-white mt-1">
                    {officerLoading && !officerData
                      ? "..."
                      : officerData?.total_valid_submissions ?? 0}
                  </p>
                </div>
                <div className="p-4 rounded-2xl bg-white dark:bg-fsa-surfaceDark border border-stone-200 dark:border-stone-800">
                  <span className="text-xs font-bold text-stone-500">Reported Acreage</span>
                  <p className="text-2xl font-black text-amber-700 dark:text-amber-400 mt-1">
                    {officerLoading && !officerData
                      ? "..."
                      : `${officerData?.total_reported_acres?.toLocaleString("en-IN") ?? 0} ac`}
                  </p>
                </div>
                <div className="p-4 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900">
                  <span className="text-xs font-bold text-red-800 dark:text-red-300">
                    {t.flaggedAnomalies}
                  </span>
                  <p className="text-2xl font-black text-red-700 dark:text-red-400 mt-1">
                    {officerLoading && !officerData
                      ? "..."
                      : officerData?.flagged_anomalies ?? 0}
                  </p>
                </div>
              </div>

              <div className="bg-white dark:bg-fsa-surfaceDark rounded-3xl p-5 border border-stone-200 dark:border-stone-800 overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-stone-200 dark:border-stone-700 font-bold text-stone-500 uppercase">
                      <th className="py-2.5 px-3">Crop</th>
                      <th className="py-2.5 px-3">District</th>
                      <th className="py-2.5 px-3">Taluk</th>
                      <th className="py-2.5 px-3">Village</th>
                      <th className="py-2.5 px-3">Acres</th>
                      <th className="py-2.5 px-3">Season</th>
                      <th className="py-2.5 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {officerLoading && !(officerData?.submissions?.length) ? (
                      <tr>
                        <td colSpan={7} className="py-10 text-center text-stone-500 font-medium">
                          {language === "kn"
                            ? "ವರದಿಗಳನ್ನು ಲೋಡ್ ಮಾಡಲಾಗುತ್ತಿದೆ..."
                            : language === "hi"
                            ? "रिपोर्ट लोड की जा रही हैं..."
                            : "Loading submissions..."}
                        </td>
                      </tr>
                    ) : !(officerData?.submissions?.length) ? (
                      <tr>
                        <td colSpan={7} className="py-10 text-center space-y-2">
                          <p className="text-sm font-bold text-stone-700 dark:text-stone-300">
                            {officerScope === "selection"
                              ? `No submissions found for ${selectedCrop} in ${district}.`
                              : "No farmer acreage submissions recorded yet."}
                          </p>
                          <p className="text-xs text-stone-500">
                            {officerScope === "selection"
                              ? "Switch to All Submissions to review reports from other crops and districts."
                              : "Once farmers submit acreage reports in Enter Acreage, anonymized logs will appear here."}
                          </p>
                          {officerScope === "selection" && (
                            <button
                              type="button"
                              onClick={() => setOfficerScope("all")}
                              className="mt-2 inline-flex items-center px-3.5 py-2 rounded-xl bg-fsa-green text-white text-xs font-bold hover:bg-fsa-green/90"
                            >
                              Show All Submissions
                            </button>
                          )}
                        </td>
                      </tr>
                    ) : (
                      officerData.submissions.map((s, idx) => (
                        <tr
                          key={idx}
                          className="border-b border-stone-100 dark:border-stone-800 hover:bg-stone-50/70 dark:hover:bg-stone-800/40"
                        >
                          <td className="py-2.5 px-3 font-bold">{s.crop || "Onion"}</td>
                          <td className="py-2.5 px-3">{s.district}</td>
                          <td className="py-2.5 px-3">{s.taluk || "—"}</td>
                          <td className="py-2.5 px-3">{s.village || "—"}</td>
                          <td className="py-2.5 px-3 font-bold">{s.acres} ac</td>
                          <td className="py-2.5 px-3">{s.season}</td>
                          <td className="py-2.5 px-3">
                            {s.is_anomaly ? (
                              <div>
                                <span className="text-red-600 font-bold">Flagged</span>
                                {s.anomaly_reason && (
                                  <p className="text-[11px] text-red-500 mt-0.5">
                                    {s.anomaly_reason}
                                  </p>
                                )}
                              </div>
                            ) : (
                              <span className="text-emerald-600 font-bold">Valid</span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* =============================================================== */}
          {/* SCREEN 4: SOURCES & METHODOLOGY                                 */}
          {/* =============================================================== */}
          {activeScreen === "methodology" && (
            <section id="screen-methodology" className="space-y-4 max-w-3xl">
              <h2 className="text-xl sm:text-2xl font-black text-stone-900 dark:text-white">
                {t.navSources}
              </h2>
              <div className="p-5 rounded-3xl bg-white dark:bg-fsa-surfaceDark border border-stone-200 dark:border-stone-800 space-y-3 text-sm text-stone-700 dark:text-stone-300">
                <p>
                  <strong>1. All 102 Crops & 31 Districts:</strong> Crop list and district master
                  come from verified Karnataka APMC / Agmarknet / KSAMB records.
                </p>
                <p>
                  <strong>2. Farmer Privacy & Isolation:</strong> Your device ID is one-way
                  hashed (SHA-256). Farmer-reported acreage is never extrapolated to state totals
                  and never alters official price forecasts.
                </p>
                <p>
                  <strong>3. Standard Conversions:</strong> 1 Acre = 40 Gunta = 0.4047 Hectares.
                </p>
              </div>
            </section>
          )}

          {/* =============================================================== */}
          {/* SCREEN 5: FEEDBACK                                              */}
          {/* =============================================================== */}
          {activeScreen === "feedback" && (
            <section id="screen-feedback" className="space-y-4 max-w-2xl">
              <h2 className="text-xl sm:text-2xl font-black text-stone-900 dark:text-white">
                {t.navFeedback}
              </h2>
              <div className="p-6 rounded-3xl bg-white dark:bg-fsa-surfaceDark border border-stone-200 dark:border-stone-800 space-y-4">
                <p className="text-sm font-semibold text-stone-700 dark:text-stone-300">
                  {language === "kn"
                    ? "ಈ ಮಾಹಿತಿ ನಿಮಗೆ ಉಪಯುಕ್ತವಾಗಿತ್ತೇ?"
                    : language === "hi"
                    ? "क्या यह जानकारी आपके लिए उपयोगी थी?"
                    : "Was this crop area & price outlook helpful for you?"}
                </p>
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setFeedbackVote("helpful");
                      showToast("Thank you for your feedback!");
                    }}
                    className={`flex items-center gap-2 px-5 py-3 rounded-2xl font-bold text-sm border-2 ${
                      feedbackVote === "helpful"
                        ? "border-fsa-green bg-emerald-50 text-fsa-green"
                        : "border-stone-200 dark:border-stone-700"
                    }`}
                  >
                    <ThumbsUp className="w-4 h-4" />
                    <span>Yes, Helpful</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFeedbackVote("not-helpful");
                      showToast("Thank you! We will improve.");
                    }}
                    className={`flex items-center gap-2 px-5 py-3 rounded-2xl font-bold text-sm border-2 ${
                      feedbackVote === "not-helpful"
                        ? "border-red-500 bg-red-50 text-red-700"
                        : "border-stone-200 dark:border-stone-700"
                    }`}
                  >
                    <ThumbsDown className="w-4 h-4" />
                    <span>Needs Improvement</span>
                  </button>
                </div>
              </div>
            </section>
          )}
        </main>
      </div>

      {/* TOAST */}
      {toastMsg && (
        <div className="fixed bottom-6 right-6 z-50 bg-stone-900 text-white px-4 py-3 rounded-2xl shadow-lg text-xs sm:text-sm font-bold flex items-center gap-2">
          <CheckCircle className="w-4 h-4 text-emerald-400" />
          <span>{toastMsg}</span>
        </div>
      )}
    </div>
  );
};
