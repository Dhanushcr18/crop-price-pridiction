import { Language } from "../types/api";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

let activeAudio: HTMLAudioElement | null = null;
let activeObjectUrl: string | null = null;
let activeAbortController: AbortController | null = null;
let activeSessionId = 0;

export function cleanSpeechText(text: string, language: Language): string {
  let s = (text || "").trim();
  if (language === "kn") {
    s = s
      .replace(/₹/g, " ರೂಪಾಯಿ ")
      .replace(/\bquintals?\b/gi, "ಕ್ವಿಂಟಾಲ್")
      .replace(/\bacres?\b/gi, "ಎಕರೆ")
      .replace(/\bmodal\s+price\b/gi, "ಮಾದರಿ ಬೆಲೆ");
  } else if (language === "hi") {
    s = s
      .replace(/₹/g, " रुपये ")
      .replace(/\bquintals?\b/gi, "क्विंटल")
      .replace(/\bacres?\b/gi, "एकड़");
  } else {
    s = s.replace(/₹/g, " rupees ");
  }
  return s
    .replace(/[•|]/g, ", ")
    .replace(/[*#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function stopSpeech(): void {
  activeSessionId += 1;

  if (activeAbortController) {
    activeAbortController.abort();
    activeAbortController = null;
  }

  if (activeAudio) {
    try {
      activeAudio.pause();
      activeAudio.currentTime = 0;
    } catch {
      // ignore pause errors
    }
    activeAudio = null;
  }

  if (activeObjectUrl) {
    URL.revokeObjectURL(activeObjectUrl);
    activeObjectUrl = null;
  }

  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}

function getLocale(language: Language): string {
  return language === "kn" ? "kn-IN" : language === "hi" ? "hi-IN" : "en-IN";
}

function waitForVoices(timeoutMs = 600): Promise<SpeechSynthesisVoice[]> {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return Promise.resolve([]);
  }
  const existing = window.speechSynthesis.getVoices();
  if (existing.length > 0) return Promise.resolve(existing);

  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.speechSynthesis.removeEventListener("voiceschanged", onChange);
      resolve(window.speechSynthesis.getVoices());
    };
    const onChange = () => finish();
    window.speechSynthesis.addEventListener("voiceschanged", onChange);
    setTimeout(finish, timeoutMs);
  });
}

function pickBestVoice(
  voices: SpeechSynthesisVoice[],
  language: Language
): SpeechSynthesisVoice | null {
  const targetLocale = getLocale(language).toLowerCase();
  const langPrefix = language.toLowerCase();

  const matches = voices.filter((v) => {
    const vLang = (v.lang || "").toLowerCase();
    return vLang === targetLocale || vLang.startsWith(`${langPrefix}-`) || vLang === langPrefix;
  });

  if (matches.length === 0) return null;

  const scoreVoice = (v: SpeechSynthesisVoice): number => {
    let score = 0;
    const name = (v.name || "").toLowerCase();
    const vLang = (v.lang || "").toLowerCase();
    if (vLang === targetLocale) score += 20;
    if (name.includes("natural") || name.includes("neural") || name.includes("online")) score += 40;
    if (name.includes("sapna") || name.includes("gagan") || name.includes("swara") || name.includes("neerja")) score += 35;
    if (name.includes("google")) score += 25;
    if (name.includes("microsoft")) score += 15;
    if (!v.localService) score += 5;
    return score;
  };

  return matches.sort((a, b) => scoreVoice(b) - scoreVoice(a))[0];
}

async function speakWithBrowserSynthesis(
  cleanText: string,
  language: Language,
  sessionId: number,
  onEnd?: () => void,
  onError?: () => void
): Promise<void> {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    if (sessionId === activeSessionId) onError?.();
    return;
  }

  const voices = await waitForVoices();
  if (sessionId !== activeSessionId) return;

  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(cleanText);
  const locale = getLocale(language);
  const bestVoice = pickBestVoice(voices, language);

  utterance.lang = bestVoice?.lang || locale;
  if (bestVoice) {
    utterance.voice = bestVoice;
  }
  utterance.rate = language === "kn" ? 0.92 : 0.95;
  utterance.pitch = 1.0;

  utterance.onend = () => {
    if (sessionId === activeSessionId) onEnd?.();
  };
  utterance.onerror = () => {
    if (sessionId === activeSessionId) onError?.();
  };

  window.speechSynthesis.speak(utterance);
}

export interface SpeakOptions {
  text: string;
  language: Language;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: () => void;
}

/**
 * Speak text using backend neural TTS (/api/tts) for crystal-clear Kannada/Hindi/English
 * pronunciation, automatically falling back to the best available browser voice if offline.
 */
export async function speakText({
  text,
  language,
  onStart,
  onEnd,
  onError,
}: SpeakOptions): Promise<void> {
  const cleanText = cleanSpeechText(text, language);
  if (!cleanText) {
    onEnd?.();
    return;
  }

  stopSpeech();
  const sessionId = activeSessionId;
  onStart?.();

  // 1. Try high-quality neural TTS from backend
  const controller = new AbortController();
  activeAbortController = controller;
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    const url = `${API_BASE}/api/tts?lang=${encodeURIComponent(language)}&text=${encodeURIComponent(
      cleanText.slice(0, 1000)
    )}`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);
    if (activeAbortController === controller) {
      activeAbortController = null;
    }

    if (sessionId !== activeSessionId) return;

    if (res.ok) {
      const blob = await res.blob();
      if (sessionId !== activeSessionId) return;

      if (blob.size > 0) {
        const objectUrl = URL.createObjectURL(blob);
        activeObjectUrl = objectUrl;
        const audio = new Audio(objectUrl);
        activeAudio = audio;

        audio.onended = () => {
          if (sessionId !== activeSessionId) return;
          stopSpeech();
          onEnd?.();
        };
        audio.onerror = () => {
          if (sessionId !== activeSessionId) return;
          stopSpeech();
          void speakWithBrowserSynthesis(cleanText, language, activeSessionId, onEnd, onError);
        };

        await audio.play();
        return;
      }
    }
  } catch {
    clearTimeout(timeout);
    if (activeAbortController === controller) {
      activeAbortController = null;
    }
    if (sessionId !== activeSessionId) return;
  }

  // 2. Graceful fallback to improved browser Web Speech API
  await speakWithBrowserSynthesis(cleanText, language, sessionId, onEnd, onError);
}
