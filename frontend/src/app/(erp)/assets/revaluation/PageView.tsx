"use client";

import { useState } from "react";
import { CheckCircle2, XCircle } from "lucide-react";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetsApi } from "@/features/assets/services/assets.api";
import { fmtBdt, type AssetValuationDto } from "@/features/assets/types";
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
  valuationType: "REVALUATION",
  valuationDate: new Date().toISOString().slice(0, 10),
  newValue: "",
  valuerName: "",
  reportReference: "",
  remarks: "",
});

export default function AssetRevaluationPage() {
  const [createMode, setCreateMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(initialForm);

  const assets = useResource("asset-val-assets", () => assetsApi.listAssets({ lifecycleStatus: "ACTIVE" }));
  const valuations = useResource("asset-valuations-list", () => assetsApi.listValuations());

  const selectedAsset = (assets.data ?? []).find((a) => a.id === form.assetId);
  const prevNbv = selectedAsset?.netBookValue ?? 0;
  const diff = (Number(form.newValue) || 0) - prevNbv;

  const handleSave = async (keepOpen: boolean) => {
    if (!form.assetId || !form.newValue) {
      toast.error("Select an asset and enter the New Value.");
      return;
    }
    setSaving(true);
    try {
      await assetsApi.createValuation({
        ...form,
        newValue: Number(form.newValue || 0),
      });
      toast.success("Valuation adjustment submitted for approval!");
      setForm(initialForm());
      valuations.reload();
      if (!keepOpen) setCreateMode(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to submit valuation");
    } finally {
      setSaving(false);
    }
  };

  const updateStatus = async (id: string, status: string) => {
    try {
      await assetsApi.updateValuation({ id, status });
      toast.success(status === "POSTED" ? "Valuation posted & Asset NBV updated!" : "Valuation rejected");
      valuations.reload();
      assets.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Action failed");
    }
  };

  const list = valuations.data ?? [];

  const columns: AssetTableColumn<AssetValuationDto>[] = [
    {
      key: "no",
      header: "Val No",
      render: (v) => <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">{v.valuationNo}</span>,
    },
    {
      key: "asset",
      header: "Asset",
      render: (v) => (
        <div>
          <div className="font-mono font-semibold text-ink dark:text-slate-100">{v.assetTag}</div>
          <div className="text-[11px] text-ink-muted">{v.assetName}</div>
        </div>
      ),
    },
    {
      key: "type",
      header: "Type",
      align: "center",
      render: (v) => (
        <span
          className={`inline-flex items-center px-2 py-0.5 rounded border text-[10px] font-bold ${
            v.valuationType === "IMPAIRMENT"
              ? "bg-rose-50 text-rose-700 border-rose-200"
              : "bg-indigo-50 text-indigo-700 border-indigo-200"
          }`}
        >
          {v.valuationType}
        </span>
      ),
    },
    {
      key: "date",
      header: "Date",
      render: (v) => <span className="whitespace-nowrap">{v.valuationDate}</span>,
    },
    {
      key: "prev",
      header: "Previous NBV",
      align: "right",
      render: (v) => <span className="tabular-nums whitespace-nowrap">{fmtBdt(v.previousNbv)}</span>,
    },
    {
      key: "new",
      header: "New Value",
      align: "right",
      render: (v) => <span className="font-semibold tabular-nums whitespace-nowrap">{fmtBdt(v.newValue)}</span>,
    },
    {
      key: "adj",
      header: "Adjustment",
      align: "right",
      render: (v) => (
        <span
          className={`font-bold tabular-nums whitespace-nowrap ${
            v.adjustmentAmount >= 0 ? "text-emerald-600" : "text-rose-600"
          }`}
        >
          {v.adjustmentAmount >= 0 ? "+" : ""}
          {fmtBdt(v.adjustmentAmount)}
        </span>
      ),
    },
    {
      key: "status",
      header: "Status / JV",
      align: "center",
      render: (v) => (
        <div>
          <AssetStatusPill status={v.status} />
          {v.journalVoucherRef && (
            <div className="mt-0.5 font-mono text-[10px] text-ink-muted">{v.journalVoucherRef}</div>
          )}
        </div>
      ),
    },
    {
      key: "action",
      header: "Action",
      align: "center",
      render: (v) =>
        v.status === "PENDING_APPROVAL" ? (
          <div className="inline-flex gap-1">
            <button
              type="button"
              onClick={() => updateStatus(v.id, "POSTED")}
              className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 transition"
            >
              <CheckCircle2 className="w-3 h-3" /> Post
            </button>
            <button
              type="button"
              onClick={() => updateStatus(v.id, "REJECTED")}
              className="rounded bg-rose-600 p-1 text-white hover:bg-rose-700 transition"
            >
              <XCircle className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <span className="text-[11px] text-ink-faint">{v.approvedBy || "Locked"}</span>
        ),
    },
  ];

  if (createMode) {
    return (
      <AssetPageShell>
        <AssetFormHeader
          title="Record Revaluation / Impairment"
          onBack={() => setCreateMode(false)}
          onSave={() => handleSave(false)}
          onSaveAndNew={() => handleSave(true)}
          saving={saving}
        />

        <AssetSectionCard title="Basic Information">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <AssetField label="Active Asset" required className="lg:col-span-2">
              <select
                value={form.assetId}
                onChange={(e) => setForm({ ...form, assetId: e.target.value })}
                className={assetSelectCls}
              >
                <option value="">Select Asset</option>
                {(assets.data ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.assetTag} — {a.assetName} (NBV: {fmtBdt(a.netBookValue)})
                  </option>
                ))}
              </select>
            </AssetField>
            <AssetField label="Valuation Type" required>
              <select
                value={form.valuationType}
                onChange={(e) => setForm({ ...form, valuationType: e.target.value })}
                className={assetSelectCls}
              >
                <option value="REVALUATION">Revaluation</option>
                <option value="IMPAIRMENT">Impairment</option>
              </select>
            </AssetField>
            <AssetField label="Valuation Date" required>
              <input
                type="date"
                value={form.valuationDate}
                onChange={(e) => setForm({ ...form, valuationDate: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Current NBV">
              <input readOnly value={selectedAsset ? fmtBdt(prevNbv) : "—"} className={assetReadonlyCls} />
            </AssetField>
            <AssetField label="New Fair Value (৳)" required>
              <input
                type="number"
                min="0"
                step="0.01"
                value={form.newValue}
                onChange={(e) => setForm({ ...form, newValue: e.target.value })}
                placeholder="0.00"
                className={assetInputCls}
              />
            </AssetField>

            <AssetField label="Estimated Adjustment">
              <input
                readOnly
                value={selectedAsset && form.newValue ? `${diff >= 0 ? "+" : ""}${fmtBdt(diff)}` : "—"}
                className={assetReadonlyCls}
              />
            </AssetField>
            <AssetField label="Valuer / Appraiser" className="lg:col-span-2">
              <input
                value={form.valuerName}
                onChange={(e) => setForm({ ...form, valuerName: e.target.value })}
                placeholder="Certified Valuer"
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Report Reference / Remarks" className="lg:col-span-3">
              <input
                value={form.remarks}
                onChange={(e) => setForm({ ...form, remarks: e.target.value })}
                placeholder="Basis of valuation or impairment evidence..."
                className={assetInputCls}
              />
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Valuation Records" collapsible={false}>
          <AssetDataTable
            columns={columns}
            rows={list}
            loading={valuations.loading}
            emptyText="No revaluation or impairment records yet."
          />
        </AssetSectionCard>
      </AssetPageShell>
    );
  }

  return (
    <AssetPageShell>
      <AssetListHeader
        title="Revaluation & Impairment"
        subtitle="Adjust asset carrying values for fair-value revaluations or recoverable-value impairments"
        count={list.length}
        createLabel="New Valuation"
        onCreate={() => setCreateMode(true)}
      />

      <AssetSectionCard title="Valuation Records" collapsible={false}>
        <AssetDataTable
          columns={columns}
          rows={list}
          loading={valuations.loading}
          emptyText="No revaluation or impairment records yet."
        />
      </AssetSectionCard>
    </AssetPageShell>
  );
}
