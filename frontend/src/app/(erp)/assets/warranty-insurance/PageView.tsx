"use client";

import { useState } from "react";
import Link from "next/link";
import { Ban, Eye, Plus } from "lucide-react";
import { AssetAttachmentsButton } from "@/features/assets/components/AssetAttachments";
import { AssetPrintButton, AssetPrintModal, fmtDate, type AssetPrintSpec } from "@/features/assets/components/AssetDocs";
import { AssetConfirm, AssetDetailModal, AssetIconAction, AssetRowActions, type DetailSpec } from "@/features/assets/components/AssetRowKit";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetPaths } from "@/features/assets/paths";
import { assetsApi } from "@/features/assets/services/assets.api";
import { fmtBdt, type AssetWarrantyInsuranceDto } from "@/features/assets/types";
import {
  AssetDataTable,
  AssetField,
  AssetFormHeader,
  AssetPageShell,
  AssetSectionCard,
  assetInputCls,
  assetSelectCls,
  useUrlPrefill,
  type AssetTableColumn,
} from "@/features/assets/components/AssetErpUi";

const emptyForm = () => ({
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
  const [viewMode, setViewMode] = useState<"list" | "create">("list");
  const [saving, setSaving] = useState(false);
  const [nowMs] = useState(() => Date.now());
  const [form, setForm] = useState(emptyForm);

  useUrlPrefill((sp) => {
    if (sp.get("create") === "1") {
      setViewMode("create");
      const assetId = sp.get("assetId") ?? "";
      if (assetId) setForm((f) => ({ ...f, assetId }));
    }
  });

  const assets = useResource("asset-wi-assets", () => assetsApi.listAssets());
  const records = useResource(`asset-wi-${filterType}`, () =>
    assetsApi.listWarrantyInsurance(filterType || undefined)
  );

  const submit = async (keepOpen: boolean) => {
    if (!form.assetId || !form.provider.trim() || !form.startDate || !form.expiryDate) {
      toast.error("Asset, Provider, Start Date, and Expiry Date are required.");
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
      setForm(emptyForm());
      records.reload();
      if (!keepOpen) setViewMode("list");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save record");
    } finally {
      setSaving(false);
    }
  };

  const [viewSpec, setViewSpec] = useState<DetailSpec | null>(null);
  const [printSpec, setPrintSpec] = useState<AssetPrintSpec | null>(null);
  const [cancelling, setCancelling] = useState<AssetWarrantyInsuranceDto | null>(null);
  const view = (w: AssetWarrantyInsuranceDto) =>
    setViewSpec({
      title: `${w.recordType === "INSURANCE" ? "Insurance" : "Warranty"} — ${w.assetTag}`,
      openHref: assetPaths.assetDetail(w.assetId),
      info: [
        ["Asset", `${w.assetTag} — ${w.assetName}`],
        ["Type", w.recordType],
        ["Provider", w.provider],
        ["Policy No", w.policyNumber ?? ""],
        ["Coverage", fmtBdt(w.coverageAmount)],
        ["Premium", fmtBdt(w.premiumAmount)],
        ["Start", fmtDate(w.startDate)],
        ["Expiry", fmtDate(w.expiryDate)],
        ["Status", w.status],
        ["Claim", w.claimStatus.replace(/_/g, " ")],
        ["Claim Notes", w.claimNotes ?? ""],
      ],
    });

  const printPolicy = (w: AssetWarrantyInsuranceDto) =>
    setPrintSpec({
      title: w.recordType === "INSURANCE" ? "Asset Insurance Policy Summary" : "Asset Warranty Certificate Summary",
      metaLeft: [
        ["Asset Tag", w.assetTag],
        ["Asset Name", w.assetName],
        ["Record Type", w.recordType],
        ["Provider", w.provider],
      ],
      metaRight: [
        ["Policy No", w.policyNumber ?? "—"],
        ["Start Date", fmtDate(w.startDate)],
        ["Expiry Date", fmtDate(w.expiryDate)],
        ["Status", w.status],
      ],
      columns: [
        { header: "Coverage Amount", align: "right" },
        { header: "Premium Amount", align: "right" },
        { header: "Claim Status" },
        { header: "Claim Notes" },
      ],
      rows: [[fmtBdt(w.coverageAmount), fmtBdt(w.premiumAmount), w.claimStatus.replace(/_/g, " "), w.claimNotes ?? "—"]],
      signatures: [{ roleLabel: "Asset Officer" }, { roleLabel: "Finance / Admin" }, { roleLabel: "Approved By" }],
    });

  const updateClaim = async (id: string, claimStatus: string) => {
    try {
      await assetsApi.updateWarrantyInsurance({ id, claimStatus });
      toast.success(`Claim status updated to ${claimStatus}`);
      records.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed");
    }
  };

  const daysLeft = (expiry: string) => Math.ceil((Date.parse(expiry) - nowMs) / 86_400_000);
  const list = records.data ?? [];

  const embeddedColumns: AssetTableColumn<AssetWarrantyInsuranceDto>[] = [
    {
      key: "type",
      header: "Type",
      render: (w) => (
        <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold ${w.recordType === "INSURANCE" ? "bg-indigo-100 text-indigo-700" : "bg-teal-100 text-teal-700"}`}>
          {w.recordType}
        </span>
      ),
    },
    {
      key: "asset",
      header: "Asset",
      render: (w) => (
        <div>
          <Link href={assetPaths.assetDetail(w.assetId)} className="font-mono font-semibold text-blue-700 dark:text-blue-400 hover:underline">{w.assetTag}</Link>
          <div className="text-[11px] text-ink-muted">{w.assetName}</div>
        </div>
      ),
    },
    {
      key: "provider",
      header: "Provider & Policy No",
      render: (w) => (
        <div>
          <div className="font-semibold text-ink">{w.provider}</div>
          <div className="text-[11px] text-ink-muted">{w.policyNumber || "—"}</div>
        </div>
      ),
    },
    { key: "cov", header: "Coverage", align: "right", render: (w) => <span className="tabular-nums">{fmtBdt(w.coverageAmount)}</span> },
    { key: "prem", header: "Premium", align: "right", render: (w) => <span className="tabular-nums">{fmtBdt(w.premiumAmount)}</span> },
    { key: "dates", header: "Start – Expiry", render: (w) => `${w.startDate} → ${w.expiryDate}` },
    { key: "claim", header: "Claim", render: (w) => w.claimStatus },
  ];

  if (viewMode === "create") {
    return (
      <AssetPageShell>
        <AssetFormHeader
          title="Add Warranty / Insurance Policy"
          onBack={() => setViewMode("list")}
          onSave={() => submit(false)}
          onSaveAndNew={() => submit(true)}
          saving={saving}
        />

        <AssetSectionCard title="Policy & Coverage Details">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <AssetField label="Asset" required className="sm:col-span-2">
              <select value={form.assetId} onChange={(e) => setForm({ ...form, assetId: e.target.value })} className={assetSelectCls}>
                <option value="">Select Asset</option>
                {(assets.data ?? []).map((a) => <option key={a.id} value={a.id}>{a.assetTag} — {a.assetName}</option>)}
              </select>
            </AssetField>

            <AssetField label="Record Type">
              <select value={form.recordType} onChange={(e) => setForm({ ...form, recordType: e.target.value })} className={assetSelectCls}>
                <option value="WARRANTY">Warranty</option>
                <option value="INSURANCE">Insurance Policy</option>
              </select>
            </AssetField>

            <AssetField label="Provider" required>
              <input value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })} placeholder="e.g. Dell BD / Green Delta" className={assetInputCls} />
            </AssetField>

            <AssetField label="Policy / Warranty No">
              <input value={form.policyNumber} onChange={(e) => setForm({ ...form, policyNumber: e.target.value })} placeholder="POL-2026-001" className={assetInputCls} />
            </AssetField>

            <AssetField label="Coverage Amount (৳)">
              <input type="number" min="0" step="0.01" value={form.coverageAmount} onChange={(e) => setForm({ ...form, coverageAmount: e.target.value })} className={assetInputCls} />
            </AssetField>

            <AssetField label="Premium Amount (৳)">
              <input type="number" min="0" step="0.01" value={form.premiumAmount} onChange={(e) => setForm({ ...form, premiumAmount: e.target.value })} className={assetInputCls} />
            </AssetField>

            <AssetField label="Start Date" required>
              <input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} className={assetInputCls} />
            </AssetField>

            <AssetField label="Expiry Date" required>
              <input type="date" value={form.expiryDate} onChange={(e) => setForm({ ...form, expiryDate: e.target.value })} className={assetInputCls} />
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Warranty & Insurance Policies" noPadding>
          <AssetDataTable columns={embeddedColumns} rows={list} loading={records.loading} emptyText="No warranty or insurance policies registered yet." />
        </AssetSectionCard>
      </AssetPageShell>
    );
  }

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-3 text-ink">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[15px] font-bold text-ink">Warranty &amp; Insurance Register</h1>
          <p className="text-[11px] text-ink-muted">Centralized warranty certificates, insurance policies, claims &amp; 7/15/30/60-day expiry tracking</p>
        </div>
        <div className="flex items-center gap-2">
          <select value={filterType} onChange={(e) => setFilterType(e.target.value)} className="h-8 rounded-md border border-line bg-surface px-2.5 text-xs text-ink">
            <option value="">All Records</option>
            <option value="WARRANTY">Warranties Only</option>
            <option value="INSURANCE">Insurance Policies Only</option>
          </select>
          <button
            type="button"
            onClick={() => setViewMode("create")}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700 shadow-2xs"
          >
            <Plus className="size-3.5" /> Add Record
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border border-line/80 bg-surface shadow-2xs">
        <div className="overflow-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-left text-[11.5px] font-semibold">
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2">Asset</th>
                <th className="px-3 py-2">Provider &amp; Policy No</th>
                <th className="px-3 py-2 text-right">Coverage</th>
                <th className="px-3 py-2 text-right">Premium</th>
                <th className="px-3 py-2">Start – Expiry</th>
                <th className="px-3 py-2">Expiry Alert</th>
                <th className="px-3 py-2">Claim Status</th>
                <th className="px-3 py-2 text-center">Action</th>
              </tr>
            </thead>
            <tbody>
              {records.loading ? (
                <tr><td colSpan={9} className="py-10 text-center"><Spinner label="Loading records..." /></td></tr>
              ) : !list.length ? (
                <tr><td colSpan={9} className="py-10 text-center text-ink-faint">No warranty or insurance policies registered yet.</td></tr>
              ) : (
                list.map((w) => {
                  const left = daysLeft(w.expiryDate);
                  return (
                    <tr key={w.id} className="border-b border-line/60 hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                      <td className="px-3 py-2">
                        <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold ${w.recordType === "INSURANCE" ? "bg-indigo-100 text-indigo-700" : "bg-teal-100 text-teal-700"}`}>
                          {w.recordType}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <Link href={assetPaths.assetDetail(w.assetId)} className="font-mono font-semibold text-blue-700 dark:text-blue-400 hover:underline">
                          {w.assetTag}
                        </Link>
                        <div className="text-[11px] text-ink-muted">{w.assetName}</div>
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-semibold">{w.provider}</div>
                        <div className="text-[11px] text-ink-muted">{w.policyNumber || "—"}</div>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtBdt(w.coverageAmount)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtBdt(w.premiumAmount)}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{w.startDate} → {w.expiryDate}</td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold ${
                          left < 0 ? "bg-rose-100 text-rose-700" :
                          left <= 30 ? "bg-amber-100 text-amber-800" :
                          left <= 60 ? "bg-blue-100 text-blue-700" : "bg-emerald-100 text-emerald-700"
                        }`}>
                          {left < 0 ? "Expired" : `${left} days left`}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <select
                          value={w.claimStatus}
                          onChange={(e) => updateClaim(w.id, e.target.value)}
                          className="h-7 rounded border border-line bg-surface px-2 text-[11px] font-semibold"
                        >
                          <option value="NONE">No Claim</option>
                          <option value="CLAIMED">Claim Submitted</option>
                          <option value="APPROVED">Claim Approved</option>
                          <option value="SETTLED">Claim Settled</option>
                          <option value="REJECTED">Claim Rejected</option>
                        </select>
                      </td>
                      <td className="px-2 py-2 text-center whitespace-nowrap">
                        <AssetRowActions>
                          <AssetIconAction icon={<Eye />} label={`View policy of ${w.assetTag}`} tone="primary" onClick={() => view(w)} />
                          <AssetPrintButton label={`Print policy of ${w.assetTag}`} onClick={() => printPolicy(w)} />
                          <AssetAttachmentsButton entityType="WARRANTY" entityId={w.id} label={`${w.assetTag} ${w.recordType.toLowerCase()}`} />
                          <AssetIconAction
                            icon={<Ban />}
                            label={w.status === "ACTIVE" ? "Cancel policy" : `Policy is ${w.status.toLowerCase()}`}
                            tone="danger"
                            disabled={w.status !== "ACTIVE"}
                            onClick={() => setCancelling(w)}
                          />
                        </AssetRowActions>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
      <AssetDetailModal spec={viewSpec} onClose={() => setViewSpec(null)} />
      <AssetPrintModal spec={printSpec} onClose={() => setPrintSpec(null)} />
      <AssetConfirm
        open={!!cancelling}
        question={`Cancel the ${cancelling?.recordType.toLowerCase() ?? "policy"} of ${cancelling?.assetTag ?? ""}?`}
        detail="A cancelled policy stays on record but no longer counts as cover."
        onNo={() => setCancelling(null)}
        onYes={async () => {
          if (!cancelling) return;
          try {
            await assetsApi.updateWarrantyInsurance({ id: cancelling.id, status: "CANCELLED" });
            toast.success("Policy cancelled");
            setCancelling(null);
            records.reload();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Cancel failed");
          }
        }}
      />
    </div>
  );
}
