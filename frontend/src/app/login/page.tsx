"use client";

import React, { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Header } from "../../components/Header";
import { Button } from "../../components/ui/Button";
import { Language, HealthResponse } from "../../types/api";
import { loginFarmer, registerFarmer, getHealth } from "../../lib/api";

const MANDI_OPTIONS = [
  "Bengaluru (Yeshwanthpur)",
  "Chikkaballapur",
  "Kolar",
];

const UI_COPY = {
  en: {
    loginTab: "Farmer Login",
    registerTab: "Create Account",
    subtitle: "Access your saved mandi preferences and market alerts",
    nameLabel: "Full Name",
    namePlaceholder: "e.g. Ramesh Gowda",
    phoneLabel: "Mobile Number",
    phonePlaceholder: "10-digit mobile number",
    pinLabel: "4–6 Digit PIN / Password",
    pinPlaceholder: "Enter PIN (min 4 characters)",
    confirmPinLabel: "Confirm PIN / Password",
    confirmPinPlaceholder: "Re-enter PIN",
    mandiLabel: "Preferred APMC Mandi (Optional)",
    loginBtn: "Log In",
    registerBtn: "Create Farmer Account",
    loggingIn: "Logging in...",
    registering: "Creating account...",
    pinMismatch: "PINs do not match.",
    guestLink: "Continue without account (Guest)",
  },
  kn: {
    loginTab: "ರೈತ ಲಾಗಿನ್",
    registerTab: "ಹೊಸ ಖಾತೆ ತೆರೆಯಿರಿ",
    subtitle: "ನಿಮ್ಮ ಮಾರುಕಟ್ಟೆ ಮತ್ತು ಬೆಳೆ ವಿವರಗಳನ್ನು ಉಳಿಸಿ",
    nameLabel: "ರೈತರ ಹೆಸರು",
    namePlaceholder: "ಉದಾ. ರಮೇಶ್ ಗೌಡ",
    phoneLabel: "ಮೊಬೈಲ್ ಸಂಖ್ಯೆ",
    phonePlaceholder: "10 ಅಂಕಿಯ ಮೊಬೈಲ್ ಸಂಖ್ಯೆ",
    pinLabel: "4–6 ಅಂಕಿಯ ಪಿನ್ / ಪಾಸ್‌ವರ್ಡ್",
    pinPlaceholder: "ಪಿನ್ ನಮೂದಿಸಿ (ಕನಿಷ್ಠ 4 ಅಕ್ಷರ)",
    confirmPinLabel: "ಪಿನ್ ಖಚಿತಪಡಿಸಿ",
    confirmPinPlaceholder: "ಮತ್ತೊಮ್ಮೆ ಪಿನ್ ನಮೂದಿಸಿ",
    mandiLabel: "ನಿಮ್ಮ ಹತ್ತಿರದ ಮಂಡಿ (ಐಚ್ಛಿಕ)",
    loginBtn: "ಲಾಗಿನ್ ಮಾಡಿ",
    registerBtn: "ಖಾತೆ ರಚಿಸಿ",
    loggingIn: "ಲಾಗಿನ್ ಆಗುತ್ತಿದೆ...",
    registering: "ಖಾತೆ ರಚಿಸಲಾಗುತ್ತಿದೆ...",
    pinMismatch: "ಪಿನ್‌ಗಳು ಹೊಂದಿಕೆಯಾಗುತ್ತಿಲ್ಲ.",
    guestLink: "ಖಾತೆ ಇಲ್ಲದೆ ಮುಂದುವರಿಸಿ (Guest)",
  },
  hi: {
    loginTab: "किसान लॉगिन",
    registerTab: "नया खाता बनाएं",
    subtitle: "अपनी पसंदीदा मंडी और फसल जानकारी सहेजें",
    nameLabel: "पूरा नाम",
    namePlaceholder: "जैसे रमेश गौड़ा",
    phoneLabel: "मोबाइल नंबर",
    phonePlaceholder: "10 अंकों का मोबाइल नंबर",
    pinLabel: "4–6 अंकों का पिन / पासवर्ड",
    pinPlaceholder: "पिन दर्ज करें (न्यूनतम 4 अक्षर)",
    confirmPinLabel: "पिन की पुष्टि करें",
    confirmPinPlaceholder: "पिन दोबारा दर्ज करें",
    mandiLabel: "पसंदीदा मंडी (वैकल्पिक)",
    loginBtn: "लॉग इन करें",
    registerBtn: "किसान खाता बनाएं",
    loggingIn: "लॉग इन हो रहा है...",
    registering: "खाता बन रहा है...",
    pinMismatch: "पिन मेल नहीं खाते।",
    guestLink: "बिना खाते के जारी रखें (Guest)",
  },
};

