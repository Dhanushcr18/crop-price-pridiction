"use client";

import React, { useState, useEffect } from "react";
import { Header } from "../../components/Header";
import { BottomNav } from "../../components/BottomNav";
import { ConfidenceBadge } from "../../components/ui/ConfidenceBadge";
import { SourceBadge } from "../../components/ui/SourceBadge";
import { Language, HealthResponse, ModelReportResponse } from "../../types/api";
import { translations } from "../../i18n/translations";
import { getHealth, getModelReport } from "../../lib/api";

export default function TransparencyPage() {
  const [language, setLanguage] = useState<Language>("kn");
  const t = translations[language];

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [report, setReport] = useState<ModelReportResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const savedLang = localStorage.getItem("fsa_lang") as Language;
      if (savedLang && ["en", "hi", "kn"].includes(savedLang)) {
        setLanguage(savedLang);
      }
    }

    getHealth()
      .then((h) => setHealth(h))
      .catch((e) => console.warn(e));

    getModelReport()
      .then((rep) => {
        setReport(rep);
        setLoading(false);
      })
      .catch((err) => {
        console.error("Failed loading model report:", err);
        setLoading(false);
      });
  }, []);

  const handleLanguageChange = (newLang: Language) => {
    setLanguage(newLang);
    if (typeof window !== "undefined") {
      localStorage.setItem("fsa_lang", newLang);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-cream dark:bg-cream-dark text-ink dark:text-ink-dark">
      <Header
        language={language}
        onLanguageChange={handleLanguageChange}
        health={health}
      />

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6 min-w-0 page-transition">
        <div className="space-y-1.5">
          <h2 className="text-2xl sm:text-3xl font-bold text-ink dark:text-ink-dark tracking-tight">
            {t.reliabilityTitle}
          </h2>
          <p className="text-sm sm:text-base text-ink-muted dark:text-ink-muted-dark leading-relaxed max-w-3xl">
            {t.reliabilitySubtitle}
          </p>
        </div>

        {loading ? (
          <div className="p-8 text-center text-sm font-semibold text-ink-muted animate-pulse bg-white dark:bg-surface-dark border border-divider dark:border-divider-dark rounded-2xl shadow-card">
            Loading validation metrics from model registry...
          </div>
        ) : report ? (
          <div className="space-y-6">
            {/* 1. TRAFFIC LIGHT STATUS PER HORIZON */}
            <section className="space-y-3">
              <h3 className="font-bold text-lg text-ink dark:text-ink-dark">
                {t.trafficLightTitle}
              </h3>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch">
                {[
                  { days: "7d", label: t.horizon7d, level: "low" as const, reason: "Naive baseline is sticky in 7-day spot pricing" },
                  { days: "14d", label: t.horizon14d, level: "medium" as const, reason: "Captures arrival trend shifts" },
                  { days: "30d", label: t.horizon30d, level: "high" as const, reason: "Decisively outperforms naive baseline" },
                ].map((item) => (
                  <article
                    key={item.days}
                    className="h-full p-5 rounded-2xl bg-white dark:bg-surface-dark border border-divider dark:border-divider-dark shadow-card flex flex-col justify-between gap-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-bold text-base text-ink dark:text-ink-dark">
                        {item.label}
                      </span>
                      <ConfidenceBadge
                        level={item.level}
                        label={
                          item.level === "high"
                            ? t.confidenceHigh
                            : item.level === "medium"
                            ? t.confidenceMedium
                            : t.confidenceLow
                        }
                      />
                    </div>
                    <p className="text-xs sm:text-sm text-ink-muted dark:text-ink-muted-dark leading-relaxed">
                      {item.reason}
                    </p>
                  </article>
                ))}
              </div>
            </section>

            {/* 2. BASELINE COMPARISON TABLE (Model vs Tomorrow = Today) */}
            <section className="bg-white dark:bg-surface-dark border border-divider dark:border-divider-dark rounded-2xl p-5 sm:p-6 shadow-card space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-0.5">
                  <h3 className="font-bold text-lg text-ink dark:text-ink-dark">
                    {t.baselineComparisonTitle}
                  </h3>
                  <p className="text-xs sm:text-sm text-ink-muted dark:text-ink-muted-dark">
                    {t.baselineComparisonDesc}
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-surface-low dark:bg-surface-low-dark border border-divider dark:border-divider-dark text-[11px] font-semibold text-ink-muted">
                  Rolling Backtest Audit
                </span>
              </div>

              <div className="overflow-x-auto rounded-xl border border-divider/70 dark:border-divider-dark">
                <table className="w-full text-left text-xs sm:text-sm tabular-nums">
                  <thead className="bg-surface-low dark:bg-surface-low-dark">
                    <tr className="border-b border-divider dark:border-divider-dark text-ink-muted dark:text-ink-muted-dark">
                      <th className="py-3 px-4 font-semibold">{t.colHorizon}</th>
                      <th className="py-3 px-4 font-semibold">{t.colModelError}</th>
                      <th className="py-3 px-4 font-semibold">{t.colSimpleGuessError}</th>
                      <th className="py-3 px-4 font-semibold">{t.colOutcome}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-divider/50 dark:divide-divider-dark">
                    {report.metrics_table.map((row) => (
                      <tr key={row.horizon} className="hover:bg-surface-low/60 dark:hover:bg-surface-low-dark/50 transition-colors">
                        <td className="py-3 px-4 font-bold text-ink dark:text-ink-dark">
                          {row.horizon}
                        </td>
                        <td className="py-3 px-4 font-semibold text-ink dark:text-ink-dark">
                          ₹{Math.round(row.lgb_p50_mae)} / qtl
                        </td>
                        <td className="py-3 px-4 text-ink-muted dark:text-ink-muted-dark">
                          ₹{Math.round(row.naive_mae)} / qtl
                        </td>
                        <td className="py-3 px-4">
                          {row.beats_naive ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-primary-tint text-official-ink text-xs font-semibold">
                              <span className="material-symbols-outlined text-[14px]">check_circle</span>
                              {t.beatsSimpleGuess}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-caution-light text-[#6B3700] text-xs font-semibold">
                              <span className="material-symbols-outlined text-[14px]">warning</span>
                              {t.doesNotBeatSimpleGuess}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* 3. COVERAGE AUDIT (Target 70-90%) */}
            <section className="bg-white dark:bg-surface-dark border border-divider dark:border-divider-dark rounded-2xl p-5 sm:p-6 shadow-card space-y-4">
              <div className="space-y-0.5">
                <h3 className="font-bold text-lg text-ink dark:text-ink-dark">
                  {t.coverageTitle}
                </h3>
                <p className="text-xs sm:text-sm text-ink-muted dark:text-ink-muted-dark">
                  {t.coverageDesc}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {report.coverage_audit.map((aud) => (
                  <div
                    key={aud.horizon}
                    className="p-4 rounded-xl bg-surface-low dark:bg-surface-low-dark border border-divider/70 dark:border-divider-dark space-y-1"
                  >
                    <span className="text-xs font-semibold text-ink-muted dark:text-ink-muted-dark block">
                      {aud.horizon} {language === "kn" ? "ದಿನ" : "Days"}
                    </span>
                    <span className="text-2xl font-bold text-primary dark:text-primary-dark tabular-nums block">
                      {Math.round(aud.coverage_pct)}%
                    </span>
                    <span className="text-xs text-ink-muted dark:text-ink-muted-dark block">
                      {aud.target_band}
                    </span>
                  </div>
                ))}
              </div>
            </section>

            {/* 4. ASSUMPTIONS VS MEASURED DATA */}
            <section className="bg-white dark:bg-surface-dark border border-divider dark:border-divider-dark rounded-2xl p-5 sm:p-6 shadow-card space-y-4">
              <div className="space-y-0.5">
                <h3 className="font-bold text-lg text-ink dark:text-ink-dark">
                  {t.assumptionsTitle}
                </h3>
                <p className="text-xs sm:text-sm text-ink-muted dark:text-ink-muted-dark leading-relaxed">
                  {t.assumptionsDesc}
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs sm:text-sm">
                <div className="p-3.5 rounded-xl bg-surface-low dark:bg-surface-low-dark border border-divider/60 flex items-center justify-between gap-2">
                  <span className="font-semibold text-ink dark:text-ink-dark">
                    Agmarknet Modal & Arrival Prices
                  </span>
                  <SourceBadge source="measured" label={t.sourceMeasured} />
                </div>
                <div className="p-3.5 rounded-xl bg-surface-low dark:bg-surface-low-dark border border-divider/60 flex items-center justify-between gap-2">
                  <span className="font-semibold text-ink dark:text-ink-dark">
                    District Weather & Rainfall
                  </span>
                  <SourceBadge source="measured" label={t.sourceMeasured} />
                </div>
                <div className="p-3.5 rounded-xl bg-surface-low dark:bg-surface-low-dark border border-divider/60 flex items-center justify-between gap-2">
                  <span className="font-semibold text-ink dark:text-ink-dark">
                    Freight Rate: ₹{report.assumptions?.transport_rate_per_km_qtl || 1.6}/km/qtl
                  </span>
                  <SourceBadge source="assumption" label={t.sourceAssumption} />
                </div>
                <div className="p-3.5 rounded-xl bg-surface-low dark:bg-surface-low-dark border border-divider/60 flex items-center justify-between gap-2">
                  <span className="font-semibold text-ink dark:text-ink-dark">
                    APMC Cess: {report.assumptions?.mandi_fee_pct || 1.5}% + Hamali: {report.assumptions?.commission_pct || 2.0}%
                  </span>
                  <SourceBadge source="assumption" label={t.sourceAssumption} />
                </div>
              </div>
            </section>

            {/* 5. KNOWN LIMITATIONS */}
            <section className="bg-white dark:bg-surface-dark border border-divider dark:border-divider-dark rounded-2xl p-5 sm:p-6 shadow-card space-y-3">
              <h3 className="font-bold text-lg text-ink dark:text-ink-dark">
                {t.limitsTitle}
              </h3>
              <ul className="list-disc pl-5 space-y-1.5 text-xs sm:text-sm text-ink-muted dark:text-ink-muted-dark leading-relaxed">
                {report.limitations.map((lim, idx) => (
                  <li key={idx}>{lim}</li>
                ))}
              </ul>
            </section>
          </div>
        ) : (
          <div className="p-6 text-center text-sm text-risk bg-white dark:bg-surface-dark border border-divider dark:border-divider-dark rounded-2xl shadow-card">
            Unable to connect to model report service.
          </div>
        )}
      </main>

      <BottomNav language={language} />
    </div>
  );
}
