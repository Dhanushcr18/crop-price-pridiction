import React from "react";
import { Language } from "../../types/api";

export interface LanguageSwitcherProps {
  currentLanguage: Language;
  onLanguageChange: (lang: Language) => void;
  className?: string;
}

export const LanguageSwitcher: React.FC<LanguageSwitcherProps> = ({
  currentLanguage,
  onLanguageChange,
  className = "",
}) => {
  const languages: { code: Language; nativeLabel: string }[] = [
    { code: "en", nativeLabel: "EN" },
    { code: "hi", nativeLabel: "हिं" },
    { code: "kn", nativeLabel: "ಕ" },
  ];

  return (
    <div
      role="radiogroup"
      aria-label="Select language"
      className={`inline-flex items-center p-1 bg-surface-mid dark:bg-surface-low-dark border border-divider dark:border-divider-dark rounded-xl select-none gap-0.5 ${className}`}
    >
      {languages.map((item) => {
        const isSelected = currentLanguage === item.code;
        return (
          <button
            key={item.code}
            type="button"
            role="radio"
            aria-checked={isSelected}
            onClick={() => onLanguageChange(item.code)}
            className={`min-h-[36px] min-w-[38px] px-2.5 py-1 rounded-lg text-xs font-bold transition-colors duration-fast select-none touch-press ${
              isSelected
                ? "bg-primary text-white shadow-touch"
                : "text-ink hover:bg-surface-low dark:text-ink-muted-dark dark:hover:text-ink-dark"
            }`}
          >
            {item.nativeLabel}
          </button>
        );
      })}
    </div>
  );
};

