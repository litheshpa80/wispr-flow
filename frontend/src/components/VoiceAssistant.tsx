"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  MessageSquareText,
  Mic,
  MicOff,
  Send,
  Sparkles,
  Volume2,
  XCircle,
} from "lucide-react";
import { ApiError, api } from "@/lib/api";
import {
  createSpeechRecognition,
  formatRupees,
  getAvailableVoiceStatus,
  isSpeechRecognitionSupported,
  LANGUAGE_OPTIONS,
  logVoiceDebug,
  onVoicesChanged,
  requestMicrophonePermission,
  speakText,
} from "@/lib/speech";
import type {
  AmbiguousItem,
  BroadcastLog,
  Customer,
  ExtractedPriceItem,
  LanguageCode,
  Order,
  VoicePendingContext,
  VoiceProcessResponse,
  VoiceProviderStatus,
} from "@/types";

interface VoiceAssistantProps {
  language: LanguageCode;
  onLanguageChange: (lang: LanguageCode) => void;
  voiceRepliesEnabled: boolean;
  customers: Customer[];
  onDataChanged: () => Promise<void>;
  onOrderCreated: (order: Order) => void;
}

const DEMO_PHRASES: Array<{
  id: string;
  badge: string;
  label: string;
  transcript: string;
  language: LanguageCode;
  role: "shopkeeper" | "customer" | "auto";
}> = [
  {
    id: "step1-hi",
    badge: "Step 1 • Price Update",
    label: "Hindi: Tamatar 30, Aloo 25",
    transcript: "Aaj tamatar 30 rupees kilo, aloo 25.",
    language: "hi",
    role: "shopkeeper",
  },
  {
    id: "step4-hi",
    badge: "Step 4 • Customer Order",
    label: "Hindi: 2 kg Tamatar, 1 kg Aloo",
    transcript: "2 kilo tamatar bhejo, 1 kilo aloo.",
    language: "hi",
    role: "customer",
  },
  {
    id: "step6-hi",
    badge: "Step 6 • Daily Summary",
    label: "Hindi: Aaj kitne orders aaye?",
    transcript: "Aaj kitne orders aaye?",
    language: "hi",
    role: "auto",
  },
  {
    id: "kn-price",
    badge: "Kannada • Price Update",
    label: "Kannada: Tomato 30, Aalu 25",
    transcript: "Ivattu tomato 30 rupayi kg, aalu 25.",
    language: "kn",
    role: "shopkeeper",
  },
  {
    id: "ta-order",
    badge: "Tamil • Customer Order",
    label: "Tamil: 2 kg Thakkali, 1 kg Urulai",
    transcript: "2 kilo thakkali anuppunga, 1 kilo urulaikizhangu.",
    language: "ta",
    role: "customer",
  },
  {
    id: "phonetic-test",
    badge: "Fuzzy • Phonetic Match",
    label: "Phonetic: Tamater 32, Aaloo 26",
    transcript: "Aaj tamater 32 rupees kilo, aaloo 26.",
    language: "hi",
    role: "shopkeeper",
  },
  {
    id: "unknown-test",
    badge: "Safety • Unknown Item",
    label: "Unknown: 2 kg dragonfruit",
    transcript: "2 kilo dragonfruit bhejo",
    language: "hi",
    role: "customer",
  },
  {
    id: "en-price",
    badge: "English • Price Update",
    label: "English: Tomato 30, Potato 25, Onion 40",
    transcript: "Today tomato is 30 rupees per kilo, potato is 25 rupees per kilo, onion is 40 rupees per kilo.",
    language: "en",
    role: "shopkeeper",
  },
  {
    id: "en-order",
    badge: "English • Customer Order",
    label: "English: Send 2 kg tomato, 1 kg potato",
    transcript: "Send 2 kg tomato and 1 kg potato",
    language: "en",
    role: "customer",
  },
];

const VOICE_REPLY_CHIPS: Record<
  LanguageCode,
  Array<{ label: string; transcript: string; tone: "confirm" | "edit" | "cancel" }>
> = {
  hi: [
    { label: 'Say "Haan, bhej do"', transcript: "Haan, bhej do", tone: "confirm" },
    { label: 'Say "Aloo 28 karo"', transcript: "Aloo ka rate 28 karo.", tone: "edit" },
    { label: 'Say "Nahi, cancel"', transcript: "Nahi, cancel karo.", tone: "cancel" },
  ],
  kn: [
    { label: 'Say "Howdu"', transcript: "Howdu", tone: "confirm" },
    { label: 'Say "Potato 28"', transcript: "Potato rate 28 maadi", tone: "edit" },
    { label: 'Say "Beda"', transcript: "Beda", tone: "cancel" },
  ],
  ta: [
    { label: 'Say "Aama"', transcript: "Aama", tone: "confirm" },
    { label: 'Say "Urulai 28"', transcript: "Urulai vilai 28 aakkunga.", tone: "edit" },
    { label: 'Say "Vendaam"', transcript: "Vendaam", tone: "cancel" },
  ],
  en: [
    { label: 'Say "Yes, send it"', transcript: "Yes, send it", tone: "confirm" },
    { label: 'Say "Potato 28"', transcript: "Potato rate 28", tone: "edit" },
    { label: 'Say "No, cancel"', transcript: "No, cancel", tone: "cancel" },
  ],
};

const PRICE_VOICE_REPLY_CHIPS: Record<
  LanguageCode,
  Array<{ label: string; transcript: string; tone: "confirm" | "edit" | "cancel" }>
> = {
  hi: [
    { label: 'Say "Haan, update karo"', transcript: "Haan", tone: "confirm" },
    { label: 'Say "Aloo 28 karo"', transcript: "Aloo ka rate 28 karo.", tone: "edit" },
    { label: 'Say "Nahi, cancel"', transcript: "Nahi, cancel karo.", tone: "cancel" },
  ],
  kn: [
    { label: 'Say "Howdu, update maadi"', transcript: "Howdu", tone: "confirm" },
    { label: 'Say "Potato 28"', transcript: "Potato rate 28 maadi", tone: "edit" },
    { label: 'Say "Beda"', transcript: "Beda", tone: "cancel" },
  ],
  ta: [
    { label: 'Say "Aama, update pannunga"', transcript: "Aama", tone: "confirm" },
    { label: 'Say "Urulai 28"', transcript: "Urulai vilai 28 aakkunga.", tone: "edit" },
    { label: 'Say "Vendaam"', transcript: "Vendaam", tone: "cancel" },
  ],
  en: [
    { label: 'Say "Yes, update prices"', transcript: "Yes", tone: "confirm" },
    { label: 'Say "Potato 28"', transcript: "Potato price 28", tone: "edit" },
    { label: 'Say "No, cancel"', transcript: "No, cancel", tone: "cancel" },
  ],
};

type MicState =
  | "idle"
  | "requesting_permission"
  | "listening"
  | "processing"
  | "success"
  | "error";

