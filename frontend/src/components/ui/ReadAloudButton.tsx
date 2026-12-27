import React, { useState, useEffect } from "react";
import { Language } from "../../types/api";
import { speakText, stopSpeech } from "../../lib/tts";

export interface ReadAloudButtonProps {
  text: string;
  language: Language;
  playLabel: string;
  stopLabel: string;
  className?: string;
}

export const ReadAloudButton: React.FC<ReadAloudButtonProps> = ({
  text,
  language,
  playLabel,
  stopLabel,
  className = "",
}) => {
  const [isPlaying, setIsPlaying] = useState(false);

  useEffect(() => {
    return () => {
      stopSpeech();
    };
  }, []);

  const handleToggle = () => {
    if (isPlaying) {
      stopSpeech();
      setIsPlaying(false);
      return;
    }

    void speakText({
      text,
      language,
      onStart: () => setIsPlaying(true),
      onEnd: () => setIsPlaying(false),
      onError: () => setIsPlaying(false),
    });
  };

  return (
    <button
      type="button"
      onClick={handleToggle}
      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all duration-fast select-none touch-press ${
        isPlaying
          ? "bg-risk text-white animate-pulse"
          : "bg-surface-low dark:bg-surface-low-dark text-ink dark:text-ink-dark border border-divider dark:border-divider-dark hover:bg-surface-high"
      } ${className}`}
    >
      <span className="material-symbols-outlined text-[18px]">
        {isPlaying ? "stop" : "volume_up"}
      </span>
      <span>{isPlaying ? stopLabel : playLabel}</span>
    </button>
  );
};

