"use client";

import {
  BarChart3,
  LayoutDashboard,
  Mic,
  Settings,
  ShoppingBag,
  Tag,
  Users,
  X,
} from "lucide-react";
import type { NavSection } from "@/types";

interface SidebarProps {
  activeSection: NavSection;
  onSelect: (section: NavSection) => void;
  shopName: string;
  ownerName: string;
  pendingOrdersCount: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "prices", label: "Price List", icon: Tag },
  { id: "orders", label: "Orders", icon: ShoppingBag },
  { id: "customers", label: "Customers", icon: Users },
  { id: "reports", label: "Sales Reports", icon: BarChart3 },
  { id: "settings", label: "Settings", icon: Settings },
];

export function Sidebar({
  activeSection,
  onSelect,
  shopName,
  ownerName,
  pendingOrdersCount,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const handleSelect = (id: NavSection) => {
    onSelect(id);
    onCloseMobile();
  };

  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 lg:hidden"
          onClick={onCloseMobile}
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-72 flex-col border-r border-slate-200 bg-white transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-5">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-blue-800 text-white shadow-sm">
              <Mic className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-blue-950">
                {shopName}
              </h1>
              <p className="text-xs font-medium text-slate-500">
                {ownerName} &bull; Awaaz Dukaan
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCloseMobile}
            className="rounded-xl p-2 text-slate-500 hover:bg-slate-100 lg:hidden"
            aria-label="Close navigation menu"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 space-y-1.5 px-4 py-5" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`nav-${item.id}`}
                aria-current={active ? "page" : undefined}
                onClick={() => handleSelect(item.id)}
                className={`flex w-full items-center justify-between rounded-2xl px-4 py-3.5 text-left text-base font-semibold transition-colors ${
                  active
                    ? "bg-blue-800 text-white shadow-sm"
                    : "text-slate-700 hover:bg-blue-50 hover:text-blue-900"
                }`}
              >
                <span className="flex items-center gap-3.5">
                  <Icon
                    className={`h-5 w-5 ${
                      active ? "text-white" : "text-slate-500"
                    }`}
                  />
                  {item.label}
                </span>
                {item.id === "orders" && pendingOrdersCount > 0 && (
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                      active
                        ? "bg-white text-blue-900"
                        : "bg-amber-100 text-amber-800"
                    }`}
                  >
                    {pendingOrdersCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-100 p-4">
          <div className="rounded-2xl bg-blue-50 p-4">
            <p className="text-xs font-bold uppercase tracking-wider text-blue-800">
              Voice Ready
            </p>
            <p className="mt-1 text-sm text-slate-700">
              Supports Hindi, Kannada &amp; Tamil with Demo Mode fallback.
            </p>
          </div>
        </div>
      </aside>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Mobile quick navigation"
        className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t border-slate-200 bg-white/95 px-1 py-1.5 backdrop-blur lg:hidden"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              data-testid={`mobile-nav-${item.id}`}
              aria-current={active ? "page" : undefined}
              onClick={() => onSelect(item.id)}
              className={`relative flex min-h-12 flex-1 flex-col items-center justify-center rounded-xl px-1 py-1 text-[11px] font-bold transition-colors ${
                active
                  ? "bg-blue-50 text-blue-800"
                  : "text-slate-500 hover:text-slate-800"
              }`}
            >
              <Icon className="h-5 w-5" />
              <span className="mt-0.5 truncate max-w-full">
                {item.id === "prices"
                  ? "Prices"
                  : item.id === "reports"
                    ? "Reports"
                    : item.label}
              </span>
              {item.id === "orders" && pendingOrdersCount > 0 && (
                <span className="absolute right-2 top-1 rounded-full bg-amber-500 px-1.5 text-[10px] font-extrabold text-white">
                  {pendingOrdersCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </>
  );
}
