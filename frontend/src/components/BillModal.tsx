"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Home,
  Printer,
  QrCode,
  Receipt,
  ShieldCheck,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { DemoUpiQrCode } from "@/components/DemoUpiQrCode";
import { formatRupees } from "@/lib/speech";
import type { DemoQrPayload, Order, Product } from "@/types";

interface BillModalProps {
  order: Order | null;
  shopName: string;
  ownerName: string;
  products: Product[];
  onClose: () => void;
  onConfirmOrder?: (orderId: number) => void;
  onRejectOrder?: (orderId: number) => void;
  onOrderUpdated?: (updated: Order) => Promise<void> | void;
  onReturnToDashboard?: () => void;
  updatingId?: number | null;
}

type ModalStep = "bill" | "qr" | "success";

const DEMO_DISCLAIMER = "DEMO PAYMENT — NO REAL MONEY TRANSFERRED";
const FALLBACK_DEMO_UPI = "awaazdukaan@demo";

export function BillModal({
  order,
  shopName,
  ownerName,
  products,
  onClose,
  onConfirmOrder,
  onRejectOrder,
  onOrderUpdated,
  onReturnToDashboard,
  updatingId,
}: BillModalProps) {
  const [step, setStep] = useState<ModalStep>("bill");
  const [demoQr, setDemoQr] = useState<DemoQrPayload | null>(null);
  const [loadingQr, setLoadingQr] = useState(false);
  const [simulatingPayment, setSimulatingPayment] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);

  useEffect(() => {
    setStep("bill");
    setDemoQr(null);
    setLoadingQr(false);
    setSimulatingPayment(false);
    setPaymentError(null);
  }, [order?.id]);

  if (!order) return null;

  const isBusy = updatingId === order.id;
  const resolvedShopName = (shopName || "Awaaz Dukaan").trim();
  const isDemoPaid = order.payment_status === "demo_paid";
  const fallbackQrPayload = `AWAAZ-DUKAAN-DEMO-PAYMENT|ORDER:${order.id}|AMOUNT:INR_${order.total_amount.toFixed(2)}|UPI:${FALLBACK_DEMO_UPI}|MERCHANT:${resolvedShopName}|DEMO_ONLY_NO_REAL_MONEY`;

  const findCurrentProduct = (productId: number | null, productName: string) =>
    products.find(
      (p) =>
        (productId !== null && p.id === productId) ||
        p.name.toLowerCase() === productName.toLowerCase()
    );

  const handleProceedToQrPayment = async () => {
    setPaymentError(null);
    setStep("qr");
    setLoadingQr(true);
    try {
      const payload = await api.getDemoQrPayload(order.id);
      setDemoQr(payload);
    } catch (err) {
      setPaymentError(
        err instanceof Error
          ? err.message
          : "Using local demo QR preview (backend QR details unavailable)."
      );
    } finally {
      setLoadingQr(false);
    }
  };

  const handleSimulatePaymentSuccess = async () => {
    setPaymentError(null);
    setSimulatingPayment(true);
    try {
      const updated = await api.simulateDemoPayment(order.id);
      if (onOrderUpdated) {
        await onOrderUpdated(updated);
      }
      setStep("success");
    } catch (err) {
      setPaymentError(
        err instanceof Error ? err.message : "Could not record simulated payment."
      );
    } finally {
      setSimulatingPayment(false);
    }
  };

  const handleReturnDashboard = () => {
    onClose();
    if (onReturnToDashboard) {
      onReturnToDashboard();
    }
  };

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
            {step !== "bill" && (
              <button
                type="button"
                onClick={() => {
                  setPaymentError(null);
                  setStep("bill");
                }}
                className="rounded-xl border border-slate-200 p-2 text-slate-600 hover:bg-slate-100"
                aria-label="Back to bill"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
            )}
            <div
              className={`flex h-12 w-12 items-center justify-center rounded-2xl ${
                step === "success"
                  ? "bg-emerald-50 text-emerald-700"
                  : "bg-blue-50 text-blue-800"
              }`}
            >
              {step === "qr" ? (
                <QrCode className="h-6 w-6" />
              ) : step === "success" ? (
                <ShieldCheck className="h-6 w-6" />
              ) : (
                <Receipt className="h-6 w-6" />
              )}
            </div>
            <div>
              <h3
                id="bill-modal-title"
                className="text-xl font-bold text-slate-900"
              >
                {step === "qr"
                  ? `${demoQr?.shop_name || resolvedShopName} — UPI QR Payment`
                  : step === "success"
                    ? `${resolvedShopName} — Demo Receipt`
                    : `${resolvedShopName} — Customer Bill`}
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

        {step === "bill" && (
          <>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-slate-50 p-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Customer
                </p>
                <p className="text-lg font-bold text-slate-900">
                  {order.customer_name}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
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
                {isDemoPaid && (
                  <span className="rounded-full bg-indigo-100 px-3.5 py-1 text-xs font-bold text-indigo-800">
                    Demo Paid &bull; {order.payment_method || "UPI (Demo)"}
                  </span>
                )}
              </div>
            </div>

            {order.raw_transcript && (
              <div className="mt-3 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-sm text-slate-600">
                <span className="font-semibold text-slate-800">
                  Voice note:{" "}
                </span>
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
                              Locked at order time (Current:{" "}
                              {formatRupees(currentProd.price)}/
                              {currentProd.unit})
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

              {order.status === "confirmed" && !isDemoPaid && (
                <button
                  type="button"
                  onClick={() => void handleProceedToQrPayment()}
                  className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-blue-800 px-5 py-2.5 text-base font-bold text-white shadow-sm hover:bg-blue-900"
                >
                  <QrCode className="h-5 w-5" />
                  Proceed to QR Payment
                </button>
              )}

              {order.status === "confirmed" && isDemoPaid && (
                <button
                  type="button"
                  onClick={() => setStep("success")}
                  className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-emerald-600 px-5 py-2.5 text-base font-bold text-white shadow-sm hover:bg-emerald-700"
                >
                  <ShieldCheck className="h-5 w-5" />
                  View Demo Receipt
                </button>
              )}
            </div>
          </>
        )}

        {step === "qr" && (
          <div className="mt-5 space-y-5" data-testid="upi-qr-screen">
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-center text-xs font-extrabold tracking-wide text-amber-900 sm:text-sm">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
              <span>{demoQr?.disclaimer || DEMO_DISCLAIMER}</span>
            </div>

            <div className="rounded-3xl border border-slate-200 bg-gradient-to-b from-slate-50 to-white p-5 text-center sm:p-6">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-100 px-3.5 py-1 text-xs font-extrabold uppercase tracking-wider text-blue-900">
                {demoQr?.payment_label || "UPI Payment (Demo)"}
              </span>

              <h4 className="mt-3 text-xl font-extrabold text-slate-900">
                {demoQr?.shop_name || resolvedShopName}
              </h4>
              <p className="text-sm font-medium text-slate-500">
                Order #{order.id} &bull; {order.customer_name}
              </p>

              <div className="mt-3 rounded-2xl border border-blue-100 bg-blue-50/70 px-4 py-3">
                <p className="text-xs font-bold uppercase tracking-wider text-blue-800">
                  Total Payable Amount
                </p>
                <p
                  className="mt-0.5 text-3xl font-extrabold text-blue-950"
                  data-testid="qr-payable-amount"
                >
                  {formatRupees(demoQr?.amount ?? order.total_amount)}
                </p>
              </div>

              <div className="mt-5 flex justify-center">
                {loadingQr && !demoQr ? (
                  <div className="flex h-64 w-64 items-center justify-center rounded-3xl border-2 border-dashed border-slate-300 bg-white text-sm font-semibold text-slate-500">
                    Generating Demo QR...
                  </div>
                ) : (
                  <DemoUpiQrCode
                    payload={demoQr?.qr_payload || fallbackQrPayload}
                  />
                )}
              </div>

              <p className="mt-4 text-base font-bold text-slate-800">
                {demoQr?.instruction || "Scan this QR code using any UPI app"}
              </p>
              <div className="mt-2 inline-flex flex-wrap items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm">
                <span className="font-semibold text-slate-500">UPI ID:</span>
                <code className="font-mono font-bold text-slate-900">
                  {demoQr?.upi_id || FALLBACK_DEMO_UPI}
                </code>
              </div>
              <p className="mt-2 text-xs text-slate-500">
                Contains a non-payable demo code only — scanning does not
                transfer money.
              </p>
            </div>

            {paymentError && (
              <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-800">
                {paymentError}
              </div>
            )}

            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
              <button
                type="button"
                disabled={simulatingPayment}
                onClick={() => {
                  setPaymentError(null);
                  setStep("bill");
                }}
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl border border-slate-300 bg-white px-5 py-2.5 text-base font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <ArrowLeft className="h-4 w-4" />
                Back to Bill
              </button>

              <button
                type="button"
                disabled={simulatingPayment}
                onClick={() => void handleSimulatePaymentSuccess()}
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-6 py-2.5 text-base font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-60"
              >
                <CheckCircle2 className="h-5 w-5" />
                {simulatingPayment
                  ? "Recording Demo Payment..."
                  : "Simulate Payment Success"}
              </button>
            </div>
          </div>
        )}

        {step === "success" && (
          <div className="mt-5 space-y-5" data-testid="upi-success-screen">
            <div className="flex flex-col items-center rounded-3xl border border-emerald-200 bg-emerald-50/70 px-6 py-6 text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-600 text-white shadow-md">
                <CheckCircle2 className="h-10 w-10" />
              </div>
              <h4 className="mt-4 text-2xl font-extrabold text-emerald-950">
                Payment Successful
              </h4>
              <p className="mt-1 text-sm font-semibold text-emerald-800">
                Simulated demo UPI confirmation recorded for {resolvedShopName}
              </p>
            </div>

            <div className="flex items-center justify-center gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-center text-xs font-extrabold tracking-wide text-amber-900 sm:text-sm">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
              <span>{DEMO_DISCLAIMER}</span>
            </div>

            <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white text-sm sm:text-base">
              <div className="flex items-center justify-between px-4 py-3">
                <span className="font-semibold text-slate-500">
                  Amount Paid
                </span>
                <span className="text-xl font-extrabold text-emerald-700">
                  {formatRupees(order.paid_amount ?? order.total_amount)}
                </span>
              </div>
              <div className="flex items-center justify-between px-4 py-3">
                <span className="font-semibold text-slate-500">Order ID</span>
                <span className="font-bold text-slate-900">#{order.id}</span>
              </div>
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="font-semibold text-slate-500">
                  Transaction Reference
                </span>
                <code className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-bold text-slate-900 sm:text-sm">
                  {order.payment_reference || `DEMO-TXN-${order.id}`}
                </code>
              </div>
              <div className="flex items-center justify-between px-4 py-3">
                <span className="font-semibold text-slate-500">
                  Payment Method
                </span>
                <span className="font-bold text-slate-900">
                  {order.payment_method || "UPI (Demo)"}
                </span>
              </div>
              <div className="flex items-center justify-between px-4 py-3">
                <span className="font-semibold text-slate-500">Customer</span>
                <span className="font-bold text-slate-900">
                  {order.customer_name}
                </span>
              </div>
            </div>

            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
              <button
                type="button"
                onClick={() => setStep("bill")}
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl border border-slate-300 bg-white px-5 py-2.5 text-base font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Receipt className="h-4 w-4" />
                View Bill
              </button>

              <button
                type="button"
                onClick={handleReturnDashboard}
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-blue-800 px-6 py-2.5 text-base font-bold text-white shadow-sm hover:bg-blue-900"
              >
                <Home className="h-5 w-5" />
                Return to Dashboard
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
