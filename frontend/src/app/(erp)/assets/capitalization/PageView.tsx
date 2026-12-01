"use client";

import { useState } from "react";
import { CheckCircle2, XCircle } from "lucide-react";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetsApi } from "@/features/assets/services/assets.api";
import { fmtBdt, type AssetCapitalizationDto } from "@/features/assets/types";
import {
  AssetDataTable,
  AssetField,
  AssetFormHeader,
  AssetListHeader,
  AssetPageShell,
  AssetSectionCard,
  AssetStatusPill,
  assetInputCls,
  assetReadonlyCls,
  assetSelectCls,
  type AssetTableColumn,
} from "@/features/assets/components/AssetErpUi";

const initialForm = () => ({
  assetId: "",
  capitalizationDate: new Date().toISOString().slice(0, 10),
  availableForUseDate: new Date().toISOString().slice(0, 10),
  isCwip: false,
  acquisitionCost: "0",
  additionalCosts: "0",
  glAssetAccount: "1500 - Fixed Assets",
  glClearingAccount: "2100 - GRNI / Clearing",
  remarks: "",
});

export default function AssetCapitalizationPage() {
  const [createMode, setCreateMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(initialForm);

  const assets = useResource("asset-cap-assets", () => assetsApi.listAssets());
  const caps = useResource("asset-cap-list", () => assetsApi.listCapitalizations());

  const handleSave = async (keepOpen: boolean) => {
    if (!form.assetId) {
      toast.error("Select an asset to capitalize.");
      return;
    }
    setSaving(true);
    try {
      await assetsApi.createCapitalization({
        ...form,
        acquisitionCost: Number(form.acquisitionCost || 0),
        additionalCosts: Number(form.additionalCosts || 0),
      });
      toast.success("Capitalization entry created for finance approval!");
      setForm(initialForm());
      caps.reload();
      if (!keepOpen) setCreateMode(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create capitalization");
    } finally {
      setSaving(false);
    }
  };

  const updateStatus = async (id: string, status: string) => {
    try {
      await assetsApi.updateCapitalization({ id, status });
      toast.success(status === "POSTED" ? "Capitalization posted to GL & Asset updated!" : "Capitalization rejected");
      caps.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Action failed");
    }
  };

  const list = caps.data ?? [];
  const totalCapValue = (Number(form.acquisitionCost) || 0) + (Number(form.additionalCosts) || 0);

  const columns: AssetTableColumn<AssetCapitalizationDto>[] = [
    {
      key: "no",
      header: "Cap No",
      render: (c) => (
        <div className="font-mono font-semibold text-blue-700 dark:text-blue-400 whitespace-nowrap">
          {c.capitalizationNo}
          {c.isCwip && (
            <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-800">CWIP</span>
          )}
        </div>
      ),
    },
    {
      key: "asset",
      header: "Asset",
      render: (c) => (
        <div>
          <div className="font-mono font-semibold text-ink dark:text-slate-100">{c.assetTag}</div>
          <div className="text-[11px] text-ink-muted">{c.assetName}</div>
        </div>
      ),
    },
    {
      key: "date",
      header: "Cap Date",
      render: (c) => <span className="whitespace-nowrap">{c.capitalizationDate}</span>,
    },
    {
      key: "acq",
      header: "Acquisition Cost",
      align: "right",
      render: (c) => <span className="tabular-nums whitespace-nowrap">{fmtBdt(c.acquisitionCost)}</span>,
    },
    {
      key: "add",
      header: "Add. Costs",
      align: "right",
      render: (c) => <span className="tabular-nums whitespace-nowrap">{fmtBdt(c.additionalCosts)}</span>,
    },
    {
      key: "val",
      header: "Capitalized Value",
      align: "right",
      render: (c) => (
        <span className="font-bold text-ink dark:text-slate-100 tabular-nums whitespace-nowrap">
          {fmtBdt(c.capitalizedValue)}
        </span>
      ),
    },
    {
      key: "gl",
      header: "GL Mapping",
      render: (c) => (
        <div className="text-[11px] text-ink-muted whitespace-nowrap">
          <div>Dr: {c.glAssetAccount}</div>
          <div>Cr: {c.glClearingAccount}</div>
        </div>
      ),
    },
    {
      key: "status",
      header: "Status / JV",
      align: "center",
      render: (c) => (
        <div>
          <AssetStatusPill status={c.status} />
          {c.journalVoucherRef && (
            <div className="mt-0.5 font-mono text-[10px] text-ink-muted">{c.journalVoucherRef}</div>
          )}
        </div>
      ),
    },
    {
      key: "action",
      header: "Action",
      align: "center",
      render: (c) =>
        c.status === "PENDING_APPROVAL" ? (
          <div className="inline-flex gap-1">
            <button
              type="button"
              onClick={() => updateStatus(c.id, "POSTED")}
              className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 transition"
            >
              <CheckCircle2 className="w-3 h-3" /> Post GL
            </button>
            <button
              type="button"
              onClick={() => updateStatus(c.id, "REJECTED")}
              className="rounded bg-rose-600 p-1 text-white hover:bg-rose-700 transition"
            >
              <XCircle className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <span className="text-[11px] text-ink-faint">{c.approvedBy || "Locked"}</span>
        ),
    },
  ];

  if (createMode) {
    return (
      <AssetPageShell>
        <AssetFormHeader
          title="Create Asset Capitalization"
          onBack={() => setCreateMode(false)}
          onSave={() => handleSave(false)}
          onSaveAndNew={() => handleSave(true)}
          saving={saving}
        />

        <AssetSectionCard title="Basic Information">
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
              <AssetField label="Asset" required className="lg:col-span-2">
                <select
                  value={form.assetId}
                  onChange={(e) => {
                    const a = (assets.data ?? []).find((x) => x.id === e.target.value);
                    setForm({ ...form, assetId: e.target.value, acquisitionCost: a ? String(a.purchaseCost) : "0" });
                  }}
                  className={assetSelectCls}
                >
                  <option value="">Select Asset</option>
                  {(assets.data ?? []).map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.assetTag} — {a.assetName} ({fmtBdt(a.purchaseCost)})
                    </option>
                  ))}
                </select>
              </AssetField>
              <AssetField label="Capitalization Date" required>
                <input
                  type="date"
                  value={form.capitalizationDate}
                  onChange={(e) => setForm({ ...form, capitalizationDate: e.target.value })}
                  className={assetInputCls}
                />
              </AssetField>
              <AssetField label="Available for Use Date">
                <input
                  type="date"
                  value={form.availableForUseDate}
                  onChange={(e) => setForm({ ...form, availableForUseDate: e.target.value })}
                  className={assetInputCls}
                />
              </AssetField>
              <AssetField label="Acquisition Cost (৳)">
                <input
                  type="number"
                  min="0"
                  value={form.acquisitionCost}
                  onChange={(e) => setForm({ ...form, acquisitionCost: e.target.value })}
                  className={assetInputCls}
                />
              </AssetField>
              <AssetField label="Additional Costs (৳)">
                <input
                  type="number"
                  min="0"
                  value={form.additionalCosts}
                  onChange={(e) => setForm({ ...form, additionalCosts: e.target.value })}
                  className={assetInputCls}
                />
              </AssetField>

              <AssetField label="Total Capitalized Value">
                <input readOnly value={fmtBdt(totalCapValue)} className={assetReadonlyCls} />
              </AssetField>
              <AssetField label="Debit GL Account" className="lg:col-span-2">
                <input
                  value={form.glAssetAccount}
                  onChange={(e) => setForm({ ...form, glAssetAccount: e.target.value })}
                  className={assetInputCls}
                />
              </AssetField>
              <AssetField label="Credit GL Account" className="lg:col-span-2">
                <input
                  value={form.glClearingAccount}
                  onChange={(e) => setForm({ ...form, glClearingAccount: e.target.value })}
                  className={assetInputCls}
                />
              </AssetField>
              <AssetField label="Remarks">
                <input
                  value={form.remarks}
                  onChange={(e) => setForm({ ...form, remarks: e.target.value })}
                  placeholder="Optional notes"
                  className={assetInputCls}
                />
              </AssetField>
            </div>

            <label className="flex items-center gap-2 text-xs font-medium text-ink dark:text-slate-200">
              <input
                type="checkbox"
                checked={form.isCwip}
                onChange={(e) => setForm({ ...form, isCwip: e.target.checked })}
                className="w-4 h-4 text-blue-600 rounded border-line-strong focus:ring-blue-500"
              />
              <span>Capital Work in Progress (CWIP) project capitalization</span>
            </label>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Capitalization Records" collapsible={false}>
          <AssetDataTable
            columns={columns}
            rows={list}
            loading={caps.loading}
            emptyText="No capitalization records yet."
          />
        </AssetSectionCard>
      </AssetPageShell>
    );
  }

  return (
    <AssetPageShell>
      <AssetListHeader
        title="Asset Capitalization & CWIP"
        subtitle="Recognize fixed assets, add installation/freight costs, map GL accounts & post journal vouchers"
        count={list.length}
        createLabel="New Capitalization"
        onCreate={() => setCreateMode(true)}
      />

      <AssetSectionCard title="Capitalization Records" collapsible={false}>
        <AssetDataTable
          columns={columns}
          rows={list}
          loading={caps.loading}
          emptyText="No capitalization records yet."
        />
      </AssetSectionCard>
    </AssetPageShell>
  );
}
