"use client";

import React, { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Header } from "../../components/Header";
import { BottomNav } from "../../components/BottomNav";
import { CropAreaOverview } from "../../components/CropAreaOverview";
import { Language, HealthResponse } from "../../types/api";
import { getHealth } from "../../lib/api";

export default function AreaOverviewPage() {
  const router = useRouter();
  const [language, setLanguage] = useState<Language>("kn");
  const [health, setHealth] = useState<HealthResponse | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const savedLang = localStorage.getItem("fsa_lang") as Language;
      if (savedLang && ["en", "hi", "kn"].includes(savedLang)) {
        setLanguage(savedLang);
      }
    }
    getHealth()
      .then((h) => setHealth(h))
      .catch(() => {});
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

      <main className="flex-1 w-full max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-6">
        <CropAreaOverview
          language={language}
          onGoToCropArea={() => router.push("/area")}
        />
      </main>

      <BottomNav language={language} />
    </div>
  );
}
