"use client";

import { useState } from "react";
import { MessageSquare, Phone, UserPlus } from "lucide-react";
import { api } from "@/lib/api";
import { formatRupees } from "@/lib/speech";
import type { BroadcastLog, Customer } from "@/types";

interface CustomersViewProps {
  customers: Customer[];
  broadcasts: BroadcastLog[];
  onRefresh: () => Promise<void>;
}

export function CustomersView({
  customers,
  broadcasts,
  onRefresh,
}: CustomersViewProps) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [preferredLanguage, setPreferredLanguage] = useState("hi");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleAddCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !phone.trim()) {
      setError("Name and phone number are required.");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await api.createCustomer({
        name: name.trim(),
        phone: phone.trim(),
        preferred_language: preferredLanguage,
        notes: notes.trim(),
      });
      setName("");
      setPhone("");
      setNotes("");
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save customer.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-2xl font-extrabold text-slate-900">
          Saved Customers &amp; Simulated Price Broadcasts
        </h2>
        <p className="mt-1 text-base text-slate-600">
          Regular neighbourhood buyers who receive simulated daily rate updates (mock local channel, no external WhatsApp integration).
        </p>
      </div>

      {/* Add Customer */}
      <form
        onSubmit={(e) => void handleAddCustomer(e)}
        className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm"
      >
        <h3 className="text-lg font-bold text-slate-900">Add Customer</h3>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Customer name"
            className="min-h-12 rounded-2xl border border-slate-300 px-4 py-2.5 text-base"
            required
          />
          <input
            type="text"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+91 98..."
            className="min-h-12 rounded-2xl border border-slate-300 px-4 py-2.5 text-base"
            required
          />
          <select
            value={preferredLanguage}
            onChange={(e) => setPreferredLanguage(e.target.value)}
            className="min-h-12 rounded-2xl border border-slate-300 bg-white px-4 py-2.5 text-base"
          >
            <option value="hi">Hindi</option>
            <option value="kn">Kannada</option>
            <option value="ta">Tamil</option>
            <option value="en">English</option>
          </select>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Notes (area, delivery)"
            className="min-h-12 rounded-2xl border border-slate-300 px-4 py-2.5 text-base"
          />
          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-blue-800 px-5 py-2.5 text-base font-bold text-white hover:bg-blue-900 disabled:opacity-50"
          >
            <UserPlus className="h-5 w-5" />
            Save
          </button>
        </div>
        {error && (
          <p className="mt-3 text-sm font-semibold text-rose-700">{error}</p>
        )}
      </form>

      {/* Customer Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {customers.map((customer) => (
          <div
            key={customer.id}
            className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900">
                  {customer.name}
                </h3>
                <p className="mt-1 flex items-center gap-1.5 text-sm font-medium text-slate-600">
                  <Phone className="h-4 w-4 text-blue-700" />
                  {customer.phone}
                </p>
              </div>
              <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-bold uppercase text-blue-800">
                {customer.preferred_language}
              </span>
            </div>
            {customer.notes && (
              <p className="mt-2 text-sm text-slate-500">{customer.notes}</p>
            )}
            <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-sm font-semibold text-slate-700">
              <span>Orders: {customer.order_count}</span>
              <span>Total Spent: {formatRupees(customer.total_spent)}</span>
            </div>
          </div>
        ))}
      </div>

      {/* Simulated Broadcast Log */}
      <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-2.5">
          <MessageSquare className="h-6 w-6 text-emerald-700" />
          <div>
            <h3 className="text-xl font-bold text-slate-900">
              Simulated Customer Communication Log
            </h3>
            <p className="text-sm text-slate-500">
              Mock preview of price lists shared with saved customers (no external messaging API used).
            </p>
          </div>
        </div>

        <div className="mt-4 space-y-3">
          {broadcasts.length === 0 ? (
            <p className="text-base text-slate-500">
              No simulated broadcasts logged yet.
            </p>
          ) : (
            broadcasts.map((log) => (
              <div
                key={log.id}
                className="rounded-2xl border border-emerald-100 bg-emerald-50/50 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="rounded-full bg-emerald-100 px-3 py-0.5 text-xs font-bold uppercase text-emerald-800">
                    Simulated Broadcast &bull; {log.recipient_count} Customers
                  </span>
                  <span className="text-xs font-medium text-slate-500">
                    {new Date(log.created_at).toLocaleString("en-IN")}
                  </span>
                </div>
                <p className="mt-2 text-base font-semibold text-slate-900">
                  {log.message}
                </p>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
