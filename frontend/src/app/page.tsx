"use client";

import { useCallback, useEffect, useState } from "react";
import { Menu, RefreshCw, Wifi, WifiOff } from "lucide-react";
import { BillModal } from "@/components/BillModal";
import { CustomersView } from "@/components/CustomersView";
import { OrdersView } from "@/components/OrdersView";
import { OverviewCards } from "@/components/OverviewCards";
import { PriceListView } from "@/components/PriceListView";
import { SalesReportsView } from "@/components/SalesReportsView";
import { SettingsView } from "@/components/SettingsView";
import { Sidebar } from "@/components/Sidebar";
import { VoiceAssistant } from "@/components/VoiceAssistant";
import { api } from "@/lib/api";
import { formatRupees } from "@/lib/speech";
import type {
  BroadcastLog,
  Customer,
  DashboardStats,
  LanguageCode,
  NavSection,
  Order,
  Product,
  SalesReport,
  ShopSettings,
} from "@/types";

const DEFAULT_SETTINGS: ShopSettings = {
  shopName: "Awaaz Dukaan",
  ownerName: "Store Owner",
  defaultLanguage: "hi",
  voiceRepliesEnabled: true,
};

export default function HomePage() {
  const [activeSection, setActiveSection] = useState<NavSection>("dashboard");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [settings, setSettings] = useState<ShopSettings>(DEFAULT_SETTINGS);
  const [language, setLanguage] = useState<LanguageCode>("hi");

  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [broadcasts, setBroadcasts] = useState<BroadcastLog[]>([]);
  const [salesReport, setSalesReport] = useState<SalesReport | null>(null);

  const [loading, setLoading] = useState(true);
  const [backendOnline, setBackendOnline] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [billOrder, setBillOrder] = useState<Order | null>(null);
  const [updatingBillId, setUpdatingBillId] = useState<number | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem("awaaz_dukaan_settings");
      if (saved) {
        const parsed = JSON.parse(saved) as ShopSettings;
        setSettings(parsed);
        setLanguage(parsed.defaultLanguage);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const loadAllData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [
        statsRes,
        productsRes,
        ordersRes,
        customersRes,
        broadcastsRes,
        reportRes,
        settingsRes,
      ] = await Promise.all([
        api.getDashboardStats(),
        api.getProducts(),
        api.getOrders(),
        api.getCustomers(),
        api.getBroadcasts(),
        api.getSalesReport(),
        api.getSettings(),
      ]);

      setStats(statsRes);
      setProducts(productsRes);
      setOrders(ordersRes);
      setCustomers(customersRes);
      setBroadcasts(broadcastsRes);
      setSalesReport(reportRes);

      const loadedSettings: ShopSettings = {
        shopName: settingsRes.shop_name,
        ownerName: settingsRes.owner_name,
        defaultLanguage: settingsRes.default_language,
        voiceRepliesEnabled: settingsRes.voice_replies_enabled,
      };
      setSettings(loadedSettings);
      setLanguage(loadedSettings.defaultLanguage);
      try {
        localStorage.setItem(
          "awaaz_dukaan_settings",
          JSON.stringify(loadedSettings)
        );
      } catch {
        // ignore storage errors
      }
      setBackendOnline(true);
    } catch (err) {
      setBackendOnline(false);
      setLoadError(
        err instanceof Error
          ? `Backend unreachable (${err.message}). Ensure FastAPI is running on ${api.getBaseUrl()}.`
          : "Unable to connect to backend API."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAllData();
  }, [loadAllData]);

  const handleUpdateSettings = async (next: ShopSettings) => {
    const updated = await api.updateSettings({
      shop_name: next.shopName,
      owner_name: next.ownerName,
      default_language: next.defaultLanguage,
      voice_replies_enabled: next.voiceRepliesEnabled,
    });
    const normalized: ShopSettings = {
      shopName: updated.shop_name,
      ownerName: updated.owner_name,
      defaultLanguage: updated.default_language,
      voiceRepliesEnabled: updated.voice_replies_enabled,
    };
    setSettings(normalized);
    setLanguage(normalized.defaultLanguage);
    try {
      localStorage.setItem("awaaz_dukaan_settings", JSON.stringify(normalized));
    } catch {
      // ignore storage errors
    }
  };

  const handleBillStatusChange = async (
    orderId: number,
    status: "confirmed" | "rejected"
  ) => {
    setUpdatingBillId(orderId);
    try {
      const updated = await api.updateOrderStatus(orderId, status);
      setBillOrder(updated);
      await loadAllData();
    } finally {
      setUpdatingBillId(null);
    }
  };

  return (
    <div className="flex min-h-screen bg-slate-50">
      <Sidebar
        activeSection={activeSection}
        onSelect={setActiveSection}
        shopName={settings.shopName}
        ownerName={settings.ownerName}
        pendingOrdersCount={stats?.pending_orders || 0}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Header */}
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-200 bg-white/95 px-4 py-3.5 backdrop-blur sm:px-8">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-xl p-2 text-slate-700 hover:bg-slate-100 lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-6 w-6" />
            </button>
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-blue-800">
                {settings.shopName} &bull; {settings.ownerName}
              </p>
              <h2 className="text-lg font-extrabold capitalize text-slate-900 sm:text-xl">
                {activeSection === "prices"
                  ? "Price List"
                  : activeSection === "reports"
                    ? "Sales Reports"
                    : activeSection}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <span
              className={`hidden items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold sm:inline-flex ${
                backendOnline
                  ? "bg-emerald-50 text-emerald-700"
                  : "bg-rose-50 text-rose-700"
              }`}
            >
              {backendOnline ? (
                <Wifi className="h-3.5 w-3.5" />
              ) : (
                <WifiOff className="h-3.5 w-3.5" />
              )}
              {backendOnline ? "API Connected" : "API Offline"}
            </span>

            <button
              type="button"
              onClick={() => void loadAllData()}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-2xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 space-y-6 p-4 pb-24 sm:p-8 lg:pb-8">
          {loadError && (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-base font-semibold text-rose-800">
              {loadError}
            </div>
          )}

          {activeSection === "dashboard" && (
            <>
              <OverviewCards stats={stats} loading={loading} />

              <VoiceAssistant
                language={language}
                onLanguageChange={setLanguage}
                voiceRepliesEnabled={settings.voiceRepliesEnabled}
                customers={customers}
                onDataChanged={loadAllData}
                onOrderCreated={(order) => setBillOrder(order)}
              />

              {/* Quick Snapshot Row: Live Prices & Recent Orders */}
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
                  <div className="flex items-center justify-between">
                    <h3 className="text-lg font-extrabold text-slate-900">
                      Current Price List
                    </h3>
                    <button
                      type="button"
                      onClick={() => setActiveSection("prices")}
                      className="text-sm font-bold text-blue-800 hover:underline"
                    >
                      Manage All &rarr;
                    </button>
                  </div>
                  <div className="mt-4 divide-y divide-slate-100">
                    {products.slice(0, 5).map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between py-2.5 text-base"
                      >
                        <span className="font-semibold text-slate-800">
                          {p.name}
                        </span>
                        <span className="font-extrabold text-blue-900">
                          {formatRupees(p.price)}/{p.unit}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
                  <div className="flex items-center justify-between">
                    <h3 className="text-lg font-extrabold text-slate-900">
                      Recent Orders
                    </h3>
                    <button
                      type="button"
                      onClick={() => setActiveSection("orders")}
                      className="text-sm font-bold text-blue-800 hover:underline"
                    >
                      View All &rarr;
                    </button>
                  </div>
                  <div className="mt-4 divide-y divide-slate-100">
                    {orders.slice(0, 5).map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() => setBillOrder(o)}
                        className="flex w-full items-center justify-between py-2.5 text-left hover:bg-slate-50"
                      >
                        <div>
                          <p className="text-base font-bold text-slate-900">
                            {o.customer_name}
                          </p>
                          <p className="text-xs font-semibold uppercase text-slate-500">
                            #{o.id} &bull; {o.status.replace("_", " ")}
                            {o.payment_status === "demo_paid" ? " • Demo Paid" : ""}
                          </p>
                        </div>
                        <span className="text-lg font-extrabold text-emerald-700">
                          {formatRupees(o.total_amount)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </>
          )}

          {activeSection === "prices" && (
            <PriceListView
              products={products}
              language={language}
              onRefresh={loadAllData}
            />
          )}

          {activeSection === "orders" && (
            <OrdersView
              orders={orders}
              products={products}
              customers={customers}
              onRefresh={loadAllData}
              onSelectOrderForBill={(order) => setBillOrder(order)}
            />
          )}

          {activeSection === "customers" && (
            <CustomersView
              customers={customers}
              broadcasts={broadcasts}
              onRefresh={loadAllData}
            />
          )}

          {activeSection === "reports" && (
            <SalesReportsView
              stats={stats}
              report={salesReport}
              language={language}
            />
          )}

          {activeSection === "settings" && (
            <SettingsView
              settings={settings}
              onUpdateSettings={handleUpdateSettings}
            />
          )}
        </main>
      </div>

      <BillModal
        order={billOrder}
        shopName={settings.shopName}
        ownerName={settings.ownerName}
        products={products}
        onClose={() => setBillOrder(null)}
        onConfirmOrder={(id) => void handleBillStatusChange(id, "confirmed")}
        onRejectOrder={(id) => void handleBillStatusChange(id, "rejected")}
        onOrderUpdated={async (updated) => {
          setBillOrder(updated);
          await loadAllData();
        }}
        onReturnToDashboard={() => setActiveSection("dashboard")}
        updatingId={updatingBillId}
      />
    </div>
  );
}
