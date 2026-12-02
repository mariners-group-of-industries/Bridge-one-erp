"use client";

import { useState } from "react";
import Link from "next/link";
import { CheckCircle2, Eye, Plus, XCircle } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetPaths } from "@/features/assets/paths";
import { assetsApi } from "@/features/assets/services/assets.api";
import { fmtBdt, type AssetValuationDto } from "@/features/assets/types";
import {
  AssetDataTable,
  AssetField,
  AssetFormHeader,
  AssetPageShell,
  AssetSectionCard,
  AssetApprovalStage,
  AssetStatusPill,
  assetInputCls,
  assetReadonlyCls,
  assetSelectCls,
  useUrlPrefill,
  type AssetTableColumn,
} from "@/features/assets/components/AssetErpUi";
import { AssetPrintButton, AssetPrintModal, fmtDate, type AssetPrintSpec } from "@/features/assets/components/AssetDocs";
import { AssetDetailModal, AssetIconAction, AssetRowActions, type DetailSpec } from "@/features/assets/components/AssetRowKit";

const emptyForm = () => ({
  assetId: "",
  valuationType: "REVALUATION",
  valuationDate: new Date().toISOString().slice(0, 10),
  newValue: "",
  valuerName: "",
  reportReference: "",
  remarks: "",
});