export default function LoginPage() {
  const router = useRouter();
  const [language, setLanguage] = useState<Language>("kn");
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [mode, setMode] = useState<"login" | "register">("login");

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [defaultMandi, setDefaultMandi] = useState(MANDI_OPTIONS[0]);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const savedLang = localStorage.getItem("fsa_lang") as Language | null;
      if (savedLang && ["kn", "hi", "en"].includes(savedLang)) {
        setLanguage(savedLang);
      }
      const existingToken = localStorage.getItem("fsa_auth_token");
      if (existingToken) {
        router.replace("/");
      }
    }
    getHealth().then(setHealth).catch(() => {});
  }, [router]);

  const handleLanguageChange = (newLang: Language) => {
    setLanguage(newLang);
    if (typeof window !== "undefined") {
      localStorage.setItem("fsa_lang", newLang);
    }
  };

  const copy = UI_COPY[language] || UI_COPY.en;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (mode === "register" && pin !== confirmPin) {
      setErrorMsg(copy.pinMismatch);
      return;
    }

    setLoading(true);
    try {
      const authRes =
        mode === "login"
          ? await loginFarmer({ phone, pin })
          : await registerFarmer({
              name,
              phone,
              pin,
              default_mandi: defaultMandi,
            });

      if (typeof window !== "undefined") {
        localStorage.setItem("fsa_auth_token", authRes.token);
        localStorage.setItem("fsa_farmer", JSON.stringify(authRes.farmer));
        localStorage.setItem("fsa_welcomed", "true");
      }
      router.push("/");
    } catch (err: any) {
      setErrorMsg(err?.message || "Authentication failed. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-canvas dark:bg-canvas-dark text-ink dark:text-ink-dark">
      <Header
        language={language}
        onLanguageChange={handleLanguageChange}
        health={health}
      />

      <main className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-md bg-white dark:bg-surface-dark border border-divider dark:border-divider-dark rounded-3xl p-6 sm:p-8 shadow-sm space-y-6">
          <div className="text-center space-y-1">
            <div className="w-16 h-16 mx-auto rounded-2xl bg-white border border-divider/70 dark:border-divider-dark shadow-sm flex items-center justify-center p-1.5 mb-2">
              <img
                src="/logo-mark.webp"
                alt="Farmer Sell Advisor"
                width={52}
                height={52}
                loading="lazy"
                decoding="async"
                className="w-full h-full object-contain"
              />
            </div>
            <h2 className="text-2xl font-black">
              {mode === "login" ? copy.loginTab : copy.registerTab}
            </h2>
            <p className="text-sm text-ink-muted dark:text-ink-muted-dark">
              {copy.subtitle}
            </p>
          </div>

          {/* Tabs */}
          <div className="grid grid-cols-2 gap-2 p-1.5 bg-surface-low dark:bg-surface-low-dark rounded-2xl border border-divider dark:border-divider-dark">
            <button
              type="button"
              onClick={() => {
                setMode("login");
                setErrorMsg(null);
              }}
              className={`py-2.5 px-3 rounded-xl text-sm font-bold transition-colors ${
                mode === "login"
                  ? "bg-primary text-white shadow-sm"
                  : "text-ink-muted hover:text-ink dark:text-ink-muted-dark"
              }`}
            >
              {copy.loginTab}
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("register");
                setErrorMsg(null);
              }}
              className={`py-2.5 px-3 rounded-xl text-sm font-bold transition-colors ${
                mode === "register"
                  ? "bg-primary text-white shadow-sm"
                  : "text-ink-muted hover:text-ink dark:text-ink-muted-dark"
              }`}
            >
              {copy.registerTab}
            </button>
          </div>

          {errorMsg && (
            <div className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-sm font-semibold">
              {errorMsg}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === "register" && (
              <div className="space-y-1.5">
                <label className="text-xs font-extrabold uppercase tracking-wider text-ink-muted">
                  {copy.nameLabel}
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={copy.namePlaceholder}
                  className="w-full px-4 py-3 bg-surface-low dark:bg-surface-low-dark border border-divider dark:border-divider-dark rounded-2xl text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-xs font-extrabold uppercase tracking-wider text-ink-muted">
                {copy.phoneLabel}
              </label>
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder={copy.phonePlaceholder}
                className="w-full px-4 py-3 bg-surface-low dark:bg-surface-low-dark border border-divider dark:border-divider-dark rounded-2xl text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-extrabold uppercase tracking-wider text-ink-muted">
                {copy.pinLabel}
              </label>
              <input
                type="password"
                required
                minLength={4}
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                placeholder={copy.pinPlaceholder}
                className="w-full px-4 py-3 bg-surface-low dark:bg-surface-low-dark border border-divider dark:border-divider-dark rounded-2xl text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>

            {mode === "register" && (
              <>
                <div className="space-y-1.5">
                  <label className="text-xs font-extrabold uppercase tracking-wider text-ink-muted">
                    {copy.confirmPinLabel}
                  </label>
                  <input
                    type="password"
                    required
                    minLength={4}
                    value={confirmPin}
                    onChange={(e) => setConfirmPin(e.target.value)}
                    placeholder={copy.confirmPinPlaceholder}
                    className="w-full px-4 py-3 bg-surface-low dark:bg-surface-low-dark border border-divider dark:border-divider-dark rounded-2xl text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-extrabold uppercase tracking-wider text-ink-muted">
                    {copy.mandiLabel}
                  </label>
                  <select
                    value={defaultMandi}
                    onChange={(e) => setDefaultMandi(e.target.value)}
                    className="w-full px-4 py-3 bg-surface-low dark:bg-surface-low-dark border border-divider dark:border-divider-dark rounded-2xl text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-primary/30"
                  >
                    {MANDI_OPTIONS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}

            <Button
              type="submit"
              variant="primary"
              className="w-full"
              disabled={loading}
            >
              {loading
                ? mode === "login"
                  ? copy.loggingIn
                  : copy.registering
                : mode === "login"
                ? copy.loginBtn
                : copy.registerBtn}
            </Button>
          </form>

          <div className="text-center pt-2 border-t border-divider dark:border-divider-dark">
            <Link
              href="/"
              className="text-sm font-bold text-primary hover:underline"
            >
              {copy.guestLink}
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
