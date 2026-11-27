"use client";

import { Clock, IndianRupee, PackageCheck, ShoppingBag } from "lucide-react";
import { formatRupees } from "@/lib/speech";
import type { DashboardStats } from "@/types";

interface OverviewCardsProps {
  stats: DashboardStats | null;
  loading: boolean;
}

export function OverviewCards({ stats, loading }: OverviewCardsProps) {
  const cards = [
    {
      label: "Total Orders Today",
      value: stats ? String(stats.total_orders_today) : "—",
      sub: stats ? `${stats.confirmed_orders_today} confirmed today` : "Loading...",
      icon: ShoppingBag,
      accent: "bg-blue-50 text-blue-800",
    },
    {
      label: "Total Revenue Today",
      value: stats ? formatRupees(stats.total_revenue_today) : "—",
      sub: stats ? stats.daily_summary_text : "Loading...",
      icon: IndianRupee,
      accent: "bg-emerald-50 text-emerald-700",
    },
    {
      label: "Active Products",
      value: stats ? String(stats.active_products) : "—",
      sub: "Live in voice & price list",
      icon: PackageCheck,
      accent: "bg-indigo-50 text-indigo-800",
    },
    {
      label: "Pending Orders",
      value: stats ? String(stats.pending_orders) : "—",
      sub:
        stats && stats.needs_review_orders > 0
          ? `${stats.needs_review_orders} needs shopkeeper review`
          : "Ready for confirmation",
      icon: Clock,
      accent: "bg-amber-50 text-amber-700",
    },
  ];

  return (
    <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {cards.map((card) => {
        const Icon = card.icon;
        return (
          <div
            key={card.label}
            className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm transition-shadow hover:shadow-md"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-slate-500">
                  {card.label}
                </p>
                <p className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900">
                  {loading && !stats ? "..." : card.value}
                </p>
              </div>
              <div className={`rounded-2xl p-3 ${card.accent}`}>
                <Icon className="h-6 w-6" />
              </div>
            </div>
            <p className="mt-3 text-sm font-medium text-slate-600">{card.sub}</p>
          </div>
        );
      })}
    </section>
  );
}
