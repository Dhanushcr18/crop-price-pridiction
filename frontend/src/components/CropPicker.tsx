"use client";

import React, { useState, useMemo } from "react";
import { CropInfo, Language } from "../types/api";
import { getCropIconComponent } from "./ui/Icons";
import { EmptyState } from "./ui/EmptyState";
import { useDebounce } from "../hooks/useDebounce";
import { translations } from "../i18n/translations";

interface CropPickerProps {
  crops: CropInfo[];
  selectedCrop: string;
  onSelectCrop: (cropName: string) => void;
  language: Language;
}

export const CropPicker: React.FC<CropPickerProps> = ({
  crops,
  selectedCrop,
  onSelectCrop,
  language,
}) => {
  const t = translations[language];
  const [searchTerm, setSearchTerm] = useState("");
  const debouncedSearchTerm = useDebounce(searchTerm, 200);
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [displayCount, setDisplayCount] = useState<number>(24);

  const getCategoryLabel = useMemo(() => {
    const map: Record<string, string> = {
      vegetable: t.catVegetable,
      fruit: t.catFruit,
      cereal: t.catCereal,
      pulse: t.catPulse,
      spice: t.catSpice,
      oilseed: t.catOilseed,
      plantation: t.catPlantation,
      other: t.catOther,
    };
    return (cat?: string) => {
      if (!cat) return "";
      const key = cat.toLowerCase().trim();
      return map[key] || (key === "agricultural commodity" ? t.catOther : cat);
    };
  }, [t]);

  const formatUnit = (unit?: string) => {
    if (!unit) return "";
    if (unit.toLowerCase() === "quintal") {
      if (language === "kn") return "ಕ್ವಿಂಟಲ್";
      if (language === "hi") return "क्विंटल";
    }
    return unit;
  };

  const formatMarketBadge = (count: number) => {
    if (language === "kn") return `${count} ಮಾರು.`;
    if (language === "hi") return `${count} मंडी`;
    return `${count} mkt`;
  };

  const categories = useMemo(() => [
    { id: "all", label: t.allCategories },
    { id: "vegetable", label: t.catVegetable },
    { id: "fruit", label: t.catFruit },
    { id: "cereal", label: t.catCereal },
    { id: "pulse", label: t.catPulse },
    { id: "spice", label: t.catSpice },
    { id: "oilseed", label: t.catOilseed },
    { id: "plantation", label: t.catPlantation },
    { id: "other", label: t.catOther },
  ], [t]);

  // Deduplicate whitespace/alias variants (e.g. "Ragi (Finger Millet)" vs "Ragi(Finger Millet)")
  // keeping the entry with the highest reporting market count, and sort cleanly.
  const orderedCrops = useMemo(() => {
    const byKey = new Map<string, CropInfo>();
    for (const c of crops) {
      const cropName = c.name || c.name_en || c.crop_id;
      const cropKn = (c.kannada_name || c.name_kn || cropName).trim();
      const cropHi = (c.hindi_name || c.name_hi || cropName).trim();
      const localized =
        language === "kn" ? cropKn : language === "hi" ? cropHi : cropName.trim();
      const dedupeKey =
        language === "en"
          ? cropName.toLowerCase().replace(/[^a-z0-9]+/g, "")
          : `${localized.toLowerCase().replace(/\s+/g, "")}__${(c.category || "").toLowerCase()}`;

      const existing = byKey.get(dedupeKey);
      const count = c.reporting_mandis_count ?? c.reporting_markets_count ?? 0;
      const existingCount = existing
        ? (existing.reporting_mandis_count ?? existing.reporting_markets_count ?? 0)
        : -1;

      if (!existing || count > existingCount) {
        byKey.set(dedupeKey, c);
      }
    }

    const locale = language === "kn" ? "kn-IN" : language === "hi" ? "hi-IN" : "en-IN";
    return Array.from(byKey.values()).sort((a, b) => {
      const countDiff =
        (b.reporting_mandis_count ?? b.reporting_markets_count ?? 0) -
        (a.reporting_mandis_count ?? a.reporting_markets_count ?? 0);
      if (countDiff !== 0) return countDiff;
      const aName =
        language === "kn"
          ? a.kannada_name || a.name_kn || a.name || a.name_en || a.crop_id
          : language === "hi"
          ? a.hindi_name || a.name_hi || a.name || a.name_en || a.crop_id
          : a.name || a.name_en || a.crop_id;
      const bName =
        language === "kn"
          ? b.kannada_name || b.name_kn || b.name || b.name_en || b.crop_id
          : language === "hi"
          ? b.hindi_name || b.name_hi || b.name || b.name_en || b.crop_id
          : b.name || b.name_en || b.crop_id;
      return aName.localeCompare(bName, locale);
    });
  }, [crops, language]);

  const filteredCrops = useMemo(() => {
    return orderedCrops.filter((c) => {
      const matchesCategory =
        selectedCategory === "all" ||
        (c.category && c.category.toLowerCase() === selectedCategory.toLowerCase());
      if (!matchesCategory) return false;

      const cropName = c.name || c.name_en || c.crop_id;
      const cropKn = c.kannada_name || c.name_kn || "";
      const cropHi = c.hindi_name || c.name_hi || "";

      if (!debouncedSearchTerm.trim()) return true;
      const q = debouncedSearchTerm.toLowerCase();
      return (
        cropName.toLowerCase().includes(q) ||
        cropKn.toLowerCase().includes(q) ||
        cropHi.toLowerCase().includes(q)
      );
    });
  }, [orderedCrops, selectedCategory, debouncedSearchTerm]);

  const visibleCrops = useMemo(() => {
    return filteredCrops.slice(0, displayCount);
  }, [filteredCrops, displayCount]);

  return (
    <div className="space-y-4">
      {/* Quick dropdown of crops with verified price reports */}
      <div className="space-y-1.5">
        <label className="text-xs font-extrabold uppercase tracking-wider text-ink-muted flex items-center justify-between gap-2">
          <span>
            {language === "kn"
              ? `ಲಭ್ಯವಿರುವ ಬೆಳೆಗಳು (${orderedCrops.length})`
              : language === "hi"
              ? `उपलब्ध फसलें (${orderedCrops.length})`
              : `Available Crops (${orderedCrops.length})`}
          </span>
          <span className="text-[11px] font-normal text-primary whitespace-nowrap">
            {language === "kn" ? "ನೇರ ಆಯ್ಕೆ" : language === "hi" ? "सीधी सूची" : "Direct Dropdown"}
          </span>
        </label>
        <select
          value={selectedCrop}
          onChange={(e) => onSelectCrop(e.target.value)}
          className="w-full p-3 bg-white dark:bg-surface-dark border border-divider dark:border-divider-dark rounded-2xl text-sm font-bold text-ink dark:text-ink-dark focus:outline-none focus:ring-2 focus:ring-primary/30 shadow-sm"
        >
          {orderedCrops.map((c) => {
            const cropName = c.name || c.name_en || c.crop_id;
            const cropKn = c.kannada_name || c.name_kn || cropName;
            const cropHi = c.hindi_name || c.name_hi || cropName;
            const label =
              language === "kn"
                ? cropKn !== cropName ? `${cropKn} (${cropName})` : cropName
                : language === "hi"
                ? cropHi !== cropName ? `${cropHi} (${cropName})` : cropName
                : cropName;
            return (
              <option key={cropName} value={cropName}>
                {label} — {getCategoryLabel(c.category)} ({formatUnit(c.unit)})
              </option>
            );
          })}
        </select>
      </div>

      {/* Search Input */}
      <div className="relative">
        <span className="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-muted text-[20px]">
          search
        </span>
        <input
          type="text"
          value={searchTerm}
          onChange={(e) => {
            setSearchTerm(e.target.value);
            setDisplayCount(24);
          }}
          placeholder={t.searchCrop}
          className="w-full pl-10 pr-4 py-3 bg-white dark:bg-surface-dark border border-divider dark:border-divider-dark rounded-2xl text-sm font-bold text-ink dark:text-ink-dark focus:outline-none focus:ring-2 focus:ring-primary/30"
        />
        {searchTerm && (
          <button
            type="button"
            onClick={() => setSearchTerm("")}
            className="absolute right-3.5 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink"
          >
            ✕
          </button>
        )}
      </div>

      {/* Category Pills */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none select-none">
        {categories.map((cat) => {
          const isActive = selectedCategory === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => {
                setSelectedCategory(cat.id);
                setDisplayCount(24);
              }}
              className={`px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-all ${
                isActive
                  ? "bg-primary text-white shadow-sm"
                  : "bg-surface-low dark:bg-surface-low-dark text-ink-muted hover:text-ink border border-divider/60"
              }`}
            >
              {cat.label}
            </button>
          );
        })}
      </div>

      {/* Crop Cards Grid */}
      {filteredCrops.length === 0 ? (
        <EmptyState
          icon="search_off"
          title={t.noMarketData}
          description={
            debouncedSearchTerm
              ? `No crops matched "${debouncedSearchTerm}". Try another name or reset filters.`
              : "No crops available in this category yet."
          }
          actionLabel={
            debouncedSearchTerm || selectedCategory !== "all"
              ? language === "kn"
                ? "ಫಿಲ್ಟರ್ ತೆರವುಗೊಳಿಸಿ"
                : language === "hi"
                ? "फ़िल्टर साफ़ करें"
                : "Clear Filters"
              : undefined
          }
          onAction={() => {
            setSearchTerm("");
            setSelectedCategory("all");
          }}
        />
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-h-[380px] overflow-y-auto pr-1">
          {visibleCrops.map((c) => {
            const cropName = c.name || c.name_en || c.crop_id;
            const cropKn = c.kannada_name || c.name_kn || cropName;
            const cropHi = c.hindi_name || c.name_hi || cropName;
            const reportingCount = c.reporting_mandis_count ?? c.reporting_markets_count ?? 0;

            const isSelected = selectedCrop.toLowerCase() === cropName.toLowerCase();
            const IconComp = getCropIconComponent(cropName, c.category);
            const localizedName =
              language === "kn"
                ? cropKn
                : language === "hi"
                ? cropHi
                : cropName;
            const showEnglishSub = language !== "en" && localizedName !== cropName;

            return (
              <button
                key={cropName}
                type="button"
                onClick={() => onSelectCrop(cropName)}
                className={`p-3 rounded-2xl border text-left flex flex-col justify-between gap-2.5 h-full min-h-[126px] transition-all touch-press ${
                  isSelected
                    ? "bg-primary-tint/30 dark:bg-primary/20 border-2 border-primary ring-2 ring-primary/20 shadow-sm"
                    : "bg-white dark:bg-surface-dark border-divider dark:border-divider-dark hover:border-primary/40"
                }`}
              >
                <div className="flex items-start justify-between gap-1.5 w-full">
                  <div className="w-9 h-9 rounded-xl bg-surface-low dark:bg-surface-low-dark flex items-center justify-center shrink-0">
                    <IconComp size={20} className={isSelected ? "text-primary" : "text-ink"} />
                  </div>
                  {reportingCount > 0 && (
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-surface-low dark:bg-surface-low-dark text-ink-muted whitespace-nowrap shrink-0">
                      {formatMarketBadge(reportingCount)}
                    </span>
                  )}
                </div>

                <div className="min-w-0 flex-1 flex flex-col justify-center">
                  <div className="font-extrabold text-[13px] leading-snug text-ink dark:text-ink-dark line-clamp-2 break-words">
                    {localizedName}
                  </div>
                  {showEnglishSub && (
                    <div className="text-[10px] leading-tight text-ink-muted dark:text-ink-muted-dark line-clamp-1 mt-0.5">
                      {cropName}
                    </div>
                  )}
                </div>

                <div className="text-[10px] text-ink-muted flex items-center justify-between gap-2 min-w-0 w-full pt-1 border-t border-divider/40">
                  <span className="shrink-0 font-semibold">{formatUnit(c.unit)}</span>
                  {c.category && (
                    <span className="truncate text-right" title={getCategoryLabel(c.category)}>
                      {getCategoryLabel(c.category)}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Show more button if filtered count exceeds displayCount */}
      {filteredCrops.length > displayCount && (
        <button
          type="button"
          onClick={() => setDisplayCount((prev) => prev + 24)}
          className="w-full py-2 bg-surface-low hover:bg-surface-high border border-divider/60 rounded-xl text-xs font-bold text-ink transition-colors"
        >
          {language === "kn"
            ? `+${filteredCrops.length - displayCount} ಇನ್ನಷ್ಟು ಬೆಳೆಗಳು`
            : language === "hi"
            ? `+${filteredCrops.length - displayCount} और फसलें`
            : `+${filteredCrops.length - displayCount} more crops`}
        </button>
      )}
    </div>
  );
};