export function VoiceAssistant({
  language,
  onLanguageChange,
  voiceRepliesEnabled,
  customers,
  onDataChanged,
  onOrderCreated,
}: VoiceAssistantProps) {
  const [micSupported, setMicSupported] = useState(false);
  const [captureMode, setCaptureMode] = useState<"browser_stt" | "whisper_audio">(
    "browser_stt"
  );
  const [voiceStatus, setVoiceStatus] = useState<VoiceProviderStatus | null>(null);
  const [micState, setMicState] = useState<MicState>("idle");
  const [offerWhisperFallback, setOfferWhisperFallback] = useState(false);
  const [micErrorCode, setMicErrorCode] = useState<string | null>(null);
  const [micAudioActive, setMicAudioActive] = useState(false);
  const [micSpeechDetected, setMicSpeechDetected] = useState(false);
  const [recordingStatus, setRecordingStatus] = useState(
    "Ready — tap the microphone or use Demo Mode"
  );
  const [transcriptInput, setTranscriptInput] = useState("");
  const [selectedCustomer, setSelectedCustomer] = useState("Anita Sharma");
  const [processing, setProcessing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [ttsNotice, setTtsNotice] = useState<string | null>(null);
  const [ttsPlaybackInfo, setTtsPlaybackInfo] = useState<string | null>(null);
  const [ttsVoiceStatus, setTtsVoiceStatus] = useState<Record<
    LanguageCode,
    boolean
  > | null>(null);
  const [clarificationAttempt, setClarificationAttempt] = useState(0);

  const [sessionId] = useState(
    () => `awaaz-${Math.random().toString(36).slice(2, 10)}`
  );
  const [pendingContext, setPendingContext] = useState<VoicePendingContext | null>(
    null
  );
  const [result, setResult] = useState<VoiceProcessResponse | null>(null);
  const [manualTranscript, setManualTranscript] = useState("");
  const [editingPrices, setEditingPrices] = useState(false);
  const [editablePrices, setEditablePrices] = useState<ExtractedPriceItem[]>([]);
  const [pendingPriceReviews, setPendingPriceReviews] = useState<AmbiguousItem[]>([]);
  const [broadcastBanner, setBroadcastBanner] = useState<BroadcastLog | null>(
    null
  );
  const [actionFeedback, setActionFeedback] = useState<{
    type: "cancelled" | "confirmed";
    message: string;
  } | null>(null);

  const recognitionRef = useRef<ReturnType<typeof createSpeechRecognition>>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const utteranceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const processingWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sessionTokenRef = useRef(0);
  const hasErrorRef = useRef(false);
  const finalTranscriptRef = useRef("");
  const latestTranscriptRef = useRef("");

  // Keep fresh refs to avoid stale closures in async recognition callbacks
  const languageRef = useRef(language);
  const pendingContextRef = useRef(pendingContext);
  const selectedCustomerRef = useRef(selectedCustomer);
  const clarificationAttemptRef = useRef(clarificationAttempt);

  languageRef.current = language;
  pendingContextRef.current = pendingContext;
  selectedCustomerRef.current = selectedCustomer;
  clarificationAttemptRef.current = clarificationAttempt;

  const isListening = micState === "listening";
  const isRequestingPermission = micState === "requesting_permission";

  const clearProcessingWatchdog = () => {
    if (processingWatchdogRef.current) {
      clearTimeout(processingWatchdogRef.current);
      processingWatchdogRef.current = null;
    }
  };

  const clearMicTimers = () => {
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (utteranceTimerRef.current) {
      clearTimeout(utteranceTimerRef.current);
      utteranceTimerRef.current = null;
    }
    clearProcessingWatchdog();
  };

  const stopMediaTracks = () => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
  };

  const armProcessingWatchdog = (timeoutMs: number, timeoutMessage: string) => {
    clearProcessingWatchdog();
    processingWatchdogRef.current = setTimeout(() => {
      processingWatchdogRef.current = null;
      sessionTokenRef.current += 1;
      clearMicTimers();
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // ignore
        }
        recognitionRef.current = null;
      }
      mediaRecorderRef.current = null;
      stopMediaTracks();
      setProcessing(false);
      setMicAudioActive(false);
      setMicState("error");
      setMicErrorCode("processing-timeout");
      setOfferWhisperFallback(true);
      logVoiceDebug("processing watchdog timeout", { timeoutMs, timeoutMessage });
      setRecordingStatus(timeoutMessage);
      setErrorMsg(timeoutMessage);
    }, timeoutMs);
  };

  useEffect(() => {
    setTtsNotice(null);
    setTtsPlaybackInfo(null);
    setTtsVoiceStatus(getAvailableVoiceStatus());
    // Reset any active recording/processing state when switching language so a stalled session never carries over
    sessionTokenRef.current += 1;
    clearMicTimers();
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === "recording") {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    mediaRecorderRef.current = null;
    stopMediaTracks();
    setMicAudioActive(false);
    setProcessing(false);
    setMicState((prev) =>
      prev === "listening" || prev === "requesting_permission" || prev === "processing"
        ? "idle"
        : prev
    );
  }, [language]);

  useEffect(() => {
    setMicSupported(isSpeechRecognitionSupported());
    setTtsVoiceStatus(getAvailableVoiceStatus());
    const unsubscribeVoices = onVoicesChanged(() => {
      setTtsVoiceStatus(getAvailableVoiceStatus());
    });
    void api
      .getVoiceStatus()
      .then((status) => {
        setVoiceStatus(status);
        if (status.configured_provider === "whisper" && status.whisper_installed) {
          setCaptureMode("whisper_audio");
        }
      })
      .catch(() => null);

    // Cleanup only on component unmount — never on state re-renders
    return () => {
      unsubscribeVoices();
      sessionTokenRef.current += 1;
      clearMicTimers();
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // ignore abort errors during unmount
        }
        recognitionRef.current = null;
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === "recording") {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore stop errors during unmount
        }
      }
      stopMediaTracks();
    };
  }, []);

  const speakNativeReply = (text: string, lang: LanguageCode, force = false) => {
    const langLabel =
      LANGUAGE_OPTIONS.find((l) => l.code === lang)?.label || lang;
    setTtsVoiceStatus(getAvailableVoiceStatus());
    setTtsPlaybackInfo(null);

    const speakRes = speakText(text, lang, force || voiceRepliesEnabled, {
      onStart: (voiceName) => {
        setTtsNotice(null);
        setTtsPlaybackInfo(`Spoken in ${langLabel} (${voiceName})`);
      },
      onError: () => {
        setTtsPlaybackInfo(null);
        setTtsNotice(
          `${langLabel} browser TTS playback could not start — showing ${langLabel} text response fallback (audio not spoken).`
        );
      },
    });

    if (!speakRes.spoken) {
      setTtsPlaybackInfo(null);
      if (speakRes.reason === "disabled") {
        setTtsNotice(
          force
            ? "Voice replies are disabled in settings — showing text response fallback (audio not spoken)."
            : null
        );
      } else {
        setTtsNotice(
          `${langLabel} browser TTS voice pack is unavailable on this device — showing ${langLabel} text response fallback (audio not spoken).`
        );
      }
    } else {
      setTtsNotice(null);
    }
  };

  const applyVoiceResponse = async (
    response: VoiceProcessResponse,
    activeLang: LanguageCode
  ) => {
    speakNativeReply(
      response.tts_text || response.voice_reply,
      activeLang,
      false
    );

    if (response.executed_action === "prices_updated") {
      setPendingContext(null);
      setResult(null);
      setEditablePrices([]);
      setPendingPriceReviews([]);
      setEditingPrices(false);
      setClarificationAttempt(0);
      const bLog = response.action_result?.broadcast_log as BroadcastLog | undefined;
      if (bLog) {
        setBroadcastBanner(bLog);
      }
      setActionFeedback({
        type: "confirmed",
        message: response.voice_reply,
      });
      await onDataChanged();
      return;
    }

    if (response.executed_action === "order_confirmed") {
      setPendingContext(null);
      setResult(null);
      setPendingPriceReviews([]);
      setClarificationAttempt(0);
      setActionFeedback({
        type: "confirmed",
        message: response.voice_reply,
      });
      await onDataChanged();
      const orderId = response.action_result?.order_id as number | undefined;
      if (orderId) {
        try {
          const allOrders = await api.getOrders();
          const created = allOrders.find((o) => o.id === orderId);
          if (created) onOrderCreated(created);
        } catch {
          // ignore follow-up fetch errors
        }
      }
      return;
    }

    if (response.executed_action === "cancelled") {
      setPendingContext(null);
      setResult(null);
      setEditablePrices([]);
      setPendingPriceReviews([]);
      setEditingPrices(false);
      setClarificationAttempt(0);
      setActionFeedback({
        type: "cancelled",
        message: response.voice_reply,
      });
      return;
    }

    setResult(response);
    setManualTranscript(response.transcript);
    setPendingContext(response.pending_context || null);
    setEditablePrices(response.extracted_prices);
    setPendingPriceReviews(
      response.intent === "price_update" ? response.ambiguous_items : []
    );
    setEditingPrices(false);

    if (response.needs_clarification) {
      setClarificationAttempt((prev) => prev + 1);
    } else {
      setClarificationAttempt(0);
    }
  };

  const handleAnalyze = async (
    text: string,
    overrideLang?: LanguageCode,
    source:
      | "browser_stt"
      | "simulated"
      | "text_fallback"
      | "whisper_local" = "text_fallback",
    role: "auto" | "shopkeeper" | "customer" = "auto",
    activePending: VoicePendingContext | null = pendingContextRef.current
  ): Promise<boolean> => {
    const trimmed = text.trim();
    if (!trimmed) {
      setErrorMsg("Please speak or enter a command first.");
      setMicState("error");
      return false;
    }

    const activeLang = overrideLang || languageRef.current;
    setProcessing(true);
    setErrorMsg(null);
    setBroadcastBanner(null);
    setActionFeedback(null);

    try {
      const response = await api.processVoice({
        transcript: trimmed,
        language: activeLang,
        role,
        customer_name: selectedCustomerRef.current || "Walk-in Customer",
        clarification_attempt: clarificationAttemptRef.current,
        audio_source: source,
        session_id: sessionId,
        pending_context: activePending,
      });
      await applyVoiceResponse(response, activeLang);
      if (source === "browser_stt" || source === "whisper_local") {
        setMicState("success");
        setRecordingStatus("Voice command processed.");
      }
      return true;
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to process voice command."
      );
      if (source === "browser_stt" || source === "whisper_local") {
        setMicState("error");
        setRecordingStatus("Could not interpret voice command.");
      }
      return false;
    } finally {
      setProcessing(false);
    }
  };

  const startWhisperAudioRecording = async () => {
    logVoiceDebug("microphone button clicked", { mode: "whisper_audio" });
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      const msg =
        "MediaRecorder audio capture is unavailable in this browser. Use Demo Mode or Text Fallback.";
      setMicState("error");
      setMicErrorCode("mediarecorder-unsupported");
      setRecordingStatus(msg);
      setErrorMsg(msg);
      return;
    }

    const token = ++sessionTokenRef.current;
    setMicState("requesting_permission");
    setOfferWhisperFallback(false);
    setMicErrorCode(null);
    setMicAudioActive(false);
    setMicSpeechDetected(false);
    setErrorMsg(null);
    setRecordingStatus("Requesting microphone permission...");
    logVoiceDebug("permission requested", { mode: "whisper_audio" });

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (token !== sessionTokenRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      logVoiceDebug("permission granted", { mode: "whisper_audio" });

      mediaStreamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      mediaRecorderRef.current = recorder;

      recorder.onstart = () => {
        if (token !== sessionTokenRef.current) return;
        setMicState("listening");
        setMicAudioActive(true);
        logVoiceDebug("recognition started", { mode: "whisper_audio" });
        logVoiceDebug("audio started", { mode: "whisper_audio" });
        setRecordingStatus("Listening... Speak now (tap Stop when finished)");
      };

      recorder.ondataavailable = (evt) => {
        if (evt.data.size > 0) audioChunksRef.current.push(evt.data);
      };

      recorder.onerror = () => {
        stopMediaTracks();
        mediaRecorderRef.current = null;
        setMicState("error");
        setMicAudioActive(false);
        setMicErrorCode("recorder-error");
        const msg = "Audio recording failed. Demo Mode & Text Fallback remain active.";
        logVoiceDebug("recognition error", { error: "recorder-error" });
        setRecordingStatus(msg);
        setErrorMsg(msg);
      };

      recorder.onstop = async () => {
        clearProcessingWatchdog();
        stopMediaTracks();
        mediaRecorderRef.current = null;
        setMicAudioActive(false);
        logVoiceDebug("recognition ended", { mode: "whisper_audio" });
        if (token !== sessionTokenRef.current) {
          setProcessing(false);
          setMicState((prev) => (prev === "processing" ? "idle" : prev));
          return;
        }
        const audioBlob = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });
        if (audioBlob.size === 0) {
          setProcessing(false);
          setMicState("error");
          setMicErrorCode("empty-audio");
          const msg = "No audio captured (empty-audio). Tap Mic to try again or use Demo Mode.";
          setRecordingStatus(msg);
          setErrorMsg(msg);
          return;
        }
        setMicState("processing");
        setProcessing(true);
        setRecordingStatus("Uploading & transcribing via Local Whisper...");
        armProcessingWatchdog(
          30000,
          "Voice processing timed out after 30s — check backend logs or use Browser Speech / Text Fallback."
        );
        try {
          const activeLang = languageRef.current;
          const res = await api.transcribeAudio(audioBlob, {
            language: activeLang,
            session_id: sessionId,
            customer_name: selectedCustomerRef.current,
            pending_context: pendingContextRef.current,
          });
          if (token !== sessionTokenRef.current) {
            return;
          }
          logVoiceDebug("transcript received", {
            transcript: res.transcript,
            engine: res.engine,
          });
          setTranscriptInput(res.transcript);
          setRecordingStatus(`Transcribed (${res.engine})`);
          if (res.parsed_response) {
            await applyVoiceResponse(res.parsed_response, activeLang);
            setMicState("success");
          } else {
            await handleAnalyze(res.transcript, activeLang, "whisper_local", "auto");
          }
        } catch (err) {
          if (token !== sessionTokenRef.current) {
            return;
          }
          setMicState("error");
          const apiErr = err instanceof ApiError ? err : null;
          const rawMsg =
            err instanceof Error
              ? err.message
              : "Audio transcription failed; Browser Speech & Demo Mode remain available.";

          if (apiErr?.status === 408 || apiErr?.status === 504) {
            setMicErrorCode("timeout");
            setRecordingStatus(
              "Audio transcription timed out — try a shorter clip, Browser Speech, or manual transcript edit."
            );
          } else if (apiErr?.isNetworkError || /failed to fetch/i.test(rawMsg)) {
            setMicErrorCode("network-error");
            setRecordingStatus(
              "Cannot reach backend transcription server — check FastAPI on port 8000, or use Browser Speech / Demo Mode."
            );
          } else if (apiErr?.status === 503) {
            setMicErrorCode("whisper-unavailable");
            setRecordingStatus(
              "Local Whisper unavailable — switch to Browser Speech, Demo Mode, or Text Fallback."
            );
          } else if (apiErr?.status === 422) {
            setMicErrorCode("no-speech");
            setRecordingStatus(
              "No speech detected in the audio clip — tap Mic and speak clearly, or use Demo Mode."
            );
          } else if (apiErr?.status === 400) {
            setMicErrorCode("invalid-audio");
            setRecordingStatus(
              "Could not decode recorded audio — tap Mic to record again or use Demo Mode."
            );
          } else {
            setMicErrorCode("transcription-error");
            setRecordingStatus(
              "Audio transcription error — check details below or switch to Browser Speech / Demo Mode."
            );
          }
          setErrorMsg(rawMsg);
        } finally {
          clearProcessingWatchdog();
          setProcessing(false);
          setMicState((prev) => (prev === "processing" ? "error" : prev));
        }
      };

      recorder.start(250);
    } catch (err) {
      stopMediaTracks();
      setMicState("error");
      const errName = err instanceof Error ? err.name : "";
      const code =
        errName === "NotAllowedError" || errName === "PermissionDeniedError"
          ? "not-allowed"
          : errName === "NotFoundError" || errName === "DevicesNotFoundError"
            ? "audio-capture"
            : errName || "mic-error";
      setMicErrorCode(code);
      logVoiceDebug("recognition error", { error: code, errName });
      const msg =
        code === "not-allowed"
          ? "Microphone Permission Blocked (not-allowed): Click the lock/tune icon next to the URL bar → Microphone → Allow, then reload."
          : code === "audio-capture"
            ? "No microphone device detected (audio-capture). Demo Mode & Text Fallback remain active."
            : `Could not access microphone (${code}). Demo Mode & Text Fallback remain active.`;
      setRecordingStatus(msg);
      setErrorMsg(msg);
    }
  };

  const toggleMicrophone = async () => {
    logVoiceDebug("microphone button clicked", {
      micState,
      captureMode,
      language: languageRef.current,
    });

    // Prevent duplicate overlapping starts while requesting permission or processing
    if (micState === "requesting_permission" || micState === "processing" || processing) {
      return;
    }

    // Stop active session cleanly if currently listening
    if (micState === "listening") {
      clearMicTimers();
      if (mediaRecorderRef.current) {
        if (mediaRecorderRef.current.state === "recording") {
          setMicState("processing");
          setRecordingStatus("Finishing recording...");
          armProcessingWatchdog(
            6000,
            "Audio recorder did not finish stopping in time — reset mic, please retry or use Text Fallback."
          );
          try {
            mediaRecorderRef.current.stop();
          } catch {
            clearProcessingWatchdog();
            mediaRecorderRef.current = null;
            stopMediaTracks();
            setMicState("error");
            setErrorMsg("Could not stop audio recording cleanly.");
          }
          return;
        }
        mediaRecorderRef.current = null;
        stopMediaTracks();
        setMicState("idle");
        setRecordingStatus("Ready — tap the microphone or use Demo Mode");
        return;
      }
      if (recognitionRef.current) {
        setMicState("processing");
        setRecordingStatus("Finishing speech capture...");
        armProcessingWatchdog(
          6000,
          "Browser Speech did not respond after stopping (common in regional voices) — try Local Whisper or Text Fallback."
        );
        try {
          recognitionRef.current.stop();
        } catch {
          clearProcessingWatchdog();
          recognitionRef.current = null;
          setMicState("idle");
        }
        return;
      }
    }

    if (captureMode === "whisper_audio") {
      await startWhisperAudioRecording();
      return;
    }

    if (!isSpeechRecognitionSupported()) {
      setMicSupported(false);
      setMicState("error");
      setMicErrorCode("unsupported");
      setOfferWhisperFallback(true);
      const msg =
        "Browser SpeechRecognition is not supported in this browser (unsupported). Use MediaRecorder Local Whisper, Demo Mode, or Text Fallback.";
      logVoiceDebug("recognition error", { error: "unsupported" });
      setRecordingStatus(msg);
      setErrorMsg(msg);
      return;
    }

    const token = ++sessionTokenRef.current;
    setMicState("requesting_permission");
    setOfferWhisperFallback(false);
    setMicErrorCode(null);
    setMicAudioActive(false);
    setMicSpeechDetected(false);
    setErrorMsg(null);
    setRecordingStatus("Requesting microphone permission...");
    logVoiceDebug("permission requested", { mode: "browser_stt" });

    const perm = await requestMicrophonePermission();
    if (token !== sessionTokenRef.current) {
      return;
    }
    if (!perm.granted) {
      setMicState("error");
      setMicErrorCode(perm.code || "not-allowed");
      setOfferWhisperFallback(perm.reason !== "not_found");
      const msg =
        perm.message ||
        "Microphone Permission Blocked (not-allowed). Demo Mode & Text Fallback remain active.";
      logVoiceDebug("recognition error", { error: perm.code || "not-allowed" });
      setRecordingStatus(msg);
      setErrorMsg(msg);
      return;
    }

    // Abort any lingering instance before starting a fresh session
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }

    const recognition = createSpeechRecognition(languageRef.current);
    if (!recognition) {
      setMicSupported(false);
      setMicState("error");
      setMicErrorCode("unsupported");
      setOfferWhisperFallback(true);
      const msg =
        "Browser SpeechRecognition could not be created (unsupported) — try Local Whisper, Demo Mode, or Text Fallback.";
      setRecordingStatus(msg);
      setErrorMsg(msg);
      return;
    }

    logVoiceDebug("recognition initialized", {
      lang: recognition.lang,
      continuous: recognition.continuous,
      interimResults: recognition.interimResults,
    });

    recognitionRef.current = recognition;
    hasErrorRef.current = false;
    finalTranscriptRef.current = "";
    latestTranscriptRef.current = "";

    const resetSilenceTimeout = () => {
      if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = setTimeout(() => {
        if (token !== sessionTokenRef.current || !recognitionRef.current) return;
        hasErrorRef.current = true;
        setMicErrorCode("no-speech");
        const msg =
          "Silence Timeout (no-speech): No speech was detected within 10s. Tap Mic and speak closer, or use Local Whisper / Demo Mode.";
        logVoiceDebug("recognition error", { error: "no-speech (silence timeout)" });
        setMicState("error");
        setMicAudioActive(false);
        setRecordingStatus(msg);
        setErrorMsg(msg);
        try {
          recognitionRef.current.abort();
        } catch {
          // ignore
        }
        recognitionRef.current = null;
      }, 10000);
    };

    recognition.onstart = () => {
      if (token !== sessionTokenRef.current) return;
      logVoiceDebug("recognition started", { lang: recognition.lang });
      setMicState("listening");
      setRecordingStatus(
        pendingContextRef.current
          ? 'Listening... Say "Haan / Howdu / Aama" to confirm or "Nahi / Beda / Vendaam" to cancel'
          : "Listening... Speak now"
      );
      resetSilenceTimeout();
    };

    recognition.onaudiostart = () => {
      if (token !== sessionTokenRef.current) return;
      setMicAudioActive(true);
      logVoiceDebug("audio started");
    };

    recognition.onspeechstart = () => {
      if (token !== sessionTokenRef.current) return;
      setMicSpeechDetected(true);
      logVoiceDebug("speech detected");
      resetSilenceTimeout();
      setRecordingStatus("Speech detected... Keep speaking");
    };

    recognition.onresult = (event) => {
      if (token !== sessionTokenRef.current) return;
      resetSilenceTimeout();

      let finalized = "";
      let interim = "";
      for (let i = 0; i < event.results.length; i += 1) {
        const res = event.results[i];
        const text = res[0]?.transcript || "";
        if (res.isFinal) {
          finalized += `${text} `;
        } else {
          interim += text;
        }
      }

      if (finalized.trim()) {
        finalTranscriptRef.current = finalized.trim();
      }
      const combined = `${finalized}${interim}`.trim();
      latestTranscriptRef.current = combined;
      setTranscriptInput(combined);
      logVoiceDebug("transcript received", {
        finalized: finalized.trim(),
        interim,
      });

      // After a finalized phrase, wait 1.8s for continuation before completing cleanly
      if (utteranceTimerRef.current) clearTimeout(utteranceTimerRef.current);
      if (finalized.trim() && !interim.trim()) {
        utteranceTimerRef.current = setTimeout(() => {
          if (token !== sessionTokenRef.current || !recognitionRef.current) return;
          try {
            recognitionRef.current.stop();
          } catch {
            // ignore
          }
        }, 1800);
      }
    };

    recognition.onerror = (event) => {
      if (token !== sessionTokenRef.current) return;
      clearMicTimers();
      recognitionRef.current = null;
      hasErrorRef.current = true;
      setMicAudioActive(false);
      setMicState("error");
      setMicErrorCode(event.error);
      logVoiceDebug("recognition error", {
        error: event.error,
        message: event.message || "",
      });

      let message = `SpeechRecognition error (${event.error})${
        event.message ? `: ${event.message}` : ""
      }. Demo Mode & Text Fallback remain active.`;

      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        message =
          `Microphone Permission Blocked (${event.error}): Allow microphone access in browser site settings (lock/tune icon in address bar), then reload. Or use Local Whisper / Demo Mode.`;
        setOfferWhisperFallback(true);
      } else if (event.error === "network") {
        message =
          "Browser Speech Service Network Error (network): Your mic permission worked, but this browser cannot reach Google's cloud SpeechRecognition service (common in Brave, Edge, or restricted networks). Record audio via MediaRecorder (Local Whisper) or use Demo Mode / Text Fallback.";
        setOfferWhisperFallback(true);
      } else if (event.error === "audio-capture") {
        message =
          "Audio Capture Error (audio-capture): No working microphone input device was captured. Check Windows Sound input device or close other apps using the mic.";
        setOfferWhisperFallback(true);
      } else if (event.error === "no-speech") {
        message =
          "No Speech Detected (no-speech): The microphone opened but heard no speech. Speak closer to the mic, or switch to MediaRecorder (Local Whisper) / Demo Mode.";
        setOfferWhisperFallback(true);
      } else if (event.error === "aborted") {
        message =
          "Speech Recognition Aborted (aborted): The browser stopped the session before capturing speech. Tap Mic to retry or use MediaRecorder (Local Whisper) / Demo Mode.";
        setOfferWhisperFallback(true);
      }

      setRecordingStatus(message);
      setErrorMsg(message);
    };

    recognition.onend = () => {
      if (token !== sessionTokenRef.current) return;
      clearMicTimers();
      recognitionRef.current = null;
      setMicAudioActive(false);
      logVoiceDebug("recognition ended", {
        hadError: hasErrorRef.current,
        capturedLength: (finalTranscriptRef.current || latestTranscriptRef.current).trim().length,
      });

      if (hasErrorRef.current) {
        return;
      }

      const captured = (
        finalTranscriptRef.current || latestTranscriptRef.current
      ).trim();
      if (captured) {
        setMicState("processing");
        setRecordingStatus("Processing captured voice command...");
        void handleAnalyze(
          captured,
          languageRef.current,
          "browser_stt",
          "auto",
          pendingContextRef.current
        );
      } else {
        setMicState("error");
        setMicErrorCode("ended-no-transcript");
        const msg =
          "SpeechRecognition ended immediately without audio or transcript (ended-no-transcript). Check DevTools Console for [AwaazVoice] logs, or switch to MediaRecorder (Local Whisper) / Demo Mode.";
        setOfferWhisperFallback(true);
        setRecordingStatus(msg);
        setErrorMsg(msg);
      }
    };

    try {
      recognition.start();
    } catch (err) {
      clearMicTimers();
      recognitionRef.current = null;
      setMicState("error");
      const errName = err instanceof Error ? err.name : "start-failed";
      setMicErrorCode(errName);
      setOfferWhisperFallback(true);
      logVoiceDebug("recognition error", { error: errName });
      const fallbackMsg = `Could not start Browser SpeechRecognition (${errName}). Try MediaRecorder (Local Whisper), Demo Mode, or Text Fallback.`;
      setRecordingStatus(fallbackMsg);
      setErrorMsg(fallbackMsg);
    }
  };

  const handleDemoClick = (demo: (typeof DEMO_PHRASES)[number]) => {
    onLanguageChange(demo.language);
    setTranscriptInput(demo.transcript);
    setClarificationAttempt(0);
    setPendingContext(null);
    setRecordingStatus(`Simulated voice (${demo.badge})`);
    void handleAnalyze(
      demo.transcript,
      demo.language,
      "simulated",
      demo.role,
      null
    );
  };

  const handleVoiceReplySimulation = (transcript: string) => {
    setTranscriptInput(transcript);
    setRecordingStatus("Simulated voice confirmation reply");
    void handleAnalyze(transcript, language, "simulated", "auto", pendingContext);
  };

  const handleConfirmPrices = async () => {
    if (!editablePrices.length) return;
    setSubmitting(true);
    setErrorMsg(null);
    const activePending = pendingContextRef.current;

    try {
      const res = await api.confirmPrices({
        items: editablePrices.map((p) => ({
          product_id: p.product_id,
          product_name: p.product_name,
          price: Number(p.price),
          unit: p.unit,
          spoken_name: p.spoken_name,
        })),
        language,
        broadcast_to_customers: true,
        confirmed_by_shopkeeper: true,
      });

      setBroadcastBanner(res.broadcast_log);
      setResult(null);
      setPendingContext(null);
      setEditablePrices([]);
      setPendingPriceReviews([]);
      setEditingPrices(false);
      setClarificationAttempt(0);
      setActionFeedback({
        type: "confirmed",
        message: `Updated ${editablePrices.map((p) => `${p.product_name} → ${formatRupees(Number(p.price))}/${p.unit}`).join(", ")}.`,
      });
      if (activePending) {
        void api
          .processVoice({
            transcript: "Nahi",
            language,
            audio_source: "text_fallback",
            session_id: sessionId,
            pending_context: activePending,
          })
          .catch(() => null);
      }
      speakNativeReply(res.voice_reply, language, false);
      await onDataChanged();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Could not confirm prices."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateOrder = async (confirmImmediately: boolean) => {
    if (!result || !result.extracted_orders.length) return;
    if (result.needs_clarification) {
      setErrorMsg(
        "Incomplete order cannot be confirmed as a complete bill. Repeat unclear item(s) or save for shopkeeper review."
      );
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);

    try {
      const order = await api.createOrder({
        customer_name: selectedCustomer || result.customer_name || "Walk-in Customer",
        raw_transcript: result.transcript,
        items: result.extracted_orders.map((item) => ({
          product_id: item.product_id,
          product_name: item.product_name,
          quantity: item.quantity,
          unit: item.unit,
          unit_price: item.unit_price,
        })),
        status: confirmImmediately ? "confirmed" : "pending",
      });

      setResult(null);
      setPendingContext(null);
      await onDataChanged();
      onOrderCreated(order);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not save order.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveForReview = async () => {
    if (!result) return;
    setSubmitting(true);
    setErrorMsg(null);

    try {
      const resolvedReviewItems = result.extracted_orders.map((i) => ({
        product_id: i.product_id,
        product_name: i.product_name,
        quantity: i.quantity,
        unit: i.unit,
        unit_price: i.unit_price,
        needs_clarification: false,
      }));
      const unresolvedReviewItems = result.ambiguous_items.map((a) => ({
        product_name: a.suggested_product || a.spoken_text,
        quantity: a.suggested_quantity || 1,
        unit: a.suggested_unit || "kg",
        unit_price: 0,
        needs_clarification: true,
      }));
      const reviewItems = [...resolvedReviewItems, ...unresolvedReviewItems];

      const order = await api.createOrder({
        customer_name: selectedCustomer || result.customer_name || "Walk-in Customer",
        raw_transcript: result.transcript,
        notes: "Flagged for shopkeeper review after unresolved voice clarification.",
        items: reviewItems,
        status: "needs_review",
      });

      setResult(null);
      setPendingContext(null);
      setClarificationAttempt(0);
      await onDataChanged();
      onOrderCreated(order);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Could not save review order."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="space-y-5">
      <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full bg-blue-50 px-3 py-1 text-xs font-bold uppercase tracking-wider text-blue-800">
              <Sparkles className="h-3.5 w-3.5" />
              Conversational Voice Storefront
            </div>
            <h2 className="mt-2 text-2xl font-extrabold text-slate-900">
              Speak Prices, Orders &amp; Confirmations Hands-Free
            </h2>
            <p className="mt-1 text-base text-slate-600">{recordingStatus}</p>
          </div>

          <div className="flex flex-col items-start gap-2 md:items-end">
            <div
              className="flex flex-wrap gap-2"
              role="group"
              aria-label="Select voice language"
            >
              {LANGUAGE_OPTIONS.map((opt) => {
                const active = language === opt.code;
                return (
                  <button
                    key={opt.code}
                    type="button"
                    onClick={() => onLanguageChange(opt.code)}
                    className={`min-h-12 rounded-2xl border px-4 py-2 text-base font-bold transition-all ${
                      active
                        ? "border-blue-800 bg-blue-800 text-white shadow-sm"
                        : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-blue-50"
                    }`}
                  >
                    {opt.label}
                    {opt.nativeLabel !== opt.label && (
                      <span className="ml-1 text-sm font-medium opacity-90">
                        ({opt.nativeLabel})
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-600">
              <span>Speech Engine:</span>
              <button
                type="button"
                onClick={() => setCaptureMode("browser_stt")}
                className={`rounded-xl px-2.5 py-1 ${
                  captureMode === "browser_stt"
                    ? "bg-blue-100 text-blue-900"
                    : "bg-slate-100 text-slate-600"
                }`}
              >
                Browser Speech
              </button>
              <button
                type="button"
                onClick={() => setCaptureMode("whisper_audio")}
                className={`rounded-xl px-2.5 py-1 ${
                  captureMode === "whisper_audio"
                    ? "bg-blue-100 text-blue-900"
                    : "bg-slate-100 text-slate-600"
                }`}
              >
                Local Whisper ({voiceStatus?.whisper_installed ? "Ready" : "Optional"})
              </button>
            </div>
          </div>
        </div>

        {/* Large Microphone + Text Fallback */}
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div
            className={`flex flex-col items-center justify-center rounded-3xl border p-6 text-center transition-colors lg:col-span-4 ${
              isListening
                ? "border-rose-300 bg-rose-50/70"
                : "border-blue-100 bg-gradient-to-b from-blue-50/70 to-white"
            }`}
          >
            <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-bold uppercase tracking-wider text-slate-700 shadow-xs">
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  isListening
                    ? "animate-ping bg-rose-600"
                    : isRequestingPermission
                      ? "animate-pulse bg-amber-500"
                      : processing || micState === "processing"
                        ? "animate-pulse bg-blue-700"
                        : micState === "error"
                          ? "bg-rose-500"
                          : "bg-emerald-500"
                }`}
              />
              {isRequestingPermission
                ? "Requesting Permission"
                : isListening
                  ? captureMode === "whisper_audio"
                    ? "Recording Audio Clip"
                    : "Listening"
                  : processing || micState === "processing"
                    ? "Processing"
                    : micState === "success"
                      ? "Success"
                      : micState === "error"
                        ? "Mic Issue"
                        : "Mic Ready"}
            </div>

            <button
              type="button"
              disabled={isRequestingPermission || processing}
              onClick={() => void toggleMicrophone()}
              className={`relative flex h-24 w-24 items-center justify-center rounded-full text-white shadow-lg transition-transform active:scale-95 disabled:cursor-wait disabled:opacity-75 ${
                isListening
                  ? "animate-pulse bg-rose-600 ring-8 ring-rose-100"
                  : isRequestingPermission
                    ? "bg-amber-600 ring-8 ring-amber-100"
                    : "bg-blue-800 hover:bg-blue-900 ring-8 ring-blue-100"
              }`}
              aria-label={isListening ? "Stop voice recording" : "Start voice recording"}
            >
              {isListening ? (
                <MicOff className="h-10 w-10" />
              ) : (
                <Mic className="h-10 w-10" />
              )}
            </button>

            {isListening && (
              <div className="mt-3 flex items-end gap-1" aria-hidden="true">
                <span className="h-3 w-1.5 animate-bounce rounded-full bg-rose-500" />
                <span className="h-5 w-1.5 animate-bounce rounded-full bg-rose-600 [animation-delay:120ms]" />
                <span className="h-4 w-1.5 animate-bounce rounded-full bg-rose-500 [animation-delay:240ms]" />
                <span className="h-6 w-1.5 animate-bounce rounded-full bg-rose-600 [animation-delay:360ms]" />
              </div>
            )}

            <p className="mt-4 text-lg font-bold text-slate-900">
              {isRequestingPermission
                ? "Requesting microphone permission"
                : isListening
                  ? "Listening... Speak now"
                  : micState === "processing"
                    ? "Processing..."
                    : "Tap Mic to Speak"}
            </p>
            <p className="mt-1 text-sm text-slate-600">
              {isListening
                ? micSpeechDetected
                  ? "Audio & speech active — tap mic when finished"
                  : micAudioActive
                    ? "Mic audio active — speak now"
                    : "Tap mic again when finished"
                : captureMode === "whisper_audio"
                  ? "MediaRecorder audio upload → faster-whisper"
                  : micSupported
                    ? "Browser Speech Recognition ready"
                    : "Browser SpeechRecognition unsupported here — use MediaRecorder or Demo Mode"}
            </p>

            {/* Exact error message displayed directly below the microphone */}
            {micState === "error" && errorMsg && (
              <div
                role="alert"
                className="mt-3 w-full rounded-2xl border border-rose-200 bg-rose-50 p-3 text-left text-xs text-rose-900"
              >
                <p className="font-bold uppercase tracking-wide text-rose-800">
                  {micErrorCode ? `Error: ${micErrorCode}` : "Microphone Error"}
                </p>
                <p className="mt-1 leading-relaxed">{errorMsg}</p>
                {captureMode !== "whisper_audio" && (
                  <button
                    type="button"
                    onClick={() => {
                      setCaptureMode("whisper_audio");
                      setOfferWhisperFallback(false);
                      setMicErrorCode(null);
                      setErrorMsg(null);
                      setMicState("idle");
                      setRecordingStatus(
                        voiceStatus?.whisper_installed
                          ? "Switched to MediaRecorder (Local Whisper) — tap Mic to record."
                          : "Switched to MediaRecorder (Local Whisper) — optional faster-whisper required on backend; Demo Mode & Text Fallback also active."
                      );
                    }}
                    className="mt-2 w-full rounded-xl border border-rose-300 bg-white px-3 py-1.5 text-center font-bold text-rose-900 hover:bg-rose-100"
                  >
                    Record Audio (Local Whisper Alternative)
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-col justify-between gap-4 lg:col-span-8">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label
                  htmlFor="voice-transcript-input"
                  className="mb-1.5 block text-sm font-bold text-slate-700"
                >
                  Transcribed Message / Text Fallback
                </label>
                <input
                  id="voice-transcript-input"
                  type="text"
                  value={transcriptInput}
                  onChange={(e) => setTranscriptInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      void handleAnalyze(transcriptInput);
                    }
                  }}
                  placeholder={
                    pendingContext
                      ? 'Reply e.g. "Haan", "Aloo 28 karo", or "Nahi cancel"'
                      : 'e.g. "Aaj tamatar 30 rupees kilo, aloo 25."'
                  }
                  className="min-h-12 w-full rounded-2xl border border-slate-300 bg-white px-4 py-3 text-base text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-100"
                />
              </div>

              <div>
                <label
                  htmlFor="customer-select"
                  className="mb-1.5 block text-sm font-bold text-slate-700"
                >
                  Customer (for orders)
                </label>
                <select
                  id="customer-select"
                  value={selectedCustomer}
                  onChange={(e) => setSelectedCustomer(e.target.value)}
                  className="min-h-12 w-full rounded-2xl border border-slate-300 bg-white px-3 py-3 text-base font-medium text-slate-900 focus:border-blue-700 focus:outline-none"
                >
                  <option value="Walk-in Customer">Walk-in Customer</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={processing || !transcriptInput.trim()}
                onClick={() =>
                  void handleAnalyze(transcriptInput, language, "text_fallback", "auto")
                }
                className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-blue-800 px-6 py-3 text-base font-bold text-white shadow-sm hover:bg-blue-900 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Send className="h-5 w-5" />
                {processing ? "Interpreting..." : "Interpret Command"}
              </button>

              {result && (
                <button
                  type="button"
                  onClick={() =>
                    speakNativeReply(
                      result.tts_text || result.voice_reply,
                      language,
                      true
                    )
                  }
                  className="inline-flex min-h-12 items-center gap-2 rounded-2xl border border-slate-300 bg-white px-4 py-3 text-base font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Volume2 className="h-5 w-5 text-blue-700" />
                  {ttsVoiceStatus && !ttsVoiceStatus[language]
                    ? "Try Voice Reply (Text Fallback Active)"
                    : "Replay Voice Reply"}
                </button>
              )}
              {ttsPlaybackInfo && (
                <span className="text-xs font-semibold text-emerald-700">
                  {ttsPlaybackInfo}
                </span>
              )}
            </div>

            {/* Live Transcription Preview */}
            <div className="rounded-2xl border border-blue-100 bg-blue-50/50 px-4 py-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-blue-800">
                  Transcription Preview
                </span>
                <span className="text-xs font-semibold text-slate-500">
                  {LANGUAGE_OPTIONS.find((l) => l.code === language)?.label} mode
                </span>
              </div>
              <p className="mt-1 text-base font-semibold text-slate-900">
                {transcriptInput.trim()
                  ? `"${transcriptInput}"`
                  : "Waiting for voice input, typed command, or a Demo Mode phrase below..."}
              </p>
            </div>

            {/* Demo Mode Quick Triggers */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Demo Mode — Click to Simulate Voice Messages
              </p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {DEMO_PHRASES.map((demo) => (
                  <button
                    key={demo.id}
                    type="button"
                    disabled={processing}
                    onClick={() => handleDemoClick(demo)}
                    className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-left text-sm font-semibold text-slate-800 shadow-xs transition hover:border-blue-400 hover:bg-blue-50 disabled:opacity-50"
                  >
                    <span className="block text-[11px] font-bold uppercase text-blue-700">
                      {demo.badge}
                    </span>
                    {demo.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {ttsNotice && (
          <div className="mt-4 rounded-2xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-sm font-semibold text-blue-900">
            {ttsNotice}
          </div>
        )}

        {errorMsg && (
          <div className="mt-4 flex flex-col gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-base font-medium text-rose-800 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <span>{errorMsg}</span>
            </div>
            {offerWhisperFallback && captureMode !== "whisper_audio" && (
              <button
                type="button"
                onClick={() => {
                  setCaptureMode("whisper_audio");
                  setOfferWhisperFallback(false);
                  setErrorMsg(null);
                  setMicState("idle");
                  setRecordingStatus(
                    voiceStatus?.whisper_installed
                      ? "Switched to Local Whisper — tap Mic to record an audio clip."
                      : "Switched to Local Whisper mode (optional faster-whisper required on backend; Demo Mode & Text Fallback also work)."
                  );
                }}
                className="shrink-0 rounded-xl border border-rose-300 bg-white px-3.5 py-2 text-sm font-bold text-rose-900 hover:bg-rose-100"
              >
                Use Local Whisper ({voiceStatus?.whisper_installed ? "Ready" : "Optional"})
              </button>
            )}
          </div>
        )}

        {actionFeedback && (
          <div
            className={`mt-4 flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-base font-semibold ${
              actionFeedback.type === "cancelled"
                ? "border-amber-200 bg-amber-50 text-amber-900"
                : "border-emerald-200 bg-emerald-50 text-emerald-900"
            }`}
          >
            <span>{actionFeedback.message}</span>
            <button
              type="button"
              onClick={() => setActionFeedback(null)}
              className="rounded-xl px-2.5 py-1 text-xs font-bold uppercase hover:bg-white/70"
            >
              Dismiss
            </button>
          </div>
        )}
      </div>

      {/* Simulated Customer Price Broadcast Confirmation */}
      {broadcastBanner && (
        <div className="rounded-3xl border-2 border-emerald-200 bg-emerald-50 p-6 shadow-sm">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-7 w-7 shrink-0 text-emerald-700" />
              <div>
                <span className="inline-block rounded-full bg-emerald-200/80 px-3 py-0.5 text-xs font-bold uppercase tracking-wider text-emerald-900">
                  Simulated Customer Price List Broadcast (Mock Channel)
                </span>
                <h3 className="mt-1.5 text-xl font-bold text-emerald-950">
                  Prices Updated &amp; Shared with {broadcastBanner.recipient_count}{" "}
                  Saved Customers
                </h3>
                <p className="mt-1 rounded-2xl bg-white/90 px-4 py-3 text-base font-semibold text-slate-800">
                  {broadcastBanner.message}
                </p>
                <p className="mt-2 text-sm text-emerald-900">
                  Recipients (simulated):{" "}
                  {(() => {
                    try {
                      return (JSON.parse(broadcastBanner.recipients_summary) as string[]).join(", ");
                    } catch {
                      return "Saved customers";
                    }
                  })()}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setBroadcastBanner(null)}
              className="self-start rounded-xl px-3 py-1.5 text-sm font-bold text-emerald-800 hover:bg-emerald-100"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* AI Interpretation & Conversational Confirmation Card */}
      {result && (
        <div className="rounded-3xl border-2 border-blue-200 bg-white p-6 shadow-md">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <span className="inline-block rounded-full bg-blue-100 px-3 py-1 text-xs font-bold uppercase tracking-wider text-blue-900">
                AI Interpretation &bull; {result.intent.replace("_", " ")}
              </span>
              <p className="mt-2 text-lg font-bold text-slate-900">
                Heard: &ldquo;{result.transcript}&rdquo;
              </p>
              {result.tts_text && (
                <p className="mt-1 text-sm font-semibold text-blue-800">
                  Assistant Voice Reply: {result.tts_text}
                </p>
              )}
            </div>
            <div className="flex flex-col items-end gap-1 text-xs font-semibold text-slate-500">
              <span>Engine: {result.speech_engine}</span>
              {typeof result.transcription_confidence === "number" && (
                <span
                  data-testid="transcription-confidence-badge"
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                    result.low_transcription_confidence
                      ? "bg-amber-100 text-amber-900"
                      : "bg-emerald-100 text-emerald-900"
                  }`}
                >
                  Transcript Confidence: {Math.round(result.transcription_confidence * 100)}%
                </span>
              )}
            </div>
          </div>

          {/* Low Confidence / Unknown Intent Manual Transcript Correction */}
          {(result.low_transcription_confidence || result.intent === "unknown") && (
            <div
              data-testid="manual-transcript-correction"
              className="mt-4 rounded-2xl border border-amber-300 bg-amber-50 p-4"
            >
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
                <div className="flex-1">
                  <p className="text-sm font-bold text-amber-950">
                    {result.low_transcription_confidence
                      ? `Low Transcription Confidence (${
                          typeof result.transcription_confidence === "number"
                            ? `${Math.round(result.transcription_confidence * 100)}%`
                            : "uncertain"
                        }) — Review & correct the transcript below before confirming`
                      : "Command Not Recognized — Edit the transcript below and re-interpret"}
                  </p>
                  <div className="mt-2.5 flex flex-col gap-2 sm:flex-row">
                    <input
                      type="text"
                      aria-label="Correct transcribed command"
                      data-testid="manual-transcript-input"
                      value={manualTranscript}
                      onChange={(e) => setManualTranscript(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && manualTranscript.trim()) {
                          setTranscriptInput(manualTranscript);
                          void handleAnalyze(
                            manualTranscript,
                            language,
                            "text_fallback",
                            "auto",
                            null
                          );
                        }
                      }}
                      className="min-h-11 flex-1 rounded-xl border border-amber-300 bg-white px-3.5 py-2 text-base font-medium text-slate-900 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-100"
                    />
                    <button
                      type="button"
                      disabled={processing || !manualTranscript.trim()}
                      onClick={() => {
                        setTranscriptInput(manualTranscript);
                        void handleAnalyze(
                          manualTranscript,
                          language,
                          "text_fallback",
                          "auto",
                          null
                        );
                      }}
                      className="min-h-11 shrink-0 rounded-xl bg-blue-800 px-4 py-2 text-sm font-bold text-white hover:bg-blue-900 disabled:opacity-50"
                    >
                      Re-interpret
                    </button>
                    <button
                      type="button"
                      disabled={processing || !manualTranscript.trim()}
                      onClick={() => {
                        setTranscriptInput(manualTranscript);
                        void handleAnalyze(
                          manualTranscript,
                          language,
                          "text_fallback",
                          "shopkeeper",
                          null
                        );
                      }}
                      className="min-h-11 shrink-0 rounded-xl border border-blue-300 bg-white px-4 py-2 text-sm font-bold text-blue-900 hover:bg-blue-50 disabled:opacity-50"
                    >
                      Parse as Price Update
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Conversational Voice Confirmation Bar */}
          {pendingContext && (
            <div className="mt-4 rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-indigo-800">
                    {result.intent === "price_update"
                      ? pendingPriceReviews.length > 0 || result.needs_clarification
                        ? "Price-Update Clarification Active — Review Items Below"
                        : "Price-Update Confirmation Active — No Button Required"
                      : result.needs_clarification
                        ? "Clarification Active — Repeat Unclear Item"
                        : "Voice Confirmation Active — No Button Required"}
                  </p>
                  <p className="mt-0.5 text-sm font-semibold text-indigo-950">
                    {result.intent === "price_update"
                      ? pendingPriceReviews.length > 0 || result.needs_clarification
                        ? "Approve or skip flagged items in the Price-Update Review below, or speak/type a rate correction (e.g. 'Tamatar 30 rupaye kilo')."
                        : "Speak 'Haan' to confirm, 'Aloo 28 karo' to adjust, or use the buttons below."
                      : result.needs_clarification
                        ? "Speak or type the unclear item (e.g. '2 kilo tamatar') to complete the order, or cancel."
                        : "Speak or tap a voice reply below to confirm, edit, or cancel."}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isRequestingPermission || processing}
                  onClick={() => void toggleMicrophone()}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-indigo-700 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-800 disabled:opacity-60"
                >
                  <Mic className="h-4 w-4" />
                  {isListening ? "Stop Mic" : "Reply by Voice"}
                </button>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {(result.intent === "price_update"
                  ? PRICE_VOICE_REPLY_CHIPS[language]
                  : VOICE_REPLY_CHIPS[language]
                )
                  .filter(
                    (chip) =>
                      (!result.needs_clarification && pendingPriceReviews.length === 0) ||
                      chip.tone === "cancel" ||
                      result.intent === "price_update" ||
                      result.ambiguous_items.some(
                        (a) =>
                          a.missing_field === "new_product_approval" ||
                          (a.suggested_product_id !== null &&
                            a.suggested_product_id !== undefined &&
                            a.suggested_price !== null &&
                            a.suggested_price !== undefined)
                      )
                  )
                  .map((chip) => (
                  <button
                    key={chip.label}
                    type="button"
                    disabled={processing}
                    onClick={() => handleVoiceReplySimulation(chip.transcript)}
                    className={`rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                      chip.tone === "confirm"
                        ? "border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100"
                        : chip.tone === "cancel"
                          ? "border-rose-300 bg-rose-50 text-rose-900 hover:bg-rose-100"
                          : "border-blue-300 bg-blue-50 text-blue-900 hover:bg-blue-100"
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Customer-Order & Unknown Ambiguity / Clarification Guard (never shown for price_update) */}
          {result.needs_clarification && result.intent !== "price_update" && (
            <div className="mt-4 rounded-2xl border border-amber-300 bg-amber-50 p-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-amber-700" />
                <div className="flex-1">
                  <p className="text-base font-bold text-amber-950">
                    {result.mark_for_review
                      ? "Unresolved Items — Requires Shopkeeper Review"
                      : "Clarification or Approval Needed (Never Guesses Prices or Products)"}
                  </p>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-sm font-medium text-amber-900">
                    {result.ambiguous_items.map((amb, idx) => (
                      <li key={idx}>
                        <span className="font-bold">&ldquo;{amb.spoken_text}&rdquo;</span>:{" "}
                        {amb.reason}
                      </li>
                    ))}
                  </ul>
                  <div className="mt-4 flex flex-wrap gap-3">
                    {result.ambiguous_items.some(
                      (a) =>
                        a.missing_field === "new_product_approval" ||
                        (a.suggested_product_id && a.suggested_price !== null)
                    ) && (
                      <button
                        type="button"
                        disabled={processing}
                        onClick={() => handleVoiceReplySimulation("Haan")}
                        className="min-h-11 rounded-2xl bg-emerald-600 px-5 py-2 text-sm font-bold text-white hover:bg-emerald-700"
                      >
                        Approve Suggested Item
                      </button>
                    )}

                    {result.mark_for_review && (
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleSaveForReview()}
                        className="min-h-11 rounded-2xl bg-amber-600 px-5 py-2 text-sm font-bold text-white hover:bg-amber-700 disabled:opacity-50"
                      >
                        {submitting ? "Saving..." : "Save Order for Shopkeeper Review"}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        const activePending = pendingContextRef.current;
                        setResult(null);
                        setPendingContext(null);
                        setEditablePrices([]);
                        setPendingPriceReviews([]);
                        setClarificationAttempt(0);
                        if (activePending) {
                          void api
                            .processVoice({
                              transcript: "Nahi",
                              language,
                              audio_source: "text_fallback",
                              session_id: sessionId,
                              pending_context: activePending,
                            })
                            .catch(() => null);
                        }
                      }}
                      className="min-h-11 rounded-2xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Dedicated Price-Update Review & Confirmation Section */}
          {result.intent === "price_update" &&
            (editablePrices.length > 0 || pendingPriceReviews.length > 0) && (
            <div data-testid="price-update-review" className="mt-5 space-y-4">
              <div className="rounded-2xl bg-blue-50 px-5 py-4">
                <p className="text-xs font-bold uppercase tracking-wider text-blue-800">
                  Price-Update Review &bull; Confirmation Required Before Saving
                </p>
                <p className="mt-1 text-xl font-extrabold text-blue-950">
                  {editablePrices.length > 0
                    ? `Proposed Rates: ${editablePrices
                        .map(
                          (item) =>
                            `${item.product_name} ${formatRupees(item.price)}/${item.unit}`
                        )
                        .join(", ")}`
                    : "Review & approve flagged items below"}
                  {pendingPriceReviews.length > 0
                    ? ` • ${pendingPriceReviews.length} item${
                        pendingPriceReviews.length > 1 ? "s" : ""
                      } awaiting approval`
                    : ""}
                </p>
              </div>

              {pendingPriceReviews.length > 0 && (
                <div
                  data-testid="pending-price-review-list"
                  className="space-y-3 rounded-2xl border border-amber-300 bg-amber-50 p-4"
                >
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-5 w-5 shrink-0 text-amber-700" />
                    <p className="text-sm font-bold text-amber-950">
                      Items Needing Shopkeeper Review Before Confirmation (No Auto-Save)
                    </p>
                  </div>
                  <div className="space-y-2.5">
                    {pendingPriceReviews.map((amb, idx) => (
                      <div
                        key={`pending-price-${idx}-${amb.spoken_text}`}
                        data-testid="pending-price-review-card"
                        data-product={amb.suggested_product || amb.spoken_text}
                        data-price={amb.suggested_price ?? ""}
                        data-unit={amb.suggested_unit ?? "kg"}
                        className="flex flex-col justify-between gap-3 rounded-xl border border-amber-200 bg-white p-3.5 sm:flex-row sm:items-center"
                      >
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-base font-bold text-slate-900">
                              {amb.suggested_product || amb.spoken_text}
                            </p>
                            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">
                              {amb.missing_field === "new_product_approval"
                                ? "New Product Approval"
                                : "Needs Review"}
                            </span>
                            {amb.suggested_price !== null &&
                              amb.suggested_price !== undefined && (
                                <span className="text-sm font-extrabold text-blue-900">
                                  Proposed: {formatRupees(amb.suggested_price)}/
                                  {amb.suggested_unit || "kg"}
                                </span>
                              )}
                          </div>
                          <p className="mt-0.5 text-xs font-medium text-slate-600">
                            {amb.reason}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {amb.suggested_product &&
                            amb.suggested_price !== null &&
                            amb.suggested_price !== undefined && (
                              <button
                                type="button"
                                onClick={() => {
                                  const proposedName = amb.suggested_product as string;
                                  const proposedPrice = Number(amb.suggested_price);
                                  const proposedUnit = amb.suggested_unit || "kg";
                                  const newItem: ExtractedPriceItem = {
                                    product_id: amb.suggested_product_id ?? null,
                                    product_name: proposedName,
                                    spoken_name: proposedName,
                                    price: proposedPrice,
                                    unit: proposedUnit,
                                    previous_price: null,
                                    is_new_product:
                                      amb.missing_field === "new_product_approval",
                                    confidence: amb.confidence || 1.0,
                                    match_type:
                                      amb.missing_field === "new_product_approval"
                                        ? "new_product"
                                        : "fuzzy",
                                  };
                                  setEditablePrices((prev) => {
                                    const existingIdx = prev.findIndex(
                                      (p) =>
                                        p.product_name.toLowerCase() ===
                                        proposedName.toLowerCase()
                                    );
                                    if (existingIdx >= 0) {
                                      return prev.map((p, i) =>
                                        i === existingIdx ? newItem : p
                                      );
                                    }
                                    return [...prev, newItem];
                                  });
                                  setPendingPriceReviews((prev) =>
                                    prev.filter((_, rIdx) => rIdx !== idx)
                                  );
                                }}
                                className="min-h-10 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
                              >
                                Approve &amp; Include
                              </button>
                            )}
                          <button
                            type="button"
                            onClick={() =>
                              setPendingPriceReviews((prev) =>
                                prev.filter((_, rIdx) => rIdx !== idx)
                              )
                            }
                            className="min-h-10 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            Skip Item
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {editablePrices.length > 0 && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {editablePrices.map((item, idx) => (
                    <div
                      key={`${item.product_name}-${idx}`}
                      data-testid="extracted-price-card"
                      data-product={item.product_name}
                      data-price={item.price}
                      data-unit={item.unit}
                      className="flex items-center justify-between rounded-2xl border border-slate-200 p-4"
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-lg font-bold text-slate-900">
                            {item.product_name}
                          </p>
                          {item.is_new_product && (
                            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                              New product
                            </span>
                          )}
                          {item.match_type &&
                            item.match_type !== "exact" &&
                            item.match_type !== "new_product" && (
                              <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-700">
                                {item.match_type}{" "}
                                {item.confidence
                                  ? `${Math.round(item.confidence * 100)}%`
                                  : ""}
                              </span>
                            )}
                        </div>
                        <p className="text-sm text-slate-500">
                          {item.previous_price !== null
                            ? `Previous: ${formatRupees(item.previous_price)}/${item.unit}`
                            : "New catalog item (saved only after confirm)"}
                        </p>
                      </div>

                      {editingPrices ? (
                        <div className="flex items-center gap-2">
                          <span className="text-base font-bold text-slate-600">₹</span>
                          <input
                            type="number"
                            min="1"
                            step="0.5"
                            value={item.price}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              setEditablePrices((prev) =>
                                prev.map((row, rIdx) =>
                                  rIdx === idx ? { ...row, price: val } : row
                                )
                              );
                            }}
                            className="w-24 rounded-xl border border-slate-300 px-3 py-2 text-right text-lg font-bold"
                          />
                          <select
                            aria-label={`Unit for ${item.product_name}`}
                            value={item.unit}
                            onChange={(e) => {
                              const unitVal = e.target.value;
                              setEditablePrices((prev) =>
                                prev.map((row, rIdx) =>
                                  rIdx === idx ? { ...row, unit: unitVal } : row
                                )
                              );
                            }}
                            className="rounded-xl border border-slate-300 bg-white px-2 py-2 text-sm font-semibold text-slate-700"
                          >
                            <option value="kg">/kg</option>
                            <option value="litre">/litre</option>
                            <option value="piece">/piece</option>
                          </select>
                        </div>
                      ) : (
                        <p className="text-2xl font-extrabold text-blue-900">
                          {formatRupees(item.price)}
                          <span className="text-sm font-semibold text-slate-500">
                            /{item.unit}
                          </span>
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="button"
                  disabled={
                    submitting ||
                    editablePrices.length === 0 ||
                    pendingPriceReviews.length > 0
                  }
                  onClick={() => void handleConfirmPrices()}
                  className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-6 py-3 text-base font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50 sm:w-auto"
                >
                  <CheckCircle2 className="h-5 w-5" />
                  {submitting ? "Updating..." : "Confirm Prices & Share"}
                </button>

                {editablePrices.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setEditingPrices((prev) => !prev)}
                    className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-blue-200 bg-blue-50 px-5 py-3 text-base font-bold text-blue-900 hover:bg-blue-100 sm:w-auto"
                  >
                    <Edit3 className="h-5 w-5" />
                    {editingPrices ? "Done Editing" : "Edit Prices"}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    const activePending = pendingContextRef.current;
                    setResult(null);
                    setPendingContext(null);
                    setEditablePrices([]);
                    setPendingPriceReviews([]);
                    setEditingPrices(false);
                    setClarificationAttempt(0);
                    if (activePending) {
                      void api
                        .processVoice({
                          transcript: "Nahi",
                          language,
                          audio_source: "text_fallback",
                          session_id: sessionId,
                          pending_context: activePending,
                        })
                        .catch(() => null);
                    }
                    setActionFeedback({
                      type: "cancelled",
                      message: "Cancelled — prices were NOT published or saved.",
                    });
                  }}
                  className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-slate-300 bg-white px-5 py-3 text-base font-semibold text-slate-700 hover:bg-slate-50 sm:w-auto"
                >
                  <XCircle className="h-5 w-5" />
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* Customer Order Calculation & Bill Confirmation */}
          {result.intent === "place_order" && result.extracted_orders.length > 0 && (
            <div className="mt-5 space-y-4">
              <div className="overflow-hidden rounded-2xl border border-slate-200">
                <table className="w-full text-left text-base">
                  <thead className="bg-slate-50 text-xs font-bold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Product</th>
                      <th className="px-4 py-3 text-right">Quantity</th>
                      <th className="px-4 py-3 text-right">Unit Price</th>
                      <th className="px-4 py-3 text-right">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {result.extracted_orders.map((item, idx) => (
                      <tr key={idx}>
                        <td className="px-4 py-3 font-bold text-slate-900">
                          {item.product_name}
                        </td>
                        <td className="px-4 py-3 text-right text-slate-700">
                          {item.quantity} {item.unit}
                        </td>
                        <td className="px-4 py-3 text-right text-slate-700">
                          {formatRupees(item.unit_price)}
                        </td>
                        <td className="px-4 py-3 text-right font-bold text-slate-900">
                          {formatRupees(item.subtotal)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-slate-200 bg-blue-50">
                      <td
                        colSpan={3}
                        className="px-4 py-3.5 text-lg font-bold text-blue-950"
                      >
                        {result.needs_clarification
                          ? `Partial Subtotal — Incomplete Order (${selectedCustomer})`
                          : `Calculated Total (${selectedCustomer})`}
                      </td>
                      <td className="px-4 py-3.5 text-right text-2xl font-extrabold text-blue-900">
                        {formatRupees(result.calculated_total)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={submitting || result.needs_clarification}
                  onClick={() => void handleCreateOrder(true)}
                  className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-6 py-3 text-base font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50 sm:w-auto"
                >
                  <CheckCircle2 className="h-5 w-5" />
                  {submitting ? "Generating Bill..." : "Confirm Order & Generate Bill"}
                </button>

                <button
                  type="button"
                  disabled={submitting || result.needs_clarification}
                  onClick={() => void handleCreateOrder(false)}
                  className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-blue-200 bg-blue-50 px-5 py-3 text-base font-bold text-blue-900 hover:bg-blue-100 disabled:opacity-50 sm:w-auto"
                >
                  Save as Pending
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setResult(null);
                    setPendingContext(null);
                    setActionFeedback({
                      type: "cancelled",
                      message: "Cancelled — customer order was NOT created.",
                    });
                  }}
                  className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-slate-300 bg-white px-5 py-3 text-base font-semibold text-slate-700 hover:bg-slate-50 sm:w-auto"
                >
                  <XCircle className="h-5 w-5" />
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* Daily Summary Output */}
          {result.intent === "daily_summary" && (
            <div className="mt-5 flex flex-col gap-3 rounded-2xl bg-emerald-50 p-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <MessageSquareText className="mt-0.5 h-7 w-7 text-emerald-700" />
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-emerald-800">
                    Daily Voice Summary
                  </p>
                  <p className="mt-1 text-2xl font-extrabold text-emerald-950">
                    {result.confirmation_prompt}
                  </p>
                  <p className="mt-1 text-sm font-medium text-emerald-900">
                    {result.voice_reply}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setResult(null)}
                className="self-start rounded-xl bg-white px-4 py-2 text-sm font-bold text-emerald-900 shadow-xs"
              >
                Close
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
