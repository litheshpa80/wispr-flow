"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, BarChart3, Volume2 } from "lucide-react";
import {
  formatRupees,
  getAvailableVoiceStatus,
  LANGUAGE_OPTIONS,
  onVoicesChanged,
  speakText,
} from "@/lib/speech";
import type { DashboardStats, LanguageCode, SalesReport } from "@/types";

interface SalesReportsViewProps {
  stats: DashboardStats | null;
  report: SalesReport | null;
  language: LanguageCode;
}

function getLocalizedSummaryText(
  stats: DashboardStats,
  language: LanguageCode
): string {
  const rev = Number.isInteger(stats.total_revenue_today)
    ? String(stats.total_revenue_today)
    : stats.total_revenue_today.toFixed(2).replace(/\.00$/, "");

  if (language === "en") {
    return `${stats.total_orders_today} new orders today, total revenue ${rev} rupees. ${stats.pending_orders} pending.`;
  }
  if (language === "kn") {
    return `ಇವತ್ತು ${stats.total_orders_today} ಹೊಸ ಆರ್ಡರ್‌ಗಳು ಬಂದಿವೆ, ಒಟ್ಟು ${rev} ರೂಪಾಯಿ ವ್ಯಾಪಾರವಾಗಿದೆ. ${stats.pending_orders} ಪೆಂಡಿಂಗ್ ಇವೆ.`;
  }
  if (language === "ta") {
    return `இன்று ${stats.total_orders_today} புதிய ஆர்டர்கள் வந்துள்ளன, மொத்தம் ${rev} ரூபாய் விற்பனை. ${stats.pending_orders} நிலுவையில் உள்ளன.`;
  }
  return stats.voice_summary_text;
}

