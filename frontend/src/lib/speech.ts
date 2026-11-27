import type { LanguageCode } from "@/types";

export const LANGUAGE_OPTIONS: Array<{
  code: LanguageCode;
  label: string;
  nativeLabel: string;
  bcp47: string;
}> = [
  { code: "hi", label: "Hindi", nativeLabel: "हिन्दी", bcp47: "hi-IN" },
  { code: "kn", label: "Kannada", nativeLabel: "ಕನ್ನಡ", bcp47: "kn-IN" },
  { code: "ta", label: "Tamil", nativeLabel: "தமிழ்", bcp47: "ta-IN" },
];

export function getBcp47Locale(lang: LanguageCode): string {
  const found = LANGUAGE_OPTIONS.find((l) => l.code === lang);
  return found ? found.bcp47 : "hi-IN";
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<ArrayLike<{ transcript: string }>>;
}

export function isSpeechRecognitionSupported(): boolean {
  if (typeof window === "undefined") return false;
  const win = window as unknown as Record<string, unknown>;
  return Boolean(win.SpeechRecognition || win.webkitSpeechRecognition);
}

export function createSpeechRecognition(
  lang: LanguageCode
): SpeechRecognitionLike | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
  if (!Ctor) return null;

  const recognition = new Ctor();
  recognition.lang = getBcp47Locale(lang);
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;
  recognition.continuous = false;
  return recognition;
}

export interface SpeakResult {
  spoken: boolean;
  reason?: "disabled" | "unsupported" | "missing_regional_voice" | "error";
  voiceName?: string;
}

export function findRegionalVoice(lang: LanguageCode): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return null;
  }
  const voices = window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return null;

  const targetBcp = getBcp47Locale(lang).toLowerCase();
  const exact = voices.find((v) => v.lang.toLowerCase() === targetBcp);
  if (exact) return exact;

  const prefix = voices.find((v) =>
    v.lang.toLowerCase().startsWith(`${lang.toLowerCase()}-`) ||
    v.lang.toLowerCase() === lang.toLowerCase()
  );
  return prefix || null;
}

export function getAvailableVoiceStatus(): Record<LanguageCode, boolean> {
  return {
    hi: Boolean(findRegionalVoice("hi")),
    kn: Boolean(findRegionalVoice("kn")),
    ta: Boolean(findRegionalVoice("ta")),
  };
}

export function speakText(
  text: string,
  lang: LanguageCode,
  enabled = true
): SpeakResult {
  if (!enabled) {
    return { spoken: false, reason: "disabled" };
  }
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return { spoken: false, reason: "unsupported" };
  }
  try {
    const voices = window.speechSynthesis.getVoices();
    const matchedVoice = findRegionalVoice(lang);

    // Never silently fall back to English when a regional voice (hi/kn/ta) is unavailable
    if (voices.length > 0 && !matchedVoice) {
      return { spoken: false, reason: "missing_regional_voice" };
    }

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = getBcp47Locale(lang);
    if (matchedVoice) {
      utterance.voice = matchedVoice;
    }
    utterance.rate = 0.96;
    window.speechSynthesis.speak(utterance);
    return { spoken: true, voiceName: matchedVoice?.name };
  } catch {
    return { spoken: false, reason: "error" };
  }
}

export function formatRupees(amount: number): string {
  const rounded = Math.round(amount * 100) / 100;
  return Number.isInteger(rounded) ? `₹${rounded}` : `₹${rounded.toFixed(2)}`;
}
