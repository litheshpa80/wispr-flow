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
import { api } from "@/lib/api";
import {
  createSpeechRecognition,
  formatRupees,
  isSpeechRecognitionSupported,
  LANGUAGE_OPTIONS,
  speakText,
} from "@/lib/speech";
import type {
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
};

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
  const [isListening, setIsListening] = useState(false);
  const [recordingStatus, setRecordingStatus] = useState(
    "Ready — tap the microphone or use Demo Mode"
  );
  const [transcriptInput, setTranscriptInput] = useState("");
  const [selectedCustomer, setSelectedCustomer] = useState("Anita Sharma");
  const [processing, setProcessing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [ttsNotice, setTtsNotice] = useState<string | null>(null);
  const [clarificationAttempt, setClarificationAttempt] = useState(0);

  const [sessionId] = useState(
    () => `awaaz-${Math.random().toString(36).slice(2, 10)}`
  );
  const [pendingContext, setPendingContext] = useState<VoicePendingContext | null>(
    null
  );
  const [result, setResult] = useState<VoiceProcessResponse | null>(null);
  const [editingPrices, setEditingPrices] = useState(false);
  const [editablePrices, setEditablePrices] = useState<ExtractedPriceItem[]>([]);
  const [broadcastBanner, setBroadcastBanner] = useState<BroadcastLog | null>(
    null
  );
  const [actionFeedback, setActionFeedback] = useState<{
    type: "cancelled" | "confirmed";
    message: string;
  } | null>(null);

  const recognitionRef = useRef<ReturnType<typeof createSpeechRecognition>>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    setMicSupported(isSpeechRecognitionSupported());
    void api
      .getVoiceStatus()
      .then((status) => {
        setVoiceStatus(status);
        if (status.configured_provider === "whisper" && status.whisper_installed) {
          setCaptureMode("whisper_audio");
        }
      })
      .catch(() => null);
  }, []);

  const speakNativeReply = (text: string, lang: LanguageCode, force = false) => {
    const speakRes = speakText(text, lang, force || voiceRepliesEnabled);
    if (!speakRes.spoken && speakRes.reason === "missing_regional_voice") {
      const langLabel =
        LANGUAGE_OPTIONS.find((l) => l.code === lang)?.label || lang;
      setTtsNotice(
        `${langLabel} browser TTS voice pack is not installed on this device — showing native script response instead of speaking English.`
      );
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
      setEditingPrices(false);
      setClarificationAttempt(0);
      setActionFeedback({
        type: "cancelled",
        message: response.voice_reply,
      });
      return;
    }

    setResult(response);
    setPendingContext(response.pending_context || null);
    setEditablePrices(response.extracted_prices);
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
    activePending: VoicePendingContext | null = pendingContext
  ) => {
    const trimmed = text.trim();
    if (!trimmed) {
      setErrorMsg("Please speak or enter a command first.");
      return;
    }

    const activeLang = overrideLang || language;
    setProcessing(true);
    setErrorMsg(null);
    setBroadcastBanner(null);
    setActionFeedback(null);

    try {
      const response = await api.processVoice({
        transcript: trimmed,
        language: activeLang,
        role,
        customer_name: selectedCustomer || "Walk-in Customer",
        clarification_attempt: clarificationAttempt,
        audio_source: source,
        session_id: sessionId,
        pending_context: activePending,
      });
      await applyVoiceResponse(response, activeLang);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to process voice command."
      );
    } finally {
      setProcessing(false);
    }
  };

  const startWhisperAudioRecording = async () => {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setRecordingStatus(
        "Audio recording unavailable in this browser — falling back to Browser Speech / Demo Mode."
      );
      setCaptureMode("browser_stt");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (evt) => {
        if (evt.data.size > 0) audioChunksRef.current.push(evt.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setIsListening(false);
        const audioBlob = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });
        if (audioBlob.size === 0) {
          setRecordingStatus("No audio captured. Try again or use Demo Mode.");
          return;
        }
        setProcessing(true);
        setRecordingStatus("Transcribing audio via local Whisper endpoint...");
        try {
          const res = await api.transcribeAudio(audioBlob, {
            language,
            session_id: sessionId,
            customer_name: selectedCustomer,
          });
          setTranscriptInput(res.transcript);
          setRecordingStatus(`Transcribed (${res.engine})`);
          if (res.parsed_response) {
            await applyVoiceResponse(res.parsed_response, language);
          } else {
            await handleAnalyze(res.transcript, language, "whisper_local", "auto");
          }
        } catch (err) {
          setRecordingStatus(
            "Local Whisper unavailable — switch to Browser Speech or use Demo Mode."
          );
          setErrorMsg(
            err instanceof Error
              ? err.message
              : "Audio transcription failed; Browser Speech & Demo Mode remain available."
          );
        } finally {
          setProcessing(false);
        }
      };

      recorder.start();
      setIsListening(true);
      setErrorMsg(null);
      setRecordingStatus("Recording audio clip... Tap Mic to stop & transcribe.");
    } catch {
      setIsListening(false);
      setRecordingStatus(
        "Microphone permission denied or unavailable. Demo Mode & text input remain active."
      );
    }
  };

  const toggleMicrophone = () => {
    if (isListening) {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === "recording") {
        mediaRecorderRef.current.stop();
        return;
      }
      if (recognitionRef.current) {
        recognitionRef.current.stop();
        setIsListening(false);
        setRecordingStatus("Stopped listening.");
        return;
      }
    }

    if (captureMode === "whisper_audio") {
      void startWhisperAudioRecording();
      return;
    }

    const recognition = createSpeechRecognition(language);
    if (!recognition) {
      setMicSupported(false);
      setRecordingStatus(
        "Browser speech recognition unavailable here — use Demo Mode or type below."
      );
      return;
    }

    recognitionRef.current = recognition;
    setErrorMsg(null);
    setIsListening(true);
    setRecordingStatus(
      pendingContext
        ? 'Listening for your voice reply ("Haan / Howdu / Aama" or "Nahi / Beda / Vendaam")...'
        : "Listening... Speak clearly now."
    );

    let finalTranscript = "";
    let recognitionError: string | null = null;
    recognition.onresult = (event) => {
      let combined = "";
      for (let i = 0; i < event.results.length; i += 1) {
        combined += event.results[i][0].transcript;
      }
      finalTranscript = combined;
      setTranscriptInput(combined);
    };

    recognition.onerror = (event) => {
      recognitionError = event.error;
      setIsListening(false);
      const message =
        event.error === "not-allowed" || event.error === "service-not-allowed"
          ? "Microphone permission denied. Demo Mode & text input remain active."
          : event.error === "audio-capture"
            ? "No microphone device available. Demo Mode & text input remain active."
            : event.error === "network"
              ? "Browser speech service unreachable (network error). Demo Mode & text input remain active."
              : `Microphone error (${event.error}). Demo Mode & text input remain active.`;
      setRecordingStatus(message);
      setErrorMsg(message);
    };

    recognition.onend = () => {
      setIsListening(false);
      if (recognitionError) {
        return;
      }
      if (finalTranscript.trim()) {
        setRecordingStatus("Voice captured.");
        void handleAnalyze(finalTranscript, language, "browser_stt", "auto");
      } else {
        setRecordingStatus(
          "No speech detected from microphone. Tap Mic to retry, or use Demo Mode / text input."
        );
      }
    };

    try {
      recognition.start();
    } catch {
      setIsListening(false);
      const fallbackMsg =
        "Could not access microphone. Demo Mode & text input remain active.";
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
      setEditingPrices(false);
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
      const reviewItems =
        result.extracted_orders.length > 0
          ? result.extracted_orders.map((i) => ({
              product_id: i.product_id,
              product_name: i.product_name,
              quantity: i.quantity,
              unit: i.unit,
              unit_price: i.unit_price,
              needs_clarification: false,
            }))
          : result.ambiguous_items.map((a) => ({
              product_name: a.suggested_product || a.spoken_text,
              quantity: a.suggested_quantity || 1,
              unit: a.suggested_unit || "kg",
              unit_price: 0,
              needs_clarification: true,
            }));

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
                    {opt.label}{" "}
                    <span className="ml-1 text-sm font-medium opacity-90">
                      ({opt.nativeLabel})
                    </span>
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
                    : processing
                      ? "animate-pulse bg-blue-700"
                      : "bg-emerald-500"
                }`}
              />
              {isListening
                ? captureMode === "whisper_audio"
                  ? "Recording Audio Clip"
                  : "Listening"
                : processing
                  ? "Processing"
                  : "Mic Ready"}
            </div>

            <button
              type="button"
              onClick={toggleMicrophone}
              className={`relative flex h-24 w-24 items-center justify-center rounded-full text-white shadow-lg transition-transform active:scale-95 ${
                isListening
                  ? "animate-pulse bg-rose-600 ring-8 ring-rose-100"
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
              {isListening ? "Listening... Tap to Stop" : "Tap Mic to Speak"}
            </p>
            <p className="mt-1 text-sm text-slate-600">
              {captureMode === "whisper_audio"
                ? "MediaRecorder audio upload → faster-whisper"
                : micSupported
                  ? "Browser Speech Recognition ready"
                  : "Mic permission not needed for Demo Mode & Text"}
            </p>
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
                  Replay Voice Reply
                </button>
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
          <div className="mt-4 flex items-center gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-base font-medium text-rose-800">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <span>{errorMsg}</span>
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
            <span className="text-xs font-semibold text-slate-500">
              Engine: {result.speech_engine}
            </span>
          </div>

          {/* Conversational Voice Confirmation Bar */}
          {pendingContext && (
            <div className="mt-4 rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-indigo-800">
                    Voice Confirmation Active — No Button Required
                  </p>
                  <p className="mt-0.5 text-sm font-semibold text-indigo-950">
                    Speak or tap a voice reply below to confirm, edit, or cancel.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={toggleMicrophone}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-indigo-700 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-800"
                >
                  <Mic className="h-4 w-4" />
                  Reply by Voice
                </button>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {VOICE_REPLY_CHIPS[language].map((chip) => (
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

          {/* Ambiguity / Clarification / New Product Approval Guard */}
          {result.needs_clarification && (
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
                        setResult(null);
                        setPendingContext(null);
                        setClarificationAttempt(0);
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

          {/* Price Update Confirmation */}
          {result.intent === "price_update" && editablePrices.length > 0 && (
            <div className="mt-5 space-y-4">
              <div className="rounded-2xl bg-blue-50 px-5 py-4">
                <p className="text-xs font-bold uppercase tracking-wider text-blue-800">
                  Confirmation Required Before Publishing
                </p>
                <p className="mt-1 text-xl font-extrabold text-blue-950">
                  &ldquo;{result.confirmation_prompt}&rdquo;
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {editablePrices.map((item, idx) => (
                  <div
                    key={`${item.product_name}-${idx}`}
                    className="flex items-center justify-between rounded-2xl border border-slate-200 p-4"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-lg font-bold text-slate-900">
                          {item.product_name}
                        </p>
                        {item.match_type && item.match_type !== "exact" && (
                          <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-700">
                            {item.match_type}{" "}
                            {item.confidence ? `${Math.round(item.confidence * 100)}%` : ""}
                          </span>
                        )}
                      </div>
                      <p className="text-sm text-slate-500">
                        {item.previous_price !== null
                          ? `Previous: ${formatRupees(item.previous_price)}/${item.unit}`
                          : "New item"}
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
                        <span className="text-sm font-semibold text-slate-600">
                          /{item.unit}
                        </span>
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

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="button"
                  disabled={submitting || result.needs_clarification}
                  onClick={() => void handleConfirmPrices()}
                  className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-6 py-3 text-base font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50 sm:w-auto"
                >
                  <CheckCircle2 className="h-5 w-5" />
                  {submitting ? "Updating..." : "Confirm Prices & Share"}
                </button>

                <button
                  type="button"
                  onClick={() => setEditingPrices((prev) => !prev)}
                  className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-blue-200 bg-blue-50 px-5 py-3 text-base font-bold text-blue-900 hover:bg-blue-100 sm:w-auto"
                >
                  <Edit3 className="h-5 w-5" />
                  {editingPrices ? "Done Editing" : "Edit Prices"}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setResult(null);
                    setPendingContext(null);
                    setEditingPrices(false);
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
                        Calculated Total ({selectedCustomer})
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
