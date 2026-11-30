"use client";

import { useState } from "react";
import { Plus, Trash2, X } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetsApi } from "@/features/assets/services/assets.api";
import { DEPRECIATION_METHODS } from "@/features/assets/types";

const field = "h-8 w-full rounded-md border border-line bg-surface px-2.5 text-xs text-ink focus:outline-none focus:ring-1 focus:ring-blue-500";
const labelCls = "mb-1 block text-[11px] font-semibold text-ink-muted";

export default function AssetCategoriesPage() {
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    code: "",
    name: "",
    depreciationMethod: "STRAIGHT_LINE",
    usefulLifeYears: "5",
    depreciationRate: "20",
    salvagePercent: "5",
    description: "",
  });

  // Trigger masters once to ensure default categories are seeded if empty
  useResource("asset-masters-seed", () => assetsApi.masters());
  const categories = useResource("asset-categories-list", () => assetsApi.listCategories());

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await assetsApi.createCategory({
        ...form,
        usefulLifeYears: Number(form.usefulLifeYears || 5),
        depreciationRate: Number(form.depreciationRate || 0),
        salvagePercent: Number(form.salvagePercent || 0),
      });
      toast.success("Asset category created!");
      setModalOpen(false);
      setForm({ code: "", name: "", depreciationMethod: "STRAIGHT_LINE", usefulLifeYears: "5", depreciationRate: "20", salvagePercent: "5", description: "" });
      categories.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create category");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await assetsApi.deleteCategory(id);
      toast.success("Category deleted");
      categories.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Cannot delete category");
    }
  };

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-3 text-ink">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-[15px] font-bold text-ink">Asset Categories &amp; Depreciation Defaults</h1>
          <p className="text-[11px] text-ink-muted">Configure category codes (used in Asset IDs) and default depreciation policies</p>
        </div>
        <button type="button" onClick={() => setModalOpen(true)} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700">
          <Plus className="size-3.5" /> Add Category
        </button>
      </div>

      <div className="overflow-hidden rounded-lg border border-line/80 bg-surface shadow-2xs">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-left">
              <th className="px-3 py-2">Code</th>
              <th className="px-3 py-2">Category Name</th>
              <th className="px-3 py-2">Depreciation Method</th>
              <th className="px-3 py-2 text-right">Useful Life</th>
              <th className="px-3 py-2 text-right">Rate (%)</th>
              <th className="px-3 py-2 text-right">Salvage (%)</th>
              <th className="px-3 py-2 text-right">Assets</th>
              <th className="px-3 py-2 text-center">Action</th>
            </tr>
          </thead>
          <tbody>
            {categories.loading ? (
              <tr><td colSpan={8} className="py-10 text-center"><Spinner label="Loading categories..." /></td></tr>
            ) : (
              (categories.data ?? []).map((c) => (
                <tr key={c.id} className="border-b border-line/60">
                  <td className="px-3 py-2 font-mono font-bold text-blue-700 dark:text-blue-400">{c.code}</td>
                  <td className="px-3 py-2 font-semibold">{c.name}</td>
                  <td className="px-3 py-2">{c.depreciationMethod.replace(/_/g, " ")}</td>
                  <td className="px-3 py-2 text-right">{c.usefulLifeYears} yrs</td>
                  <td className="px-3 py-2 text-right">{c.depreciationRate}%</td>
                  <td className="px-3 py-2 text-right">{c.salvagePercent}%</td>
                  <td className="px-3 py-2 text-right font-semibold">{c.assetCount ?? 0}</td>
                  <td className="px-3 py-2 text-center">
                    <button
                      type="button"
                      onClick={() => handleDelete(c.id)}
                      disabled={(c.assetCount ?? 0) > 0}
                      className="rounded p-1 text-rose-600 hover:bg-rose-50 disabled:opacity-30"
                      title="Delete Category"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-line bg-surface p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between border-b border-line pb-2">
              <h2 className="text-sm font-bold">New Asset Category</h2>
              <button type="button" onClick={() => setModalOpen(false)}><X className="size-4" /></button>
            </div>
            <form onSubmit={handleCreate} className="space-y-3">
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className={labelCls}>Code *</label>
                  <input required maxLength={10} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} placeholder="IT" className={field} />
                </div>
                <div className="col-span-2">
                  <label className={labelCls}>Category Name *</label>
                  <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="IT Equipment" className={field} />
                </div>
              </div>
              <div>
                <label className={labelCls}>Depreciation Method</label>
                <select value={form.depreciationMethod} onChange={(e) => setForm({ ...form, depreciationMethod: e.target.value })} className={field}>
                  {DEPRECIATION_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className={labelCls}>Useful Life (Yrs)</label>
                  <input type="number" min="0" value={form.usefulLifeYears} onChange={(e) => setForm({ ...form, usefulLifeYears: e.target.value })} className={field} />
                </div>
                <div>
                  <label className={labelCls}>Rate (%)</label>
                  <input type="number" min="0" step="0.5" value={form.depreciationRate} onChange={(e) => setForm({ ...form, depreciationRate: e.target.value })} className={field} />
                </div>
                <div>
                  <label className={labelCls}>Salvage (%)</label>
                  <input type="number" min="0" step="0.5" value={form.salvagePercent} onChange={(e) => setForm({ ...form, salvagePercent: e.target.value })} className={field} />
                </div>
              </div>
              <div className="flex justify-end gap-2 border-t border-line pt-3">
                <button type="button" onClick={() => setModalOpen(false)} className="h-8 rounded-md border border-line px-4 text-xs">Cancel</button>
                <button type="submit" disabled={saving} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
                  {saving && <Spinner className="size-3.5" />} Save Category
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