export function SalesReportsView({
  stats,
  report,
  language,
}: SalesReportsViewProps) {
  const [voiceStatus, setVoiceStatus] = useState<Record<
    LanguageCode,
    boolean
  > | null>(null);
  const [summarySpeechState, setSummarySpeechState] = useState<{
    kind: "starting" | "spoken" | "unavailable";
    message: string;
    summaryText?: string;
  } | null>(null);

  useEffect(() => {
    setVoiceStatus(getAvailableVoiceStatus());
    return onVoicesChanged(() => {
      setVoiceStatus(getAvailableVoiceStatus());
    });
  }, []);

  useEffect(() => {
    setSummarySpeechState(null);
    setVoiceStatus(getAvailableVoiceStatus());
  }, [language]);

  const langLabel =
    LANGUAGE_OPTIONS.find((l) => l.code === language)?.label || language;
  const localizedSummaryText = stats
    ? getLocalizedSummaryText(stats, language)
    : "";

  const handleSpeakDailySummary = () => {
    if (!stats) return;
    const textToSpeak = getLocalizedSummaryText(stats, language);
    setVoiceStatus(getAvailableVoiceStatus());

    let settled = false;
    const result = speakText(textToSpeak, language, true, {
      onStart: (voiceName) => {
        settled = true;
        setSummarySpeechState({
          kind: "spoken",
          message: `Spoken in ${langLabel} (${voiceName}).`,
          summaryText: textToSpeak,
        });
      },
      onError: () => {
        settled = true;
        setSummarySpeechState({
          kind: "unavailable",
          message: `${langLabel} browser TTS playback could not start — audio is unavailable, showing the ${langLabel} text summary below instead (audio not spoken).`,
          summaryText: textToSpeak,
        });
      },
    });

    if (!result.spoken) {
      const reasonDetail =
        result.reason === "voices_unavailable"
          ? "browser speech voices have not loaded yet or none are installed"
          : result.reason === "unsupported"
            ? "SpeechSynthesis is unsupported in this browser"
            : result.reason === "error"
              ? "browser TTS could not initialize audio playback"
              : `${langLabel} browser TTS voice pack is not installed on this device`;
      setSummarySpeechState({
        kind: "unavailable",
        message: `Audio unavailable (${reasonDetail}) — showing the ${langLabel} text summary below instead (audio not spoken).`,
        summaryText: textToSpeak,
      });
      return;
    }

    if (!settled) {
      setSummarySpeechState({
        kind: "starting",
        message: `Starting ${langLabel} voice summary (${result.voiceName || langLabel})...`,
        summaryText: textToSpeak,
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-extrabold text-slate-900">
            Sales Reports &amp; Daily Summary
          </h2>
          <p className="mt-1 text-base text-slate-600">
            Live revenue and item-level sales calculated directly from SQLite orders.
          </p>
        </div>

        {stats && (
          <button
            type="button"
            onClick={handleSpeakDailySummary}
            className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-blue-800 px-5 py-3 text-base font-bold text-white hover:bg-blue-900"
          >
            <Volume2 className="h-5 w-5" />
            Speak Daily Summary
            {voiceStatus && !voiceStatus[language] ? " (Text Fallback)" : ""}
          </button>
        )}
      </div>

      {summarySpeechState && (
        <div
          data-testid="daily-summary-tts-feedback"
          role={summarySpeechState.kind === "unavailable" ? "status" : undefined}
          className={`rounded-3xl border px-5 py-4 ${
            summarySpeechState.kind === "spoken"
              ? "border-emerald-200 bg-emerald-50 text-emerald-950"
              : summarySpeechState.kind === "starting"
                ? "border-blue-200 bg-blue-50 text-blue-950"
                : "border-amber-200 bg-amber-50 text-amber-950"
          }`}
        >
          <div className="flex items-start gap-3">
            {summarySpeechState.kind === "unavailable" ? (
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
            ) : (
              <Volume2 className="mt-0.5 h-5 w-5 shrink-0 text-blue-700" />
            )}
            <div>
              <p className="text-sm font-bold">{summarySpeechState.message}</p>
              {summarySpeechState.summaryText && (
                <p className="mt-1 text-base font-semibold">
                  {langLabel} Summary: &ldquo;{summarySpeechState.summaryText}&rdquo;
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {stats && (
        <div className="rounded-3xl border border-emerald-200 bg-emerald-50 p-6">
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-800">
            Today&apos;s Headline
          </p>
          <p className="mt-1 text-3xl font-extrabold text-emerald-950">
            {stats.daily_summary_text}
          </p>
          <p className="mt-1 text-base text-emerald-900">
            Voice summary ({langLabel}): &ldquo;{localizedSummaryText}&rdquo;
          </p>
        </div>
      )}

      {report && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-sm font-semibold text-slate-500">
                Total Active Revenue
              </p>
              <p className="mt-2 text-3xl font-extrabold text-slate-900">
                {formatRupees(report.total_revenue_all_time)}
              </p>
            </div>
            <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-sm font-semibold text-slate-500">
                Confirmed Revenue
              </p>
              <p className="mt-2 text-3xl font-extrabold text-emerald-700">
                {formatRupees(report.confirmed_revenue)}
              </p>
            </div>
            <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-sm font-semibold text-slate-500">
                Pending / Review Revenue
              </p>
              <p className="mt-2 text-3xl font-extrabold text-amber-700">
                {formatRupees(report.pending_revenue)}
              </p>
            </div>
          </div>

          <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex items-center gap-2.5">
              <BarChart3 className="h-6 w-6 text-blue-800" />
              <h3 className="text-xl font-bold text-slate-900">
                Product-wise Sales Breakdown
              </h3>
            </div>

            <div className="mt-4 space-y-3 sm:hidden">
              {report.top_products.length === 0 ? (
                <p className="py-4 text-center text-slate-500">
                  No product sales recorded yet.
                </p>
              ) : (
                report.top_products.map((row) => (
                  <div
                    key={`${row.product_name}-${row.unit}-mobile`}
                    className="flex items-center justify-between rounded-2xl border border-slate-200 bg-slate-50/70 p-4"
                  >
                    <div>
                      <p className="text-base font-bold text-slate-900">
                        {row.product_name}
                      </p>
                      <p className="text-sm text-slate-600">
                        {row.total_quantity} {row.unit} &bull; {row.order_count} orders
                      </p>
                    </div>
                    <p className="text-lg font-extrabold text-blue-900">
                      {formatRupees(row.total_revenue)}
                    </p>
                  </div>
                ))
              )}
            </div>

            <div className="mt-4 hidden overflow-x-auto sm:block">
              <table className="w-full text-left text-base">
                <thead className="bg-slate-50 text-xs font-bold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Product</th>
                    <th className="px-4 py-3 text-right">Quantity Sold</th>
                    <th className="px-4 py-3 text-right">Orders</th>
                    <th className="px-4 py-3 text-right">Revenue</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.top_products.length === 0 ? (
                    <tr>
                      <td
                        colSpan={4}
                        className="px-4 py-6 text-center text-slate-500"
                      >
                        No product sales recorded yet.
                      </td>
                    </tr>
                  ) : (
                    report.top_products.map((row) => (
                      <tr key={`${row.product_name}-${row.unit}`}>
                        <td className="px-4 py-3 font-bold text-slate-900">
                          {row.product_name}
                        </td>
                        <td className="px-4 py-3 text-right text-slate-700">
                          {row.total_quantity} {row.unit}
                        </td>
                        <td className="px-4 py-3 text-right text-slate-700">
                          {row.order_count}
                        </td>
                        <td className="px-4 py-3 text-right font-extrabold text-blue-900">
                          {formatRupees(row.total_revenue)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
