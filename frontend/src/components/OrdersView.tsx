"use client";

import { useState } from "react";
import {
  CheckCircle2,
  Plus,
  Receipt,
  XCircle,
} from "lucide-react";
import { api } from "@/lib/api";
import { formatRupees } from "@/lib/speech";
import type { Customer, Order, OrderStatus, Product } from "@/types";

interface OrdersViewProps {
  orders: Order[];
  products: Product[];
  customers: Customer[];
  onRefresh: () => Promise<void>;
  onSelectOrderForBill: (order: Order) => void;
}

const FILTERS: Array<{ id: string; label: string }> = [
  { id: "all", label: "All Orders" },
  { id: "pending", label: "Pending" },
  { id: "confirmed", label: "Confirmed" },
  { id: "needs_review", label: "Needs Review" },
  { id: "rejected", label: "Rejected" },
];

export function OrdersView({
  orders,
  products,
  customers,
  onRefresh,
  onSelectOrderForBill,
}: OrdersViewProps) {
  const [filter, setFilter] = useState("all");
  const [updatingId, setUpdatingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Quick manual order creator
  const [showNewForm, setShowNewForm] = useState(false);
  const [customerName, setCustomerName] = useState(
    customers[0]?.name || "Walk-in Customer"
  );
  const [selectedProductId, setSelectedProductId] = useState<number>(
    products[0]?.id || 0
  );
  const [qty, setQty] = useState("1");
  const [creating, setCreating] = useState(false);

  const visibleOrders =
    filter === "all" ? orders : orders.filter((o) => o.status === filter);

  const handleStatusChange = async (orderId: number, status: OrderStatus) => {
    setUpdatingId(orderId);
    setError(null);
    try {
      await api.updateOrderStatus(orderId, status);
      await onRefresh();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to update order status."
      );
    } finally {
      setUpdatingId(null);
    }
  };

  const handleQuickCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const effectiveProductId = selectedProductId || products[0]?.id || 0;
    const product = products.find((p) => p.id === Number(effectiveProductId));
    const numericQty = Number(qty);
    if (!product || !numericQty || numericQty <= 0) {
      setError("Select a valid product and quantity.");
      return;
    }

    setCreating(true);
    setError(null);
    try {
      const created = await api.createOrder({
        customer_name: customerName || "Walk-in Customer",
        items: [
          {
            product_id: product.id,
            product_name: product.name,
            quantity: numericQty,
            unit: product.unit,
            unit_price: product.price,
          },
        ],
      });
      setShowNewForm(false);
      await onRefresh();
      onSelectOrderForBill(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create order.");
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-extrabold text-slate-900">
            Customer Orders &amp; Bills
          </h2>
          <p className="mt-1 text-base text-slate-600">
            Review items, verify automatically calculated totals, and confirm or reject orders.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowNewForm((prev) => !prev)}
          className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-blue-800 px-5 py-3 text-base font-bold text-white hover:bg-blue-900"
        >
          <Plus className="h-5 w-5" />
          New Manual Order
        </button>
      </div>

      {showNewForm && (
        <form
          onSubmit={(e) => void handleQuickCreate(e)}
          className="rounded-3xl border border-blue-200 bg-white p-6 shadow-sm"
        >
          <h3 className="text-lg font-bold text-slate-900">
            Create Order (Automatic Bill Calculation)
          </h3>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-4">
            <select
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              className="min-h-12 rounded-2xl border border-slate-300 bg-white px-4 py-2.5 text-base"
            >
              <option value="Walk-in Customer">Walk-in Customer</option>
              {customers.map((c) => (
                <option key={c.id} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>

            <select
              value={selectedProductId || products[0]?.id || ""}
              onChange={(e) => setSelectedProductId(Number(e.target.value))}
              className="min-h-12 rounded-2xl border border-slate-300 bg-white px-4 py-2.5 text-base"
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({formatRupees(p.price)}/{p.unit})
                </option>
              ))}
            </select>

            <input
              type="number"
              min="0.5"
              step="0.5"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              placeholder="Quantity"
              className="min-h-12 rounded-2xl border border-slate-300 px-4 py-2.5 text-base"
              required
            />

            <button
              type="submit"
              disabled={creating}
              className="min-h-12 rounded-2xl bg-emerald-600 px-5 py-2.5 text-base font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {creating ? "Creating..." : "Create & View Bill"}
            </button>
          </div>
        </form>
      )}

      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-base font-semibold text-rose-800">
          {error}
        </div>
      )}

      {/* Filter Pills */}
      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => {
          const active = filter === f.id;
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`min-h-11 rounded-2xl px-4 py-2 text-sm font-bold transition ${
                active
                  ? "bg-blue-800 text-white"
                  : "border border-slate-200 bg-white text-slate-700 hover:bg-blue-50"
              }`}
            >
              {f.label}
            </button>
          );
        })}
      </div>

      {/* Orders List */}
      <div className="grid grid-cols-1 gap-4">
        {visibleOrders.length === 0 ? (
          <div className="rounded-3xl border border-slate-200 bg-white p-10 text-center text-base font-medium text-slate-500">
            No orders match this filter yet.
          </div>
        ) : (
          visibleOrders.map((order) => {
            const busy = updatingId === order.id;
            return (
              <div
                key={order.id}
                className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm"
              >
                <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="text-sm font-bold text-slate-500">
                        Order #{order.id}
                      </span>
                      <h3 className="text-xl font-extrabold text-slate-900">
                        {order.customer_name}
                      </h3>
                      <span
                        className={`rounded-full px-3 py-0.5 text-xs font-bold uppercase tracking-wider ${
                          order.status === "confirmed"
                            ? "bg-emerald-100 text-emerald-800"
                            : order.status === "rejected"
                              ? "bg-rose-100 text-rose-800"
                              : order.status === "needs_review"
                                ? "bg-amber-100 text-amber-800"
                                : "bg-blue-100 text-blue-800"
                        }`}
                      >
                        {order.status.replace("_", " ")}
                      </span>
                      {order.payment_status === "demo_paid" && (
                        <span className="rounded-full bg-indigo-100 px-3 py-0.5 text-xs font-bold text-indigo-800">
                          Demo Paid &bull; {order.payment_method || "UPI (Demo)"}
                        </span>
                      )}
                    </div>

                    <div className="mt-2 flex flex-wrap gap-2">
                      {order.items.map((item) => {
                        const currentProd = products.find(
                          (p) =>
                            (item.product_id !== null && p.id === item.product_id) ||
                            p.name.toLowerCase() === item.product_name.toLowerCase()
                        );
                        const hasHistoricalDiff =
                          currentProd && currentProd.price !== item.unit_price;
                        return (
                          <span
                            key={item.id}
                            className="rounded-xl bg-slate-100 px-3 py-1.5 text-sm font-semibold text-slate-800"
                          >
                            {item.product_name}: {item.quantity} {item.unit} &times;{" "}
                            {formatRupees(item.unit_price)} ={" "}
                            <strong>{formatRupees(item.subtotal)}</strong>
                            {hasHistoricalDiff && (
                              <span className="ml-1.5 rounded bg-blue-100 px-1.5 py-0.5 text-[11px] font-bold text-blue-800">
                                Historical rate (Now {formatRupees(currentProd.price)})
                              </span>
                            )}
                          </span>
                        );
                      })}
                    </div>

                    {order.raw_transcript && (
                      <p className="mt-2 text-sm text-slate-500">
                        Voice: &ldquo;{order.raw_transcript}&rdquo;
                      </p>
                    )}
                  </div>

                  <div className="flex flex-col items-start gap-3 md:items-end">
                    <div className="text-left md:text-right">
                      <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        Total Bill
                      </p>
                      <p className="text-3xl font-extrabold text-blue-900">
                        {formatRupees(order.total_amount)}
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectOrderForBill(order)}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-2xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-800 hover:bg-slate-50"
                      >
                        <Receipt className="h-4 w-4 text-blue-700" />
                        View Bill
                      </button>

                      {order.status !== "confirmed" && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void handleStatusChange(order.id, "confirmed")
                          }
                          className="inline-flex min-h-11 items-center gap-1.5 rounded-2xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-4 w-4" />
                          Confirm
                        </button>
                      )}

                      {order.status !== "rejected" && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void handleStatusChange(order.id, "rejected")
                          }
                          className="inline-flex min-h-11 items-center gap-1.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2 text-sm font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                        >
                          <XCircle className="h-4 w-4" />
                          Reject
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
