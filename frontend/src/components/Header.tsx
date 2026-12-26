import React, { useState, useEffect } from "react";
import Link from "next/link";
import { Language, HealthResponse, FarmerProfile } from "../types/api";
import { translations } from "../i18n/translations";
import { LanguageSwitcher } from "./ui/LanguageSwitcher";
import { AlertBanner } from "./ui/AlertBanner";
import { logoutFarmer } from "../lib/api";

export interface HeaderProps {
  language: Language;
  onLanguageChange: (lang: Language) => void;
  onOpenSettings?: () => void;
  health?: HealthResponse | null;
  hideLanguageSwitcher?: boolean;
  onLogoClick?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  language,
  onLanguageChange,
  onOpenSettings,
  health,
  hideLanguageSwitcher = false,
  onLogoClick,
}) => {
  const t = translations[language];
  const [isOnline, setIsOnline] = useState(true);
  const [farmer, setFarmer] = useState<FarmerProfile | null>(null);

  const isSynthetic = health?.is_synthetic === true;
  const isStale = health?.is_stale ?? false;
  const lastDate = health?.last_data_date ?? "2026-11-03";

  useEffect(() => {
    if (typeof window !== "undefined") {
      setIsOnline(navigator.onLine);
      const savedFarmer = localStorage.getItem("fsa_farmer");
      if (savedFarmer) {
        try {
          setFarmer(JSON.parse(savedFarmer));
        } catch {
          setFarmer(null);
        }
      }
      const handleOnline = () => setIsOnline(true);
      const handleOffline = () => setIsOnline(false);

      window.addEventListener("online", handleOnline);
      window.addEventListener("offline", handleOffline);

      return () => {
        window.removeEventListener("online", handleOnline);
        window.removeEventListener("offline", handleOffline);
      };
    }
  }, []);

  const handleLogout = async () => {
    if (typeof window !== "undefined") {
      const token = localStorage.getItem("fsa_auth_token") || "";
      localStorage.removeItem("fsa_auth_token");
      localStorage.removeItem("fsa_farmer");
      setFarmer(null);
      if (token) {
        await logoutFarmer(token);
      }
    }
  };

  return (
    <header className="sticky top-0 z-40 bg-white dark:bg-surface-dark border-b border-divider dark:border-divider-dark select-none shadow-touch">
      {/* 1. SYNTHETIC DATA BANNER (Strict Hard Rule: On Every Screen, Non-Dismissible) */}
      {isSynthetic && (
        <AlertBanner type="synthetic" message={t.syntheticBanner} />
      )}

      {/* 2. STALE DATA BANNER (Yellow Warning if last data > 3 days) */}
      {isStale && (
        <AlertBanner
          type="stale"
          message={t.staleDataBanner.replace("{date}", lastDate)}
        />
      )}

      {/* 3. OFFLINE BANNER */}
      {!isOnline && <AlertBanner type="offline" message={t.offlineBanner} />}

      {/* Main Bar: Logo, Online Dot, Language Switcher, Settings */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex items-center justify-between gap-3">
        {/* Brand */}
        <Link
          href="/"
          onClick={() => {
            if (onLogoClick) onLogoClick();
          }}
          className="flex items-center gap-3 min-w-0 focus:outline-none group"
        >
          <div className="w-11 h-11 rounded-2xl bg-primary border border-primary/20 flex items-center justify-center shadow-touch p-1.5 shrink-0 overflow-hidden transition-transform duration-fast group-hover:scale-[1.03]">
            <img
              src="/logo-mark.webp"
              alt={t.appName}
              width={36}
              height={36}
              decoding="async"
              className="w-full h-full object-contain brightness-0 invert"
            />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <h1 className="font-bold text-base sm:text-lg text-ink dark:text-ink-dark truncate leading-tight tracking-tight">
                {t.appName}
              </h1>
              <span className="hidden md:inline text-divider dark:text-divider-dark" aria-hidden="true">
                |
              </span>
              <span className="hidden md:inline text-sm font-semibold text-official dark:text-primary-dark truncate">
                {language === "kn" ? "Farmer Sell Advisor" : "ರೈತ ಮಾರಾಟ ಸಲಹೆಗಾರ"}
              </span>
            </div>
            <div className="flex items-center gap-1.5 mt-0.5">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  isOnline ? "bg-primary" : "bg-caution"
                }`}
                title={isOnline ? t.online : t.offline}
              />
              <span className="text-[11px] font-semibold text-official dark:text-primary-dark truncate">
                {isOnline
                  ? language === "kn"
                    ? "ಲೈವ್ ಕರ್ನಾಟಕ APMC ಸಿಂಕ್"
                    : language === "hi"
                    ? "लाइव कर्नाटक APMC सिंक"
                    : "Live Karnataka APMC Sync"
                  : t.offline}
              </span>
            </div>
          </div>
        </Link>

        {/* Right Controls: Account/Login, Language Switcher & Settings */}
        <div className="flex items-center gap-2 shrink-0">
          {!hideLanguageSwitcher && (
            <LanguageSwitcher
              currentLanguage={language}
              onLanguageChange={onLanguageChange}
            />
          )}

          {farmer ? (
            <div className="flex items-center gap-1.5 bg-primary-tint dark:bg-primary/20 border border-primary/25 rounded-xl px-3 min-h-[44px]">
              <span className="material-symbols-outlined text-primary text-[18px]">
                account_circle
              </span>
              <span className="text-xs font-bold text-official dark:text-primary-dark max-w-[90px] truncate hidden sm:inline">
                {farmer.name}
              </span>
              <button
                type="button"
                onClick={handleLogout}
                title={language === "kn" ? "ಲಾಗ್ ಔಟ್" : language === "hi" ? "लॉग आउट" : "Log out"}
                className="text-[11px] font-bold text-ink-muted hover:text-risk px-1 transition-colors"
              >
                {language === "kn" ? "ನಿರ್ಗಮಿಸಿ" : language === "hi" ? "लॉग आउट" : "Logout"}
              </button>
            </div>
          ) : (
            <Link
              href="/login"
              className="min-h-[44px] px-3.5 rounded-xl bg-white dark:bg-surface-low-dark border border-divider dark:border-divider-dark hover:bg-surface-low text-ink dark:text-ink-dark text-xs font-bold flex items-center gap-1.5 shadow-touch transition-colors"
            >
              <span className="material-symbols-outlined text-[18px] text-official dark:text-primary-dark">
                person
              </span>
              <span className="hidden sm:inline">
                {language === "kn" ? "ಲಾಗಿನ್" : language === "hi" ? "लॉगिन" : "Login"}
              </span>
            </Link>
          )}

          {onOpenSettings && (
            <button
              type="button"
              aria-label={t.settings}
              onClick={onOpenSettings}
              className="w-11 h-11 rounded-xl bg-white dark:bg-surface-low-dark border border-divider dark:border-divider-dark hover:bg-surface-low flex items-center justify-center text-ink-muted hover:text-ink dark:text-ink-muted-dark dark:hover:text-ink-dark transition-colors shadow-touch touch-press"
            >
              <span className="material-symbols-outlined text-[20px]">
                settings
              </span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
};
