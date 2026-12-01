"use client";

import { Cpu, Globe, Save, Volume2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { getAvailableVoiceStatus, LANGUAGE_OPTIONS } from "@/lib/speech";
import type { LanguageCode, ShopSettings, VoiceProviderStatus } from "@/types";

interface SettingsViewProps {
  settings: ShopSettings;
  onUpdateSettings: (next: ShopSettings) => Promise<void>;
}

export function SettingsView({
  settings,
  onUpdateSettings,
}: SettingsViewProps) {
  const [shopName, setShopName] = useState(settings.shopName);
  const [ownerName, setOwnerName] = useState(settings.ownerName);
  const [defaultLanguage, setDefaultLanguage] = useState<LanguageCode>(
    settings.defaultLanguage
  );
  const [voiceRepliesEnabled, setVoiceRepliesEnabled] = useState(
    settings.voiceRepliesEnabled
  );
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [voiceStatus, setVoiceStatus] = useState<VoiceProviderStatus | null>(null);
  const [ttsVoices, setTtsVoices] = useState<Record<LanguageCode, boolean>>({
    hi: false,
    kn: false,
    ta: false,
    en: false,
  });

  useEffect(() => {
    setShopName(settings.shopName);
    setOwnerName(settings.ownerName);
    setDefaultLanguage(settings.defaultLanguage);
    setVoiceRepliesEnabled(settings.voiceRepliesEnabled);
  }, [settings]);

  useEffect(() => {
    void api.getVoiceStatus().then(setVoiceStatus).catch(() => null);
    const refreshVoices = () => setTtsVoices(getAvailableVoiceStatus());
    refreshVoices();
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.onvoiceschanged = refreshVoices;
    }
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveError(null);
    try {
      await onUpdateSettings({
        shopName: shopName.trim() || "Awaaz Dukaan",
        ownerName: ownerName.trim() || "Store Owner",
        defaultLanguage,
        voiceRepliesEnabled,
      });
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 3000);
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : "Failed to save settings."
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-2xl font-extrabold text-slate-900">
          Storefront &amp; Voice Settings
        </h2>
        <p className="mt-1 text-base text-slate-600">
          Configure your shop details, preferred regional language, and speech engine behaviour.
        </p>
      </div>

      <form
        onSubmit={(e) => void handleSave(e)}
        className="space-y-5 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm"
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-bold text-slate-700">
              Shop Name (Printed on Bills)
            </label>
            <input
              type="text"
              value={shopName}
              onChange={(e) => setShopName(e.target.value)}
              className="min-h-12 w-full rounded-2xl border border-slate-300 px-4 py-2.5 text-base"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-bold text-slate-700">
              Owner Name
            </label>
            <input
              type="text"
              value={ownerName}
              onChange={(e) => setOwnerName(e.target.value)}
              className="min-h-12 w-full rounded-2xl border border-slate-300 px-4 py-2.5 text-base"
            />
          </div>
        </div>

        <div>
          <label className="mb-2 flex items-center gap-2 text-sm font-bold text-slate-700">
            <Globe className="h-4 w-4 text-blue-700" />
            Default Voice Language
          </label>
          <div className="flex flex-wrap gap-3">
            {LANGUAGE_OPTIONS.map((opt) => (
              <button
                key={opt.code}
                type="button"
                onClick={() => setDefaultLanguage(opt.code)}
                className={`min-h-12 rounded-2xl border px-4 py-2.5 text-base font-bold ${
                  defaultLanguage === opt.code
                    ? "border-blue-800 bg-blue-800 text-white"
                    : "border-slate-200 bg-slate-50 text-slate-700"
                }`}
              >
                {opt.label}
                {opt.nativeLabel !== opt.label ? ` (${opt.nativeLabel})` : ""}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between rounded-2xl border border-slate-200 p-4">
          <div className="flex items-center gap-3">
            <Volume2 className="h-6 w-6 text-blue-800" />
            <div>
              <p className="text-base font-bold text-slate-900">
                Spoken Voice Replies (Speech Synthesis)
              </p>
              <p className="text-sm text-slate-500">
                Automatically read confirmations and daily summaries aloud.
              </p>
            </div>
          </div>
          <input
            type="checkbox"
            checked={voiceRepliesEnabled}
            onChange={(e) => setVoiceRepliesEnabled(e.target.checked)}
            className="h-6 w-6 accent-blue-800"
          />
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-blue-800 px-6 py-3 text-base font-bold text-white hover:bg-blue-900 disabled:opacity-50"
          >
            <Save className="h-5 w-5" />
            {saving ? "Saving..." : "Save Settings"}
          </button>
          {savedNotice && (
            <span className="text-base font-bold text-emerald-700">
              Settings saved across dashboard &amp; bills!
            </span>
          )}
          {saveError && (
            <span className="text-base font-bold text-rose-700">
              {saveError}
            </span>
          )}
        </div>
      </form>

      <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-2.5">
          <Cpu className="h-6 w-6 text-blue-800" />
          <h3 className="text-lg font-bold text-slate-900">
            Speech &amp; Backend Architecture
          </h3>
        </div>
        <dl className="mt-4 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
          <div className="rounded-2xl bg-slate-50 p-4">
            <dt className="font-bold text-slate-500">Active Speech Layer</dt>
            <dd className="mt-1 font-semibold text-slate-900">
              MediaRecorder + Browser Web Speech API + Simulated Demo
            </dd>
          </div>
          <div className="rounded-2xl bg-slate-50 p-4">
            <dt className="font-bold text-slate-500">Local Whisper (faster-whisper)</dt>
            <dd className="mt-1 font-semibold text-slate-900">
              {voiceStatus
                ? voiceStatus.whisper_installed
                  ? `Installed (${voiceStatus.whisper_model_size}, provider: ${voiceStatus.configured_provider})`
                  : `Optional package not installed (provider: ${voiceStatus.configured_provider}, Browser STT fallback active)`
                : "Checking backend speech status..."}
            </dd>
          </div>
          <div className="rounded-2xl bg-slate-50 p-4">
            <dt className="font-bold text-slate-500">Regional Browser TTS Voices</dt>
            <dd className="mt-1 font-semibold text-slate-900">
              Hindi: {ttsVoices.hi ? "Installed" : "Missing"} &bull; Kannada:{" "}
              {ttsVoices.kn ? "Installed" : "Missing"} &bull; Tamil:{" "}
              {ttsVoices.ta ? "Installed" : "Missing"} &bull; English:{" "}
              {ttsVoices.en ? "Installed" : "Missing"}
            </dd>
          </div>
          <div className="rounded-2xl bg-slate-50 p-4">
            <dt className="font-bold text-slate-500">Backend API Endpoint</dt>
            <dd className="mt-1 font-semibold text-slate-900">
              {api.getBaseUrl()}
            </dd>
          </div>
          <div className="rounded-2xl bg-slate-50 p-4">
            <dt className="font-bold text-slate-500">Customer Messaging</dt>
            <dd className="mt-1 font-semibold text-slate-900">
              Simulated local broadcast log (no paid WhatsApp API required)
            </dd>
          </div>
        </dl>
      </div>
    </div>
  );
}
