"use client";

import { useState } from "react";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetsApi } from "@/features/assets/services/assets.api";
import { fmtBdt, type AssetWarrantyInsuranceDto } from "@/features/assets/types";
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
  assetId: "",
  recordType: "WARRANTY",
  provider: "",
  policyNumber: "",
  coverageAmount: "0",
  premiumAmount: "0",
  startDate: new Date().toISOString().slice(0, 10),
  expiryDate: "",
});

export default function WarrantyInsurancePage() {
  const [filterType, setFilterType] = useState("");
  const [createMode, setCreateMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(initialForm);

  const assets = useResource("asset-wi-assets", () => assetsApi.listAssets());
  const records = useResource(`asset-wi-${filterType}`, () =>
    assetsApi.listWarrantyInsurance(filterType || undefined)
  );

  const handleSave = async (keepOpen: boolean) => {
    if (!form.assetId || !form.provider.trim() || !form.expiryDate) {
      toast.error("Asset, Provider, and Expiry Date are required.");
      return;
    }
    setSaving(true);
    try {
      await assetsApi.createWarrantyInsurance({
        ...form,
        coverageAmount: Number(form.coverageAmount || 0),
        premiumAmount: Number(form.premiumAmount || 0),
      });
      toast.success("Warranty / Insurance record added!");
      setForm(initialForm());
      records.reload();
      if (!keepOpen) setCreateMode(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save record");
    } finally {
      setSaving(false);
    }
  };

  const updateClaim = async (id: string, claimStatus: string) => {
    try {
      await assetsApi.updateWarrantyInsurance({ id, claimStatus });
      toast.success(`Claim status updated to ${claimStatus}`);
      records.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed");
    }
  };

  const daysLeft = (expiry: string) => Math.ceil((Date.parse(expiry) - Date.now()) / 86_400_000);
  const list = records.data ?? [];

  const columns: AssetTableColumn<AssetWarrantyInsuranceDto>[] = [
    {
      key: "type",
      header: "Type",
      align: "center",
      render: (w) => (
        <span
          className={`inline-flex items-center px-2 py-0.5 rounded border text-[10px] font-bold ${
            w.recordType === "INSURANCE"
              ? "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800"
              : "bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/50 dark:text-teal-300 dark:border-teal-800"
          }`}
        >
          {w.recordType}
        </span>
      ),
    },
    {
      key: "asset",
      header: "Asset",
      render: (w) => (
        <div>
          <div className="font-mono font-semibold text-blue-700 dark:text-blue-400">{w.assetTag}</div>
          <div className="text-[11px] text-ink-muted">{w.assetName}</div>
        </div>
      ),
    },
    {
      key: "provider",
      header: "Provider & Policy No",
      render: (w) => (
        <div>
          <div className="font-semibold text-ink dark:text-slate-100">{w.provider}</div>
          <div className="text-[11px] text-ink-muted">{w.policyNumber || "—"}</div>
        </div>
      ),
    },
    {
      key: "coverage",
      header: "Coverage",
      align: "right",
      render: (w) => <span className="tabular-nums whitespace-nowrap">{fmtBdt(w.coverageAmount)}</span>,
    },
    {
      key: "premium",
      header: "Premium",
      align: "right",
      render: (w) => <span className="tabular-nums whitespace-nowrap">{fmtBdt(w.premiumAmount)}</span>,
    },
    {
      key: "period",
      header: "Start – Expiry",
      render: (w) => (
        <span className="whitespace-nowrap">
          {w.startDate} → {w.expiryDate}
        </span>
      ),
    },
    {
      key: "alert",
      header: "Expiry Alert",
      align: "center",
      render: (w) => {
        const left = daysLeft(w.expiryDate);
        return (
          <span
            className={`inline-flex items-center px-2 py-0.5 rounded border text-[10px] font-bold whitespace-nowrap ${
              left < 0
                ? "bg-rose-50 text-rose-700 border-rose-200"
                : left <= 30
                  ? "bg-amber-50 text-amber-800 border-amber-200"
                  : left <= 60
                    ? "bg-blue-50 text-blue-700 border-blue-200"
                    : "bg-emerald-50 text-emerald-700 border-emerald-200"
            }`}
          >
            {left < 0 ? "Expired" : `${left} days left`}
          </span>
        );
      },
    },
    {
      key: "claim",
      header: "Claim Status",
      align: "center",
      render: (w) => (
        <select
          value={w.claimStatus}
          onChange={(e) => updateClaim(w.id, e.target.value)}
          className="h-7 rounded border border-line-strong dark:border-slate-700 bg-surface dark:bg-slate-800 px-2 text-[11px] font-semibold text-ink dark:text-slate-100"
        >
          <option value="NONE">No Claim</option>
          <option value="CLAIMED">Claim Submitted</option>
          <option value="APPROVED">Claim Approved</option>
          <option value="SETTLED">Claim Settled</option>
          <option value="REJECTED">Claim Rejected</option>
        </select>
      ),
    },
  ];

  if (createMode) {
    return (
      <AssetPageShell>
        <AssetFormHeader
          title="Add Warranty / Insurance Policy"
          onBack={() => setCreateMode(false)}
          onSave={() => handleSave(false)}
          onSaveAndNew={() => handleSave(true)}
          saving={saving}
        />

        <AssetSectionCard title="Basic Information">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <AssetField label="Asset" required className="lg:col-span-2">
              <select
                value={form.assetId}
                onChange={(e) => setForm({ ...form, assetId: e.target.value })}
                className={assetSelectCls}
              >
                <option value="">Select Asset</option>
                {(assets.data ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.assetTag} — {a.assetName}
                  </option>
                ))}
              </select>
            </AssetField>
            <AssetField label="Record Type" required>
              <select
                value={form.recordType}
                onChange={(e) => setForm({ ...form, recordType: e.target.value })}
                className={assetSelectCls}
              >
                <option value="WARRANTY">Warranty</option>
                <option value="INSURANCE">Insurance Policy</option>
              </select>
            </AssetField>
            <AssetField label="Provider" required>
              <input
                value={form.provider}
                onChange={(e) => setForm({ ...form, provider: e.target.value })}
                placeholder="e.g. Dell BD / Green Delta"
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Policy / Warranty No">
              <input
                value={form.policyNumber}
                onChange={(e) => setForm({ ...form, policyNumber: e.target.value })}
                placeholder="POL-2026-001"
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Coverage Amount (৳)">
              <input
                type="number"
                min="0"
                value={form.coverageAmount}
                onChange={(e) => setForm({ ...form, coverageAmount: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>

            <AssetField label="Premium Amount (৳)">
              <input
                type="number"
                min="0"
                value={form.premiumAmount}
                onChange={(e) => setForm({ ...form, premiumAmount: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Start Date" required>
              <input
                type="date"
                value={form.startDate}
                onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Expiry Date" required>
              <input
                type="date"
                value={form.expiryDate}
                onChange={(e) => setForm({ ...form, expiryDate: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Warranty & Insurance Records" collapsible={false}>
          <AssetDataTable
            columns={columns}
            rows={list}
            loading={records.loading}
            emptyText="No warranty or insurance policies registered yet."
          />
        </AssetSectionCard>
      </AssetPageShell>
    );
  }

  return (
    <AssetPageShell>
      <AssetListHeader
        title="Warranty & Insurance Register"
        subtitle="Centralized warranty certificates, insurance policies, claims & 7/15/30/60-day expiry tracking"
        count={list.length}
        createLabel="Add Record"
        onCreate={() => setCreateMode(true)}
        extraActions={
          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            className="h-8 rounded border border-line-strong dark:border-slate-700 bg-surface dark:bg-slate-800 px-2.5 text-xs text-ink dark:text-slate-100"
          >
            <option value="">All Records</option>
            <option value="WARRANTY">Warranties Only</option>
            <option value="INSURANCE">Insurance Policies Only</option>
          </select>
        }
      />

      <AssetSectionCard title="Warranty & Insurance Records" collapsible={false}>
        <AssetDataTable
          columns={columns}
          rows={list}
          loading={records.loading}
          emptyText="No warranty or insurance policies registered yet."
        />
      </AssetSectionCard>
    </AssetPageShell>
  );
}
