"use client";

import { BarChart3, Volume2 } from "lucide-react";
import { formatRupees, speakText } from "@/lib/speech";
import type { DashboardStats, LanguageCode, SalesReport } from "@/types";

interface SalesReportsViewProps {
  stats: DashboardStats | null;
  report: SalesReport | null;
  language: LanguageCode;
}

export function SalesReportsView({
  stats,
  report,
  language,
}: SalesReportsViewProps) {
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
            onClick={() => speakText(stats.voice_summary_text, language, true)}
            className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-blue-800 px-5 py-3 text-base font-bold text-white hover:bg-blue-900"
          >
            <Volume2 className="h-5 w-5" />
            Speak Daily Summary
          </button>
        )}
      </div>

      {stats && (
        <div className="rounded-3xl border border-emerald-200 bg-emerald-50 p-6">
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-800">
            Today&apos;s Headline
          </p>
          <p className="mt-1 text-3xl font-extrabold text-emerald-950">
            {stats.daily_summary_text}
          </p>
          <p className="mt-1 text-base text-emerald-900">
            Voice summary: &ldquo;{stats.voice_summary_text}&rdquo;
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
