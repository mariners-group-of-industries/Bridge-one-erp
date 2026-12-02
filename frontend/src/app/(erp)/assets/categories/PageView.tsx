"use client";

import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { AssetConfirm, AssetEditModal, AssetIconAction, AssetRowActions } from "@/features/assets/components/AssetRowKit";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetsApi } from "@/features/assets/services/assets.api";
import { DEPRECIATION_METHODS, type AssetCategoryDto } from "@/features/assets/types";
import {
  AssetDataTable,
  AssetField,
  AssetFormHeader,
  AssetPageShell,
  AssetSectionCard,
  assetInputCls,
  assetSelectCls,
  type AssetTableColumn,
} from "@/features/assets/components/AssetErpUi";

const emptyForm = () => ({
  code: "",
  name: "",
  depreciationMethod: "STRAIGHT_LINE",
  usefulLifeYears: "5",
  depreciationRate: "20",
  salvagePercent: "5",
  description: "",
});

export default function AssetCategoriesPage() {
  const [viewMode, setViewMode] = useState<"list" | "create">("list");
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(emptyForm);

  // Trigger masters once to ensure default categories are seeded if empty
  useResource("asset-masters-seed", () => assetsApi.masters());
  const categories = useResource("asset-categories-list", () => assetsApi.listCategories());

  const submit = async (keepOpen: boolean) => {
    if (!form.code.trim() || !form.name.trim()) {
      toast.error("Category Code and Name are required.");
      return;
    }
    setSaving(true);
    try {
      await assetsApi.createCategory({
        ...form,
        usefulLifeYears: Number(form.usefulLifeYears || 5),
        depreciationRate: Number(form.depreciationRate || 0),
        salvagePercent: Number(form.salvagePercent || 0),
      });
      toast.success("Asset category created!");
      setForm(emptyForm());
      categories.reload();
      if (!keepOpen) setViewMode("list");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create category");
    } finally {
      setSaving(false);
    }
  };

  const [editing, setEditing] = useState<AssetCategoryDto | null>(null);
  const [editingInitial, setEditingInitial] = useState<Record<string, string | boolean>>({});
  const [deleting, setDeleting] = useState<AssetCategoryDto | null>(null);
  const startEdit = (c: AssetCategoryDto) => {
    setEditingInitial({
      name: c.name,
      depreciationMethod: c.depreciationMethod,
      usefulLifeYears: String(c.usefulLifeYears),
      depreciationRate: String(c.depreciationRate),
      salvagePercent: String(c.salvagePercent),
      isActive: c.isActive !== false,
    });
    setEditing(c);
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

  const list = categories.data ?? [];

  const embeddedColumns: AssetTableColumn<AssetCategoryDto>[] = [
    { key: "code", header: "Code", render: (c) => <span className="font-mono font-bold text-blue-700 dark:text-blue-400">{c.code}</span> },
    { key: "name", header: "Category Name", render: (c) => <span className="font-semibold text-ink">{c.name}</span> },
    { key: "method", header: "Depreciation Method", render: (c) => c.depreciationMethod.replace(/_/g, " ") },
    { key: "life", header: "Useful Life", align: "right", render: (c) => `${c.usefulLifeYears} yrs` },
    { key: "rate", header: "Rate (%)", align: "right", render: (c) => `${c.depreciationRate}%` },
    { key: "salvage", header: "Salvage (%)", align: "right", render: (c) => `${c.salvagePercent}%` },
    { key: "assets", header: "Assets", align: "right", render: (c) => <span className="font-semibold">{c.assetCount ?? 0}</span> },
  ];

  if (viewMode === "create") {
    return (
      <AssetPageShell>
        <AssetFormHeader
          title="Add Asset Category"
          onBack={() => setViewMode("list")}
          onSave={() => submit(false)}
          onSaveAndNew={() => submit(true)}
          saving={saving}
        />

        <AssetSectionCard title="Category & Depreciation Policy">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <AssetField label="Category Code" required>
              <input
                maxLength={10}
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                placeholder="e.g. IT"
                className={assetInputCls}
              />
            </AssetField>

            <AssetField label="Category Name" required className="lg:col-span-2">
              <input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g. IT Equipment"
                className={assetInputCls}
              />
            </AssetField>

            <AssetField label="Depreciation Method" className="lg:col-span-3">
              <select value={form.depreciationMethod} onChange={(e) => setForm({ ...form, depreciationMethod: e.target.value })} className={assetSelectCls}>
                {DEPRECIATION_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
              </select>
            </AssetField>

            <AssetField label="Useful Life (Years)">
              <input type="number" min="0" value={form.usefulLifeYears} onChange={(e) => setForm({ ...form, usefulLifeYears: e.target.value })} className={assetInputCls} />
            </AssetField>

            <AssetField label="Depreciation Rate (%)">
              <input type="number" min="0" step="0.5" value={form.depreciationRate} onChange={(e) => setForm({ ...form, depreciationRate: e.target.value })} className={assetInputCls} />
            </AssetField>

            <AssetField label="Salvage (%)">
              <input type="number" min="0" step="0.5" value={form.salvagePercent} onChange={(e) => setForm({ ...form, salvagePercent: e.target.value })} className={assetInputCls} />
            </AssetField>

            <AssetField label="Description" className="lg:col-span-3">
              <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Optional notes..." className={assetInputCls} />
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Asset Categories" noPadding>
          <AssetDataTable columns={embeddedColumns} rows={list} loading={categories.loading} emptyText="No asset categories configured yet." />
        </AssetSectionCard>
      </AssetPageShell>
    );
  }

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-3 text-ink">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-[15px] font-bold text-ink">Asset Categories &amp; Depreciation Defaults</h1>
          <p className="text-[11px] text-ink-muted">Configure category codes (used in Asset IDs) and default depreciation policies</p>
        </div>
        <button
          type="button"
          onClick={() => setViewMode("create")}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700 shadow-2xs"
        >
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
              list.map((c) => (
                <tr key={c.id} className="border-b border-line/60 hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                  <td className="px-3 py-2 font-mono font-bold text-blue-700 dark:text-blue-400">{c.code}</td>
                  <td className="px-3 py-2 font-semibold">{c.name}</td>
                  <td className="px-3 py-2">{c.depreciationMethod.replace(/_/g, " ")}</td>
                  <td className="px-3 py-2 text-right">{c.usefulLifeYears} yrs</td>
                  <td className="px-3 py-2 text-right">{c.depreciationRate}%</td>
                  <td className="px-3 py-2 text-right">{c.salvagePercent}%</td>
                  <td className="px-3 py-2 text-right font-semibold">{c.assetCount ?? 0}</td>
                  <td className="px-3 py-2 text-center">
                    <AssetRowActions>
                      <AssetIconAction icon={<Pencil />} label={`Edit ${c.name}`} onClick={() => startEdit(c)} />
                      <AssetIconAction
                        icon={<Trash2 />}
                        label={(c.assetCount ?? 0) > 0 ? "A category with assets cannot be deleted" : `Delete ${c.name}`}
                        tone="danger"
                        disabled={(c.assetCount ?? 0) > 0}
                        onClick={() => setDeleting(c)}
                      />
                    </AssetRowActions>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <AssetEditModal
        open={!!editing}
        title={`Edit category ${editing?.code ?? ""}`}
        initial={editingInitial}
        fields={[
          { name: "name", label: "Category Name", required: true, wide: true },
          { name: "depreciationMethod", label: "Depreciation Method", type: "select", options: DEPRECIATION_METHODS.map((m) => ({ value: m.value, label: m.label })) },
          { name: "usefulLifeYears", label: "Useful Life (years)", type: "number", min: 1, step: "1" },
          { name: "depreciationRate", label: "Depreciation Rate (%)", type: "number", min: 0, max: 100, step: "0.01" },
          { name: "salvagePercent", label: "Salvage (%)", type: "number", min: 0, max: 100, step: "0.01" },
          { name: "isActive", label: "Active (offered when registering assets)", type: "checkbox" },
        ]}
        onClose={() => setEditing(null)}
        onSave={async (v) => {
          if (!editing) return;
          try {
            await assetsApi.updateCategory({
              id: editing.id,
              name: v.name,
              depreciationMethod: v.depreciationMethod,
              usefulLifeYears: Number(v.usefulLifeYears),
              depreciationRate: Number(v.depreciationRate),
              salvagePercent: Number(v.salvagePercent),
              isActive: v.isActive === true,
            });
            toast.success("Category updated");
            setEditing(null);
            categories.reload();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Update failed");
          }
        }}
      />
      <AssetConfirm
        open={!!deleting}
        question={`Delete category ${deleting?.name ?? ""}?`}
        onNo={() => setDeleting(null)}
        onYes={async () => {
          if (!deleting) return;
          await handleDelete(deleting.id);
          setDeleting(null);
        }}
      />
    </div>
  );
}
