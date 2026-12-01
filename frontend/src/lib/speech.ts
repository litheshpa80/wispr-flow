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
  { code: "en", label: "English", nativeLabel: "English", bcp47: "en-IN" },
];

export function getBcp47Locale(lang: LanguageCode): string {
  const found = LANGUAGE_OPTIONS.find((l) => l.code === lang);
  return found ? found.bcp47 : "hi-IN";
}

export interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence?: number;
}

export interface SpeechRecognitionResultLike extends ArrayLike<SpeechRecognitionAlternativeLike> {
  isFinal?: boolean;
}

export interface SpeechRecognitionEventLike {
  resultIndex?: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

export interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onstart: (() => void) | null;
  onaudiostart: (() => void) | null;
  onspeechstart: (() => void) | null;
  onnomatch: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string; message?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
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
  recognition.maxAlternatives = 3;
  // Keep recognition open across brief natural pauses while shopkeeper speaks
  recognition.continuous = true;
  return recognition;
}

export function logVoiceDebug(event: string, details?: unknown): void {
  if (typeof window === "undefined") return;
  const isLocal =
    window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1";
  if (process.env.NODE_ENV !== "production" || isLocal) {
    if (details !== undefined) {
      console.info(`[AwaazVoice] ${event}`, details);
    } else {
      console.info(`[AwaazVoice] ${event}`);
    }
  }
}

export interface MicPermissionResult {
  granted: boolean;
  prompted?: boolean;
  reason?: "denied" | "not_found" | "error";
  code?: string;
  message?: string;
}

export async function requestMicrophonePermission(): Promise<MicPermissionResult> {
  if (typeof navigator === "undefined") {
    return { granted: true };
  }

  try {
    if (navigator.permissions?.query) {
      const status = await navigator.permissions.query({
        name: "microphone" as PermissionName,
      });
      if (status.state === "granted") {
        logVoiceDebug("permission granted", { via: "permissions.query" });
        return { granted: true, prompted: false };
      }
      if (status.state === "denied") {
        return {
          granted: false,
          reason: "denied",
          code: "not-allowed",
          message:
            "Microphone Permission Blocked (not-allowed): Click the lock/tune icon next to the browser URL bar → Microphone → Allow, then reload the page.",
        };
      }
    }
  } catch {
    // navigator.permissions.query may not support "microphone" in all browsers; fall through to getUserMedia
  }

  if (!navigator.mediaDevices?.getUserMedia) {
    return { granted: true };
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    // Release preflight tracks and wait briefly so Windows WASAPI frees the mic before SpeechRecognition starts
    stream.getTracks().forEach((track) => track.stop());
    await new Promise((resolve) => setTimeout(resolve, 150));
    logVoiceDebug("permission granted", { via: "getUserMedia" });
    return { granted: true, prompted: true };
  } catch (err) {
    const errName = err instanceof Error ? err.name : "Error";
    if (errName === "NotAllowedError" || errName === "PermissionDeniedError") {
      return {
        granted: false,
        reason: "denied",
        code: "not-allowed",
        message:
          "Microphone Permission Blocked (not-allowed): Click the lock/tune icon next to the URL bar → Microphone → Allow, then try again.",
      };
    }
    if (errName === "NotFoundError" || errName === "DevicesNotFoundError") {
      return {
        granted: false,
        reason: "not_found",
        code: "audio-capture",
        message:
          "No Microphone Detected (audio-capture): Connect or enable a microphone in Windows Sound settings, or use Demo Mode / Text Fallback.",
      };
    }
    return {
      granted: false,
      reason: "error",
      code: errName || "unknown",
      message: `Microphone initialization failed (${errName}). Demo Mode & Text Fallback remain active.`,
    };
  }
}

export interface SpeakResult {
  spoken: boolean;
  reason?: "disabled" | "unsupported" | "missing_regional_voice" | "voices_unavailable" | "error";
  voiceName?: string;
}

function normalizeVoiceLang(rawLang: string): string {
  return rawLang.trim().replace(/_/g, "-").toLowerCase();
}