export default function AssetRevaluationPage() {
  const [viewMode, setViewMode] = useState<"list" | "create">("list");
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [viewSpec, setViewSpec] = useState<DetailSpec | null>(null);
  const [printSpec, setPrintSpec] = useState<AssetPrintSpec | null>(null);

  const openView = (v: AssetValuationDto) =>
    setViewSpec({
      title: `Asset ${v.valuationType === "IMPAIRMENT" ? "Impairment" : "Revaluation"} — ${v.valuationNo}`,
      info: [
        ["Valuation No", v.valuationNo],
        ["Type", v.valuationType],
        ["Status", v.status.replace(/_/g, " ")],
        ["Asset Tag", v.assetTag],
        ["Asset Name", v.assetName],
        ["Valuation Date", fmtDate(v.valuationDate)],
        ["Previous NBV", fmtBdt(v.previousNbv)],
        ["New Value", fmtBdt(v.newValue)],
        ["Adjustment", `${v.adjustmentAmount >= 0 ? "+" : ""}${fmtBdt(v.adjustmentAmount)}`],
        ["Valuer Name", v.valuerName],
        ["Report Reference", v.reportReference],
        ["GL Voucher Ref", v.journalVoucherRef],
        ["Approved By", v.approvedBy],
        ["Remarks", v.remarks],
      ],
      footer: (
        <div className="flex justify-end">
          <Link href={assetPaths.assetDetail(v.assetId)} className="text-xs font-semibold text-blue-600 hover:underline">
            Open Asset Profile →
          </Link>
        </div>
      ),
    });

  const printValuation = (v: AssetValuationDto) =>
    setPrintSpec({
      title: `Asset ${v.valuationType === "IMPAIRMENT" ? "Impairment" : "Revaluation"} Voucher`,
      metaLeft: [
        ["Valuation No", v.valuationNo],
        ["Asset", `${v.assetTag} — ${v.assetName}`],
        ["Valuer", v.valuerName ?? ""],
      ],
      metaRight: [
        ["Date", fmtDate(v.valuationDate)],
        ["Status", v.status.replace(/_/g, " ")],
        ["Report Ref", v.reportReference ?? ""],
      ],
      columns: [
        { header: "Particulars" },
        { header: "Amount", align: "right", widthClass: "w-36" },
      ],
      rows: [
        ["Previous Net Book Value (NBV)", fmtBdt(v.previousNbv)],
        ["Revalued / Recoverable Value", fmtBdt(v.newValue)],
      ],
      totalRows: [["Net Adjustment", `${v.adjustmentAmount >= 0 ? "+" : ""}${fmtBdt(v.adjustmentAmount)}`]],
      signatures: [
        { roleLabel: "Prepared By" },
        { roleLabel: "Valuer / Reviewer", name: v.valuerName ?? "" },
        { roleLabel: "Approved By", name: v.approvedBy ?? "" },
      ],
    });

  useUrlPrefill((sp) => {
    if (sp.get("create") === "1") {
      setViewMode("create");
      const assetId = sp.get("assetId") ?? "";
      if (assetId) setForm((f) => ({ ...f, assetId }));
    }
  });

  const assets = useResource("asset-val-assets", () => assetsApi.listAssets({ lifecycleStatus: "ACTIVE" }));
  const valuations = useResource("asset-valuations-list", () => assetsApi.listValuations());

  const selectedAsset = (assets.data ?? []).find((a) => a.id === form.assetId);
  const prevNbv = selectedAsset?.netBookValue ?? 0;
  const diff = (Number(form.newValue) || 0) - prevNbv;

  const submit = async (keepOpen: boolean) => {
    if (!form.assetId || form.newValue === "") {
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
      setForm(emptyForm());
      valuations.reload();
      if (!keepOpen) setViewMode("list");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to submit valuation");
    } finally {
      setSaving(false);
    }
  };

  const updateStatus = async (id: string, status: string) => {
    try {
      const res = await assetsApi.updateValuation({ id, status });
      toast.success(res.final === false && res.approvalNote ? res.approvalNote : status === "POSTED" ? "Valuation posted & Asset NBV updated!" : "Valuation rejected");
      valuations.reload();
      assets.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Action failed");
    }
  };

  const list = valuations.data ?? [];

  const embeddedColumns: AssetTableColumn<AssetValuationDto>[] = [
    { key: "no", header: "Val No", render: (v) => <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">{v.valuationNo}</span> },
    {
      key: "asset",
      header: "Asset",
      render: (v) => (
        <div>
          <Link href={assetPaths.assetDetail(v.assetId)} className="font-mono font-semibold text-blue-700 dark:text-blue-400 hover:underline">{v.assetTag}</Link>
          <div className="text-[11px] text-ink-muted">{v.assetName}</div>
        </div>
      ),
    },
    { key: "type", header: "Type", render: (v) => v.valuationType },
    { key: "date", header: "Date", render: (v) => v.valuationDate },
    { key: "prev", header: "Previous NBV", align: "right", render: (v) => <span className="tabular-nums">{fmtBdt(v.previousNbv)}</span> },
    { key: "new", header: "New Value", align: "right", render: (v) => <span className="font-semibold tabular-nums">{fmtBdt(v.newValue)}</span> },
    {
      key: "adj",
      header: "Adjustment",
      align: "right",
      render: (v) => (
        <span className={`font-bold tabular-nums ${v.adjustmentAmount >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
          {v.adjustmentAmount >= 0 ? "+" : ""}{fmtBdt(v.adjustmentAmount)}
        </span>
      ),
    },
    { key: "status", header: "Status", render: (v) => <><AssetStatusPill status={v.status} /><AssetApprovalStage status={v.status} stage={v.currentStage} /></> },
  ];

  if (viewMode === "create") {
    return (
      <AssetPageShell>
        <AssetFormHeader
          title="Record Revaluation / Impairment"
          onBack={() => setViewMode("list")}
          onSave={() => submit(false)}
          onSaveAndNew={() => submit(true)}
          saving={saving}
        />

        <AssetSectionCard title="Valuation & Appraisal Details">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <AssetField label="Active Asset" required className="sm:col-span-2">
              <select value={form.assetId} onChange={(e) => setForm({ ...form, assetId: e.target.value })} className={assetSelectCls}>
                <option value="">Select Asset</option>
                {(assets.data ?? []).map((a) => (
                  <option key={a.id} value={a.id}>{a.assetTag} — {a.assetName} (NBV: {fmtBdt(a.netBookValue)})</option>
                ))}
              </select>
            </AssetField>

            <AssetField label="Valuation Type">
              <select value={form.valuationType} onChange={(e) => setForm({ ...form, valuationType: e.target.value })} className={assetSelectCls}>
                <option value="REVALUATION">Revaluation</option>
                <option value="IMPAIRMENT">Impairment</option>
              </select>
            </AssetField>

            <AssetField label="Valuation Date" required>
              <input type="date" value={form.valuationDate} onChange={(e) => setForm({ ...form, valuationDate: e.target.value })} className={assetInputCls} />
            </AssetField>

            <AssetField label="Current Book Value (NBV)">
              <input readOnly value={selectedAsset ? fmtBdt(prevNbv) : "—"} className={assetReadonlyCls} />
            </AssetField>

            <AssetField label="New Fair / Recoverable Value (৳)" required>
              <input type="number" min="0" step="0.01" value={form.newValue} onChange={(e) => setForm({ ...form, newValue: e.target.value })} placeholder="0.00" className={assetInputCls} />
            </AssetField>

            <AssetField label="Estimated Adjustment">
              <input readOnly value={selectedAsset && form.newValue !== "" ? `${diff >= 0 ? "+" : ""}${fmtBdt(diff)}` : "—"} className={assetReadonlyCls} />
            </AssetField>

            <AssetField label="Valuer / Appraiser Name">
              <input value={form.valuerName} onChange={(e) => setForm({ ...form, valuerName: e.target.value })} placeholder="Certified Valuer" className={assetInputCls} />
            </AssetField>

            <AssetField label="Report Reference">
              <input value={form.reportReference} onChange={(e) => setForm({ ...form, reportReference: e.target.value })} placeholder="Appraisal Ref No" className={assetInputCls} />
            </AssetField>

            <AssetField label="Basis / Remarks" className="sm:col-span-2 lg:col-span-3">
              <input value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} placeholder="Basis of valuation or impairment evidence..." className={assetInputCls} />
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Revaluation & Impairment History" noPadding>
          <AssetDataTable columns={embeddedColumns} rows={list} loading={valuations.loading} emptyText="No revaluation or impairment records yet." />
        </AssetSectionCard>
      </AssetPageShell>
    );
  }

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-3 text-ink">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[15px] font-bold text-ink">Revaluation &amp; Impairment</h1>
          <p className="text-[11px] text-ink-muted">Adjust asset carrying values for fair-value revaluations or recoverable-value impairments</p>
        </div>
        <button
          type="button"
          onClick={() => setViewMode("create")}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700 shadow-2xs"
        >
          <Plus className="size-3.5" /> New Valuation
        </button>
      </div>

      <div className="overflow-hidden rounded-lg border border-line/80 bg-surface shadow-2xs">
        <div className="overflow-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-left text-[11.5px] font-semibold">
                <th className="px-3 py-2">Val No</th>
                <th className="px-3 py-2">Asset</th>
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2 text-right">Previous NBV</th>
                <th className="px-3 py-2 text-right">New Value</th>
                <th className="px-3 py-2 text-right">Adjustment</th>
                <th className="px-3 py-2">Status / JV</th>
                <th className="px-3 py-2 text-center">Action</th>
              </tr>
            </thead>
            <tbody>
              {valuations.loading ? (
                <tr><td colSpan={9} className="py-10 text-center"><Spinner label="Loading valuations..." /></td></tr>
              ) : !list.length ? (
                <tr><td colSpan={9} className="py-10 text-center text-ink-faint">No revaluation or impairment records yet.</td></tr>
              ) : (
                list.map((v) => (
                  <tr key={v.id} className="border-b border-line/60 hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                    <td className="px-3 py-2 font-mono font-semibold text-blue-700 dark:text-blue-400">{v.valuationNo}</td>
                    <td className="px-3 py-2">
                      <Link href={assetPaths.assetDetail(v.assetId)} className="font-mono font-semibold text-blue-700 dark:text-blue-400 hover:underline">
                        {v.assetTag}
                      </Link>
                      <div className="text-[11px] text-ink-muted">{v.assetName}</div>
                    </td>
                    <td className="px-3 py-2">
                      <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold ${v.valuationType === "IMPAIRMENT" ? "bg-rose-100 text-rose-700" : "bg-indigo-100 text-indigo-700"}`}>
                        {v.valuationType}
                      </span>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">{v.valuationDate}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtBdt(v.previousNbv)}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">{fmtBdt(v.newValue)}</td>
                    <td className={`px-3 py-2 text-right font-bold tabular-nums ${v.adjustmentAmount >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                      {v.adjustmentAmount >= 0 ? "+" : ""}{fmtBdt(v.adjustmentAmount)}
                    </td>
                    <td className="px-3 py-2">
                      <AssetStatusPill status={v.status} /><AssetApprovalStage status={v.status} stage={v.currentStage} />
                      {v.journalVoucherRef && <div className="mt-0.5 font-mono text-[10.5px] text-ink-muted">{v.journalVoucherRef}</div>}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <AssetRowActions>
                        <AssetIconAction icon={<Eye />} label={`View ${v.valuationNo}`} tone="primary" onClick={() => openView(v)} />
                        <AssetPrintButton onClick={() => printValuation(v)} label={`Print ${v.valuationNo}`} />
                        {v.status === "PENDING_APPROVAL" && (
                          <>
                            <AssetIconAction icon={<CheckCircle2 />} label={`Approve & Post ${v.valuationNo}`} tone="success" onClick={() => updateStatus(v.id, "POSTED")} />
                            <AssetIconAction icon={<XCircle />} label={`Reject ${v.valuationNo}`} tone="danger" onClick={() => updateStatus(v.id, "REJECTED")} />
                          </>
                        )}
                      </AssetRowActions>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      <AssetDetailModal spec={viewSpec} onClose={() => setViewSpec(null)} />
      <AssetPrintModal spec={printSpec} onClose={() => setPrintSpec(null)} />
    </div>
  );
}
