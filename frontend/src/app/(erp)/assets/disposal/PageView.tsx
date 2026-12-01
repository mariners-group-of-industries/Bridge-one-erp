"use client";

import { useState } from "react";
import { CheckCircle2, XCircle } from "lucide-react";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetsApi } from "@/features/assets/services/assets.api";
import { DISPOSAL_METHODS, fmtBdt, type AssetDisposalDto } from "@/features/assets/types";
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
  disposalMethod: "SALE",
  disposalDate: new Date().toISOString().slice(0, 10),
  buyerName: "",
  saleProceeds: "0",
  disposalExpenses: "0",
  disposalReason: "",
});

export default function AssetDisposalPage() {
  const [createMode, setCreateMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(initialForm);

  const assets = useResource("asset-disp-assets", () => assetsApi.listAssets({ lifecycleStatus: "ACTIVE" }));
  const disposals = useResource("asset-disposals-list", () => assetsApi.listDisposals());

  const selectedAsset = (assets.data ?? []).find((a) => a.id === form.assetId);
  const nbv = selectedAsset?.netBookValue ?? 0;
  const gainOrLoss = (Number(form.saleProceeds) || 0) - (Number(form.disposalExpenses) || 0) - nbv;

  const handleSave = async (keepOpen: boolean) => {
    if (!form.assetId || !form.disposalReason.trim()) {
      toast.error("Asset and Disposal Reason are required.");
      return;
    }
    setSaving(true);
    try {
      await assetsApi.createDisposal({
        ...form,
        saleProceeds: Number(form.saleProceeds || 0),
        disposalExpenses: Number(form.disposalExpenses || 0),
      });
      toast.success("Disposal request submitted for approval!");
      setForm(initialForm());
      disposals.reload();
      assets.reload();
      if (!keepOpen) setCreateMode(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to submit disposal");
    } finally {
      setSaving(false);
    }
  };

  const updateStatus = async (id: string, status: string) => {
    try {
      await assetsApi.updateDisposal({ id, status });
      toast.success(status === "APPROVED" ? "Disposal approved, JV posted & Asset retired!" : "Disposal request rejected");
      disposals.reload();
      assets.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Action failed");
    }
  };

  const list = disposals.data ?? [];

  const columns: AssetTableColumn<AssetDisposalDto>[] = [
    {
      key: "no",
      header: "Disposal No",
      render: (d) => <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">{d.disposalNo}</span>,
    },
    {
      key: "asset",
      header: "Asset",
      render: (d) => (
        <div>
          <div className="font-mono font-semibold text-ink dark:text-slate-100">{d.assetTag}</div>
          <div className="text-[11px] text-ink-muted">{d.assetName}</div>
        </div>
      ),
    },
    {
      key: "method",
      header: "Method",
      render: (d) => <span className="whitespace-nowrap">{d.disposalMethod.replace(/_/g, " ")}</span>,
    },
    {
      key: "date",
      header: "Date",
      render: (d) => <span className="whitespace-nowrap">{d.disposalDate}</span>,
    },
    {
      key: "nbv",
      header: "Book Value",
      align: "right",
      render: (d) => <span className="tabular-nums whitespace-nowrap">{fmtBdt(d.netBookValue)}</span>,
    },
    {
      key: "proceeds",
      header: "Sale Proceeds",
      align: "right",
      render: (d) => <span className="tabular-nums whitespace-nowrap">{fmtBdt(d.saleProceeds)}</span>,
    },
    {
      key: "gl",
      header: "Gain / (Loss)",
      align: "right",
      render: (d) => (
        <span
          className={`font-bold tabular-nums whitespace-nowrap ${
            d.gainOrLoss >= 0 ? "text-emerald-600" : "text-rose-600"
          }`}
        >
          {d.gainOrLoss >= 0 ? `+${fmtBdt(d.gainOrLoss)}` : `(${fmtBdt(Math.abs(d.gainOrLoss))})`}
        </span>
      ),
    },
    {
      key: "status",
      header: "Status / JV",
      align: "center",
      render: (d) => (
        <div>
          <AssetStatusPill status={d.status} />
          {d.journalVoucherRef && (
            <div className="mt-0.5 font-mono text-[10px] text-ink-muted">{d.journalVoucherRef}</div>
          )}
        </div>
      ),
    },
    {
      key: "action",
      header: "Action",
      align: "center",
      render: (d) =>
        d.status === "PENDING_APPROVAL" ? (
          <div className="inline-flex gap-1">
            <button
              type="button"
              onClick={() => updateStatus(d.id, "APPROVED")}
              className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 transition"
            >
              <CheckCircle2 className="w-3 h-3" /> Approve
            </button>
            <button
              type="button"
              onClick={() => updateStatus(d.id, "REJECTED")}
              className="rounded bg-rose-600 p-1 text-white hover:bg-rose-700 transition"
            >
              <XCircle className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <span className="text-[11px] text-ink-faint">{d.approvedBy || "Closed"}</span>
        ),
    },
  ];

  if (createMode) {
    return (
      <AssetPageShell>
        <AssetFormHeader
          title="Create Asset Disposal Request"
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
            <AssetField label="Disposal Method" required>
              <select
                value={form.disposalMethod}
                onChange={(e) => setForm({ ...form, disposalMethod: e.target.value })}
                className={assetSelectCls}
              >
                {DISPOSAL_METHODS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </AssetField>
            <AssetField label="Disposal Date" required>
              <input
                type="date"
                value={form.disposalDate}
                onChange={(e) => setForm({ ...form, disposalDate: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Sale Proceeds (৳)">
              <input
                type="number"
                min="0"
                value={form.saleProceeds}
                onChange={(e) => setForm({ ...form, saleProceeds: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Disposal Expenses (৳)">
              <input
                type="number"
                min="0"
                value={form.disposalExpenses}
                onChange={(e) => setForm({ ...form, disposalExpenses: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>

            <AssetField label="Current Book Value">
              <input readOnly value={selectedAsset ? fmtBdt(nbv) : "—"} className={assetReadonlyCls} />
            </AssetField>
            <AssetField label="Est. Gain / (Loss)">
              <input
                readOnly
                value={
                  selectedAsset
                    ? gainOrLoss >= 0
                      ? `+${fmtBdt(gainOrLoss)}`
                      : `(${fmtBdt(Math.abs(gainOrLoss))})`
                    : "—"
                }
                className={assetReadonlyCls}
              />
            </AssetField>
            <AssetField label="Buyer / Recipient" className="lg:col-span-2">
              <input
                value={form.buyerName}
                onChange={(e) => setForm({ ...form, buyerName: e.target.value })}
                placeholder="Buyer or organization name"
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Disposal Reason" required className="lg:col-span-2">
              <input
                value={form.disposalReason}
                onChange={(e) => setForm({ ...form, disposalReason: e.target.value })}
                placeholder="End of useful life, damaged, upgraded..."
                className={assetInputCls}
              />
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Disposal Records" collapsible={false}>
          <AssetDataTable
            columns={columns}
            rows={list}
            loading={disposals.loading}
            emptyText="No asset disposal requests yet."
          />
        </AssetSectionCard>
      </AssetPageShell>
    );
  }

  return (
    <AssetPageShell>
      <AssetListHeader
        title="Asset Disposal & Retirement"
        subtitle="Sale, scrap, donation, or write-off with automatic Gain/Loss calculation (records are never deleted)"
        count={list.length}
        createLabel="New Disposal Request"
        onCreate={() => setCreateMode(true)}
      />

      <AssetSectionCard title="Disposal Records" collapsible={false}>
        <AssetDataTable
          columns={columns}
          rows={list}
          loading={disposals.loading}
          emptyText="No asset disposal requests yet."
        />
      </AssetSectionCard>
    </AssetPageShell>
  );
}