export function findRegionalVoice(lang: LanguageCode): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return null;
  }
  const voices = window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return null;

  const targetBcp = getBcp47Locale(lang).toLowerCase();
  const shortLang = lang.toLowerCase();

  // 1. Exact BCP-47 locale match (e.g. hi-IN, hi_IN, kn-IN, ta-IN)
  const exact = voices.find((v) => normalizeVoiceLang(v.lang) === targetBcp);
  if (exact) return exact;

  // 2. Language subtag match (e.g. hi, hi-*, kn-*, ta-*)
  const prefix = voices.find((v) => {
    const norm = normalizeVoiceLang(v.lang);
    return norm === shortLang || norm.startsWith(`${shortLang}-`);
  });
  if (prefix) return prefix;

  // 3. Name-based fallback for browsers/OS packs exposing native language names
  const nameHints: Record<LanguageCode, string[]> = {
    hi: ["hindi", "हिन्दी", "हिंदी"],
    kn: ["kannada", "ಕನ್ನಡ"],
    ta: ["tamil", "தமிழ்"],
    en: ["english"],
  };
  const hints = nameHints[lang] || [];
  return (
    voices.find((v) =>
      hints.some((h) => v.name.toLowerCase().includes(h.toLowerCase()))
    ) || null
  );
}

export function getAvailableVoiceStatus(): Record<LanguageCode, boolean> {
  return {
    hi: Boolean(findRegionalVoice("hi")),
    kn: Boolean(findRegionalVoice("kn")),
    ta: Boolean(findRegionalVoice("ta")),
    en: Boolean(findRegionalVoice("en")),
  };
}

export function onVoicesChanged(callback: () => void): () => void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return () => {};
  }
  const synth = window.speechSynthesis;
  const handler = () => callback();
  if (typeof synth.addEventListener === "function") {
    synth.addEventListener("voiceschanged", handler);
    return () => synth.removeEventListener("voiceschanged", handler);
  }
  const prev = synth.onvoiceschanged;
  synth.onvoiceschanged = () => {
    prev?.call(synth, new Event("voiceschanged"));
    handler();
  };
  return () => {
    if (synth.onvoiceschanged) synth.onvoiceschanged = prev || null;
  };
}

let activeUtterance: SpeechSynthesisUtterance | null = null;

export function speakText(
  text: string,
  lang: LanguageCode,
  enabled = true,
  callbacks?: {
    onStart?: (voiceName: string) => void;
    onError?: () => void;
    onEnd?: () => void;
  }
): SpeakResult {
  if (!enabled) {
    return { spoken: false, reason: "disabled" };
  }
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return { spoken: false, reason: "unsupported" };
  }
  try {
    const voices = window.speechSynthesis.getVoices();
    if (!voices || voices.length === 0) {
      return { spoken: false, reason: "voices_unavailable" };
    }

    const matchedVoice = findRegionalVoice(lang);
    // Never silently fall back to English or claim audio played when no matching regional voice exists
    if (!matchedVoice) {
      return { spoken: false, reason: "missing_regional_voice" };
    }

    window.speechSynthesis.cancel();
    if (window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
    }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = matchedVoice;
    utterance.lang = matchedVoice.lang || getBcp47Locale(lang);
    utterance.rate = 0.96;
    utterance.onstart = () => {
      callbacks?.onStart?.(matchedVoice.name);
    };
    utterance.onerror = () => {
      activeUtterance = null;
      callbacks?.onError?.();
    };
    utterance.onend = () => {
      activeUtterance = null;
      callbacks?.onEnd?.();
    };
    activeUtterance = utterance;
    window.speechSynthesis.speak(utterance);
    return { spoken: true, voiceName: matchedVoice.name };
  } catch {
    activeUtterance = null;
    return { spoken: false, reason: "error" };
  }
}

export function formatRupees(amount: number): string {
  const rounded = Math.round(amount * 100) / 100;
  return Number.isInteger(rounded) ? `₹${rounded}` : `₹${rounded.toFixed(2)}`;
}
