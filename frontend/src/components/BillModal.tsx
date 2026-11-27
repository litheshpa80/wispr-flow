"use client";

import { CheckCircle2, Printer, Receipt, X } from "lucide-react";
import { formatRupees } from "@/lib/speech";
import type { Order, Product } from "@/types";

interface BillModalProps {
  order: Order | null;
  shopName: string;
  ownerName: string;
  products: Product[];
  onClose: () => void;
  onConfirmOrder?: (orderId: number) => void;
  onRejectOrder?: (orderId: number) => void;
  updatingId?: number | null;
}

export function BillModal({
  order,
  shopName,
  ownerName,
  products,
  onClose,
  onConfirmOrder,
  onRejectOrder,
  updatingId,
}: BillModalProps) {
  if (!order) return null;

  const isBusy = updatingId === order.id;

  const findCurrentProduct = (productId: number | null, productName: string) =>
    products.find(
      (p) =>
        (productId !== null && p.id === productId) ||
        p.name.toLowerCase() === productName.toLowerCase()
    );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bill-modal-title"
    >
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-200 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-50 text-blue-800">
              <Receipt className="h-6 w-6" />
            </div>
            <div>
              <h3
                id="bill-modal-title"
                className="text-xl font-bold text-slate-900"
              >
                {shopName} — Customer Bill
              </h3>
              <p className="text-sm font-medium text-slate-500">
                Owner: {ownerName} &bull; Order #{order.id} &bull;{" "}
                {new Date(order.created_at).toLocaleString("en-IN", {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-2 text-slate-500 hover:bg-slate-100"
            aria-label="Close bill"
          >
            <X className="h-6 w-6" />
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-slate-50 p-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Customer
            </p>
            <p className="text-lg font-bold text-slate-900">
              {order.customer_name}
            </p>
          </div>
          <span
            className={`rounded-full px-3.5 py-1 text-sm font-bold capitalize ${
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
        </div>

        {order.raw_transcript && (
          <div className="mt-3 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-sm text-slate-600">
            <span className="font-semibold text-slate-800">Voice note: </span>
            &ldquo;{order.raw_transcript}&rdquo;
          </div>
        )}

        <div className="mt-5 overflow-hidden rounded-2xl border border-slate-200">
          <table className="w-full text-left text-sm sm:text-base">
            <thead className="bg-slate-50 text-xs font-bold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Item</th>
                <th className="px-3 py-3 text-right">Qty</th>
                <th className="px-3 py-3 text-right">Rate</th>
                <th className="px-4 py-3 text-right">Subtotal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {order.items.map((item) => {
                const currentProd = findCurrentProduct(
                  item.product_id,
                  item.product_name
                );
                const priceChanged =
                  currentProd && currentProd.price !== item.unit_price;
                return (
                  <tr key={item.id}>
                    <td className="px-4 py-3 font-semibold text-slate-900">
                      <div>{item.product_name}</div>
                      {item.needs_clarification && (
                        <span className="mt-1 inline-block rounded-md bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">
                          Review
                        </span>
                      )}
                      {priceChanged && (
                        <span className="mt-1 inline-block rounded-md bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-800">
                          Locked at order time (Current: {formatRupees(currentProd.price)}/{currentProd.unit})
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-right text-slate-700">
                      {item.quantity} {item.unit}
                    </td>
                    <td className="px-3 py-3 text-right text-slate-700">
                      {formatRupees(item.unit_price)}
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-slate-900">
                      {formatRupees(item.subtotal)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-200 bg-blue-50/70">
                <td
                  colSpan={3}
                  className="px-4 py-4 text-base font-bold text-blue-950"
                >
                  Grand Total
                </td>
                <td className="px-4 py-4 text-right text-2xl font-extrabold text-blue-900">
                  {formatRupees(order.total_amount)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-end gap-3">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex min-h-12 items-center gap-2 rounded-2xl border border-slate-300 bg-white px-4 py-2.5 text-base font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Printer className="h-5 w-5" />
            Print
          </button>

          {order.status !== "confirmed" && onConfirmOrder && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => onConfirmOrder(order.id)}
              className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-emerald-600 px-5 py-2.5 text-base font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-60"
            >
              <CheckCircle2 className="h-5 w-5" />
              {isBusy ? "Confirming..." : "Confirm Order"}
            </button>
          )}

          {order.status === "pending" && onRejectOrder && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => onRejectOrder(order.id)}
              className="inline-flex min-h-12 items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-base font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-60"
            >
              Reject
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
