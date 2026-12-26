import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Language } from "../types/api";
import { translations } from "../i18n/translations";

export interface BottomNavProps {
  language: Language;
}

export const BottomNav: React.FC<BottomNavProps> = ({ language }) => {
  const pathname = usePathname();
  const t = translations[language];

  const navItems = [
    {
      href: "/",
      label: t.tabAdvice,
      icon: "insights",
      isActive: pathname === "/",
    },
    {
      href: "/area-overview",
      label: language === "kn" ? "ವಿಸ್ತೀರ್ಣ" : language === "hi" ? "क्षेत्र" : "Area Overview",
      icon: "bar_chart",
      isActive: pathname === "/area-overview",
    },
    {
      href: "/history",
      label: t.tabHistory,
      icon: "history",
      isActive: pathname === "/history",
    },
    {
      href: "/transparency",
      label: t.tabReliability,
      icon: "verified",
      isActive: pathname === "/transparency",
    },
    {
      href: "/help",
      label: t.tabHelp,
      icon: "help_outline",
      isActive: pathname === "/help",
    },
  ];

  return (
    <nav
      aria-label="Main Navigation"
      className="sticky bottom-0 z-40 w-full bg-white dark:bg-surface-dark border-t border-divider dark:border-divider-dark select-none shadow-elevated"
    >
      <div className="max-w-7xl mx-auto grid grid-cols-5 gap-1 sm:gap-2 px-2 sm:px-6 lg:px-8 py-1.5">
        {navItems.map((item) => {
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={item.isActive ? "page" : undefined}
              className={`flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-2 min-h-[56px] px-2 rounded-xl transition-colors duration-fast ${
                item.isActive
                  ? "bg-primary-tint dark:bg-primary/20 text-official dark:text-primary-dark font-bold"
                  : "text-ink-muted hover:bg-surface-low hover:text-ink dark:text-ink-muted-dark dark:hover:bg-surface-low-dark dark:hover:text-ink-dark font-semibold"
              }`}
            >
              <span
                className={`material-symbols-outlined text-[22px] ${
                  item.isActive ? "text-primary dark:text-primary-dark" : ""
                }`}
              >
                {item.icon}
              </span>
              <span className="text-[11px] sm:text-sm leading-tight truncate max-w-full">
                {item.label}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
};

