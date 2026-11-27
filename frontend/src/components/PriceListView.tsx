"use client";

import { useState } from "react";
import {
  Check,
  Edit3,
  Plus,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { formatRupees } from "@/lib/speech";
import type { BroadcastLog, LanguageCode, Product } from "@/types";

interface PriceListViewProps {
  products: Product[];
  language: LanguageCode;
  onRefresh: () => Promise<void>;
}

const UNITS = ["kg", "piece", "litre"];

export function PriceListView({
  products,
  language,
  onRefresh,
}: PriceListViewProps) {
  const [name, setName] = useState("");
  const [localNames, setLocalNames] = useState("");
  const [price, setPrice] = useState("");
  const [unit, setUnit] = useState("kg");
  const [category, setCategory] = useState("Vegetables");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editPrice, setEditPrice] = useState("");
  const [editUnit, setEditUnit] = useState("kg");
  const [editName, setEditName] = useState("");

  const [broadcasting, setBroadcasting] = useState(false);
  const [broadcastResult, setBroadcastResult] = useState<BroadcastLog | null>(
    null
  );

  const handleAddProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericPrice = Number(price);
    if (!name.trim() || !numericPrice || numericPrice <= 0) {
      setError("Enter a valid product name and positive price.");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await api.createProduct({
        name: name.trim(),
        local_names: localNames.trim() || name.trim().toLowerCase(),
        price: numericPrice,
        unit,
        category,
        is_active: true,
      });
      setName("");
      setLocalNames("");
      setPrice("");
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add product.");
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (product: Product) => {
    setEditingId(product.id);
    setEditName(product.name);
    setEditPrice(String(product.price));
    setEditUnit(product.unit);
  };

  const saveEdit = async (id: number) => {
    const numericPrice = Number(editPrice);
    if (!editName.trim() || !numericPrice || numericPrice <= 0) {
      setError("Please enter a valid name and price.");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await api.updateProduct(id, {
        name: editName.trim(),
        price: numericPrice,
        unit: editUnit,
      });
      setEditingId(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update product.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (product: Product) => {
    setSaving(true);
    setError(null);
    try {
      await api.deleteProduct(product.id);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete product.");
    } finally {
      setSaving(false);
    }
  };

  const handleSimulateBroadcast = async () => {
    const active = products.filter((p) => p.is_active);
    if (!active.length) return;
    setBroadcasting(true);
    setError(null);
    try {
      const res = await api.confirmPrices({
        items: active.map((p) => ({
          product_id: p.id,
          product_name: p.name,
          price: p.price,
          unit: p.unit,
        })),
        language,
        broadcast_to_customers: true,
        confirmed_by_shopkeeper: true,
      });
      setBroadcastResult(res.broadcast_log);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Broadcast simulation failed.");
    } finally {
      setBroadcasting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-extrabold text-slate-900">
            Storefront Price List
          </h2>
          <p className="mt-1 text-base text-slate-600">
            Manage rates in ₹ per kg, piece, or litre. Voice orders use these live prices.
          </p>
        </div>

        <button
          type="button"
          disabled={broadcasting || products.length === 0}
          onClick={() => void handleSimulateBroadcast()}
          className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-blue-800 px-5 py-3 text-base font-bold text-white shadow-sm hover:bg-blue-900 disabled:opacity-50"
        >
          <Send className="h-5 w-5" />
          {broadcasting ? "Sharing..." : "Simulate Share Price List"}
        </button>
      </div>

      {broadcastResult && (
        <div className="rounded-3xl border border-emerald-200 bg-emerald-50 p-5">
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-800">
            Mock Customer Communication Log (Simulated — Not Real WhatsApp)
          </p>
          <p className="mt-1 text-base font-bold text-emerald-950">
            Shared with {broadcastResult.recipient_count} saved customers:
          </p>
          <p className="mt-1 text-sm text-emerald-900">{broadcastResult.message}</p>
        </div>
      )}

      {/* Add Product Form */}
      <form
        onSubmit={(e) => void handleAddProduct(e)}
        className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm"
      >
        <h3 className="text-lg font-bold text-slate-900">Add New Product</h3>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Product name (e.g. Spinach)"
            className="min-h-12 rounded-2xl border border-slate-300 px-4 py-2.5 text-base"
            required
          />
          <input
            type="text"
            value={localNames}
            onChange={(e) => setLocalNames(e.target.value)}
            placeholder="Voice aliases (palak, keerai)"
            className="min-h-12 rounded-2xl border border-slate-300 px-4 py-2.5 text-base"
          />
          <input
            type="number"
            min="1"
            step="0.5"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            placeholder="Price (₹)"
            className="min-h-12 rounded-2xl border border-slate-300 px-4 py-2.5 text-base"
            required
          />
          <select
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
            className="min-h-12 rounded-2xl border border-slate-300 bg-white px-4 py-2.5 text-base font-medium"
          >
            {UNITS.map((u) => (
              <option key={u} value={u}>
                per {u}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-5 py-2.5 text-base font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <Plus className="h-5 w-5" />
            Add Item
          </button>
        </div>
        <div className="mt-3">
          <label className="mr-3 text-sm font-semibold text-slate-600">
            Category:
          </label>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium"
          >
            <option value="Vegetables">Vegetables</option>
            <option value="Dairy">Dairy</option>
            <option value="Staples">Staples</option>
            <option value="Tailoring">Tailoring</option>
            <option value="Other">Other</option>
          </select>
        </div>
        {error && (
          <p className="mt-3 text-sm font-semibold text-rose-700">{error}</p>
        )}
      </form>

      {/* Mobile & Tablet Product Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:hidden">
        {products.map((product) => {
          const isEditing = editingId === product.id;
          const formattedAliases = product.local_names
            .split(",")
            .map((a) => a.trim())
            .filter(Boolean)
            .join(", ");
          return (
            <div
              key={product.id}
              className="min-w-0 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  {isEditing ? (
                    <input
                      type="text"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-base font-bold"
                    />
                  ) : (
                    <>
                      <h3 className="text-lg font-extrabold text-slate-900">
                        {product.name}
                      </h3>
                      <p className="mt-0.5 break-words text-xs font-semibold text-slate-500">
                        {product.category} &bull; {formattedAliases}
                      </p>
                    </>
                  )}
                </div>

                {!isEditing && (
                  <p className="shrink-0 text-2xl font-extrabold text-blue-900">
                    {formatRupees(product.price)}
                    <span className="text-sm font-semibold text-slate-500">
                      /{product.unit}
                    </span>
                  </p>
                )}
              </div>

              {isEditing && (
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min="1"
                    step="0.5"
                    value={editPrice}
                    onChange={(e) => setEditPrice(e.target.value)}
                    className="min-h-11 rounded-xl border border-slate-300 px-3 py-2 text-base font-bold"
                  />
                  <select
                    value={editUnit}
                    onChange={(e) => setEditUnit(e.target.value)}
                    className="min-h-11 rounded-xl border border-slate-300 bg-white px-3 py-2 text-base"
                  >
                    {UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="mt-4 flex flex-wrap gap-2">
                {isEditing ? (
                  <>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void saveEdit(product.id)}
                      className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white"
                    >
                      <Check className="h-4 w-4" />
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700"
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => startEdit(product)}
                      className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-blue-50"
                    >
                      <Edit3 className="h-4 w-4" />
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleDelete(product)}
                      className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-sm font-bold text-rose-700"
                    >
                      <Trash2 className="h-4 w-4" />
                      Delete
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Desktop Product Table */}
      <div className="hidden overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm lg:block">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-base">
            <thead className="bg-slate-50 text-xs font-bold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-6 py-4">Product</th>
                <th className="px-4 py-4">Voice Aliases</th>
                <th className="px-4 py-4">Price</th>
                <th className="px-4 py-4">Unit</th>
                <th className="px-6 py-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {products.map((product) => {
                const isEditing = editingId === product.id;
                return (
                  <tr key={product.id} className="hover:bg-slate-50/70">
                    <td className="px-6 py-4 font-bold text-slate-900">
                      {isEditing ? (
                        <input
                          type="text"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className="w-full rounded-xl border border-slate-300 px-3 py-2 text-base"
                        />
                      ) : (
                        <div>
                          <p>{product.name}</p>
                          <span className="text-xs font-semibold text-slate-500">
                            {product.category}
                          </span>
                        </div>
                      )}
                    </td>
                    <td className="max-w-xs break-words px-4 py-4 text-sm text-slate-600">
                      {product.local_names
                        .split(",")
                        .map((a) => a.trim())
                        .filter(Boolean)
                        .join(", ")}
                    </td>
                    <td className="px-4 py-4 font-extrabold text-blue-900">
                      {isEditing ? (
                        <input
                          type="number"
                          min="1"
                          step="0.5"
                          value={editPrice}
                          onChange={(e) => setEditPrice(e.target.value)}
                          className="w-24 rounded-xl border border-slate-300 px-3 py-2 text-base"
                        />
                      ) : (
                        formatRupees(product.price)
                      )}
                    </td>
                    <td className="px-4 py-4 font-semibold text-slate-700">
                      {isEditing ? (
                        <select
                          value={editUnit}
                          onChange={(e) => setEditUnit(e.target.value)}
                          className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-base"
                        >
                          {UNITS.map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                        </select>
                      ) : (
                        product.unit
                      )}
                    </td>
                    <td className="px-6 py-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        {isEditing ? (
                          <>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => void saveEdit(product.id)}
                              className="inline-flex min-h-10 items-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-2 text-sm font-bold text-white hover:bg-emerald-700"
                            >
                              <Check className="h-4 w-4" />
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => startEdit(product)}
                              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-bold text-slate-700 hover:bg-blue-50 hover:text-blue-800"
                            >
                              <Edit3 className="h-4 w-4" />
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => void handleDelete(product)}
                              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-sm font-bold text-rose-700 hover:bg-rose-100"
                            >
                              <Trash2 className="h-4 w-4" />
                              Delete
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
