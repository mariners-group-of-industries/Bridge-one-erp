"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetsApi } from "@/features/assets/services/assets.api";
import { DEPRECIATION_METHODS, type AssetCategoryDto } from "@/features/assets/types";
import {
  AssetDataTable,
  AssetField,
  AssetFormHeader,
  AssetListHeader,
  AssetPageShell,
  AssetSectionCard,
  assetInputCls,
  assetSelectCls,
  type AssetTableColumn,
} from "@/features/assets/components/AssetErpUi";

const initialForm = () => ({
  code: "",
  name: "",
  depreciationMethod: "STRAIGHT_LINE",
  usefulLifeYears: "5",
  depreciationRate: "20",
  salvagePercent: "5",
  description: "",
});

export default function AssetCategoriesPage() {
  const [createMode, setCreateMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(initialForm);

  useResource("asset-masters-seed", () => assetsApi.masters());
  const categories = useResource("asset-categories-list", () => assetsApi.listCategories());

  const handleSave = async (keepOpen: boolean) => {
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
      setForm(initialForm());
      categories.reload();
      if (!keepOpen) setCreateMode(false);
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

  const list = categories.data ?? [];

  const columns: AssetTableColumn<AssetCategoryDto>[] = [
    {
      key: "code",
      header: "Code",
      render: (c) => <span className="font-mono font-bold text-blue-700 dark:text-blue-400">{c.code}</span>,
    },
    {
      key: "name",
      header: "Category Name",
      render: (c) => <span className="font-semibold text-ink dark:text-slate-100">{c.name}</span>,
    },
    {
      key: "method",
      header: "Depreciation Method",
      render: (c) => <span>{c.depreciationMethod.replace(/_/g, " ")}</span>,
    },
    {
      key: "life",
      header: "Useful Life",
      align: "right",
      render: (c) => <span className="tabular-nums">{c.usefulLifeYears} yrs</span>,
    },
    {
      key: "rate",
      header: "Rate (%)",
      align: "right",
      render: (c) => <span className="tabular-nums">{c.depreciationRate}%</span>,
    },
    {
      key: "salvage",
      header: "Salvage (%)",
      align: "right",
      render: (c) => <span className="tabular-nums">{c.salvagePercent}%</span>,
    },
    {
      key: "count",
      header: "Assets",
      align: "right",
      render: (c) => <span className="font-semibold tabular-nums">{c.assetCount ?? 0}</span>,
    },
    {
      key: "action",
      header: "Action",
      align: "center",
      render: (c) => (
        <button
          type="button"
          onClick={() => handleDelete(c.id)}
          disabled={(c.assetCount ?? 0) > 0}
          className="rounded p-1 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-30 transition"
          title="Delete Category"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      ),
    },
  ];

  if (createMode) {
    return (
      <AssetPageShell>
        <AssetFormHeader
          title="Create Asset Category"
          onBack={() => setCreateMode(false)}
          onSave={() => handleSave(false)}
          onSaveAndNew={() => handleSave(true)}
          saving={saving}
        />

        <AssetSectionCard title="Basic Information">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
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
              <select
                value={form.depreciationMethod}
                onChange={(e) => setForm({ ...form, depreciationMethod: e.target.value })}
                className={assetSelectCls}
              >
                {DEPRECIATION_METHODS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </AssetField>

            <AssetField label="Useful Life (Years)">
              <input
                type="number"
                min="0"
                value={form.usefulLifeYears}
                onChange={(e) => setForm({ ...form, usefulLifeYears: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Depreciation Rate (%)">
              <input
                type="number"
                min="0"
                step="0.5"
                value={form.depreciationRate}
                onChange={(e) => setForm({ ...form, depreciationRate: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Salvage (%)">
              <input
                type="number"
                min="0"
                step="0.5"
                value={form.salvagePercent}
                onChange={(e) => setForm({ ...form, salvagePercent: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Description" className="lg:col-span-3">
              <input
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="Optional category notes"
                className={assetInputCls}
              />
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Asset Categories" collapsible={false}>
          <AssetDataTable
            columns={columns}
            rows={list}
            loading={categories.loading}
            emptyText="No asset categories configured yet."
          />
        </AssetSectionCard>
      </AssetPageShell>
    );
  }

  return (
    <AssetPageShell>
      <AssetListHeader
        title="Asset Categories & Depreciation Defaults"
        subtitle="Configure category codes (used in Asset IDs) and default depreciation policies"
        count={list.length}
        createLabel="Add Category"
        onCreate={() => setCreateMode(true)}
      />

      <AssetSectionCard title="Asset Categories" collapsible={false}>
        <AssetDataTable
          columns={columns}
          rows={list}
          loading={categories.loading}
          emptyText="No asset categories configured yet."
        />
      </AssetSectionCard>
    </AssetPageShell>
  );
}
