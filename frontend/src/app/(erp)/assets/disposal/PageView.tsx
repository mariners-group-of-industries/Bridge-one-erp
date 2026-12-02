"use client";

import { useState } from "react";
import Link from "next/link";
import { CheckCircle2, Eye, Plus, XCircle } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetPaths } from "@/features/assets/paths";
import { assetsApi } from "@/features/assets/services/assets.api";
import { DISPOSAL_METHODS, fmtBdt, type AssetDisposalDto } from "@/features/assets/types";
import { AssetAttachmentsButton } from "@/features/assets/components/AssetAttachments";
import { AssetPrintButton, AssetPrintModal, fmtDate, type AssetPrintSpec } from "@/features/assets/components/AssetDocs";
import { AssetDetailModal, AssetIconAction, AssetRowActions, type DetailSpec } from "@/features/assets/components/AssetRowKit";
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

const emptyForm = () => ({
  assetId: "",
  disposalMethod: "SALE",
  disposalDate: new Date().toISOString().slice(0, 10),
  buyerName: "",
  saleProceeds: "0",
  disposalExpenses: "0",
  disposalReason: "",
});

export default function AssetDisposalPage() {
  const [viewMode, setViewMode] = useState<"list" | "create">("list");
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [viewSpec, setViewSpec] = useState<DetailSpec | null>(null);

  const openView = (d: AssetDisposalDto) =>
    setViewSpec({
      title: `Asset Disposal — ${d.disposalNo}`,
      info: [
        ["Disposal No", d.disposalNo],
        ["Status", d.status.replace(/_/g, " ")],
        ["Asset Tag", d.assetTag],
        ["Asset Name", d.assetName],
        ["Disposal Method", d.disposalMethod.replace(/_/g, " ")],
        ["Disposal Date", fmtDate(d.disposalDate)],
        ["Buyer / Recipient", d.buyerName],
        ["Net Book Value", fmtBdt(d.netBookValue)],
        ["Sale Proceeds", fmtBdt(d.saleProceeds)],
        ["Disposal Expenses", fmtBdt(d.disposalExpenses)],
        ["Gain / (Loss)", d.gainOrLoss >= 0 ? `+${fmtBdt(d.gainOrLoss)}` : `(${fmtBdt(Math.abs(d.gainOrLoss))})`],
        ["GL Voucher Ref", d.journalVoucherRef],
        ["Approved By", d.approvedBy],
        ["Reason", d.disposalReason],
      ],
      footer: (
        <div className="flex justify-end">
          <Link href={assetPaths.assetDetail(d.assetId)} className="text-xs font-semibold text-blue-600 hover:underline">
            Open Asset Profile →
          </Link>
        </div>
      ),
    });

  useUrlPrefill((sp) => {
    if (sp.get("create") === "1") {
      setViewMode("create");
      const assetId = sp.get("assetId") ?? "";
      if (assetId) setForm((f) => ({ ...f, assetId }));
    }
  });

  const assets = useResource("asset-disp-assets", () => assetsApi.listAssets({ lifecycleStatus: "ACTIVE" }));
  const disposals = useResource("asset-disposals-list", () => assetsApi.listDisposals());

  const selectedAsset = (assets.data ?? []).find((a) => a.id === form.assetId);
  const nbv = selectedAsset?.netBookValue ?? 0;
  const gainOrLoss = (Number(form.saleProceeds) || 0) - (Number(form.disposalExpenses) || 0) - nbv;

  const submit = async (keepOpen: boolean) => {
    if (!form.assetId || !form.disposalReason.trim()) {
      toast.error("Select an asset and enter the Disposal Reason.");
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
      setForm(emptyForm());
      disposals.reload();
      assets.reload();
      if (!keepOpen) setViewMode("list");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to submit disposal");
    } finally {
      setSaving(false);
    }
  };

  const [printSpec, setPrintSpec] = useState<AssetPrintSpec | null>(null);
  /** Disposal voucher: book value, proceeds, gain or loss and the approval trail. */
  const printDisposal = (d: AssetDisposalDto) =>
    setPrintSpec({
      title: "Asset Disposal Voucher",
      metaLeft: [
        ["Disposal No", d.disposalNo],
        ["Disposal Date", fmtDate(d.disposalDate)],
        ["Asset", `${d.assetTag} — ${d.assetName}`],
        ["Method", d.disposalMethod.replace(/_/g, " ")],
      ],
      metaRight: [
        ["Buyer", d.buyerName ?? ""],
        ["Status", d.status.replace(/_/g, " ")],
        ["Approved By", d.approvedBy ?? ""],
        ["Reason", d.disposalReason ?? ""],
      ],
      columns: [{ header: "Particulars" }, { header: "Amount (৳)", align: "right" }],
      rows: [
        ["Net book value at disposal", fmtBdt(d.netBookValue)],
        ["Sale proceeds", fmtBdt(d.saleProceeds)],
        ["Disposal expenses", fmtBdt(d.disposalExpenses)],
      ],
      totalRows: [[d.gainOrLoss >= 0 ? "Gain on disposal" : "Loss on disposal", fmtBdt(Math.abs(d.gainOrLoss))]],
      signatures: [{ roleLabel: "Prepared By" }, { roleLabel: "Approved By", name: d.approvedBy ?? "" }, { roleLabel: "Received By (Buyer)", name: d.buyerName ?? "" }],
    });

  const updateStatus = async (id: string, status: string) => {
    try {
      const res = await assetsApi.updateDisposal({ id, status });
      toast.success(res.final === false && res.approvalNote ? res.approvalNote : status === "APPROVED" ? "Disposal approved, JV posted & Asset retired!" : "Disposal request rejected");
      disposals.reload();
      assets.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Action failed");
    }
  };

  const list = disposals.data ?? [];

  const embeddedColumns: AssetTableColumn<AssetDisposalDto>[] = [
    { key: "no", header: "Disposal No", render: (d) => <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">{d.disposalNo}</span> },
    {
      key: "asset",
      header: "Asset",
      render: (d) => (
        <div>
          <Link href={assetPaths.assetDetail(d.assetId)} className="font-mono font-semibold text-blue-700 dark:text-blue-400 hover:underline">{d.assetTag}</Link>
          <div className="text-[11px] text-ink-muted">{d.assetName}</div>
        </div>
      ),
    },
    { key: "method", header: "Method", render: (d) => d.disposalMethod.replace(/_/g, " ") },
    { key: "date", header: "Date", render: (d) => d.disposalDate },
    { key: "nbv", header: "Book Value", align: "right", render: (d) => <span className="tabular-nums">{fmtBdt(d.netBookValue)}</span> },
    { key: "proceeds", header: "Proceeds", align: "right", render: (d) => <span className="tabular-nums">{fmtBdt(d.saleProceeds)}</span> },
    {
      key: "gl",
      header: "Gain / (Loss)",
      align: "right",
      render: (d) => (
        <span className={`font-bold tabular-nums ${d.gainOrLoss >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
          {d.gainOrLoss >= 0 ? `+${fmtBdt(d.gainOrLoss)}` : `(${fmtBdt(Math.abs(d.gainOrLoss))})`}
        </span>
      ),
    },
    { key: "status", header: "Status", render: (d) => <><AssetStatusPill status={d.status} /><AssetApprovalStage status={d.status} stage={d.currentStage} /></> },
  ];

  if (viewMode === "create") {
    return (
      <AssetPageShell>
        <AssetFormHeader
          title="Request Asset Disposal / Retirement"
          onBack={() => setViewMode("list")}
          onSave={() => submit(false)}
          onSaveAndNew={() => submit(true)}
          saving={saving}
        />

        <AssetSectionCard title="Disposal & Financial Impact Details">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <AssetField label="Active Asset" required className="sm:col-span-2">
              <select value={form.assetId} onChange={(e) => setForm({ ...form, assetId: e.target.value })} className={assetSelectCls}>
                <option value="">Select Asset</option>
                {(assets.data ?? []).map((a) => (
                  <option key={a.id} value={a.id}>{a.assetTag} — {a.assetName} (NBV: {fmtBdt(a.netBookValue)})</option>
                ))}
              </select>
            </AssetField>

            <AssetField label="Disposal Method">
              <select value={form.disposalMethod} onChange={(e) => setForm({ ...form, disposalMethod: e.target.value })} className={assetSelectCls}>
                {DISPOSAL_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
              </select>
            </AssetField>

            <AssetField label="Disposal Date" required>
              <input type="date" value={form.disposalDate} onChange={(e) => setForm({ ...form, disposalDate: e.target.value })} className={assetInputCls} />
            </AssetField>

            <AssetField label="Current Book Value (NBV)">
              <input readOnly value={selectedAsset ? fmtBdt(nbv) : "—"} className={assetReadonlyCls} />
            </AssetField>

            <AssetField label="Sale Proceeds (৳)">
              <input type="number" min="0" step="0.01" value={form.saleProceeds} onChange={(e) => setForm({ ...form, saleProceeds: e.target.value })} className={assetInputCls} />
            </AssetField>

            <AssetField label="Disposal Expenses (৳)">
              <input type="number" min="0" step="0.01" value={form.disposalExpenses} onChange={(e) => setForm({ ...form, disposalExpenses: e.target.value })} className={assetInputCls} />
            </AssetField>

            <AssetField label={`Estimated ${gainOrLoss >= 0 ? "Gain" : "Loss"}`}>
              <input readOnly value={selectedAsset ? `${gainOrLoss >= 0 ? "+" : "-"}${fmtBdt(Math.abs(gainOrLoss))}` : "—"} className={assetReadonlyCls} />
            </AssetField>

            <AssetField label="Buyer / Recipient">
              <input value={form.buyerName} onChange={(e) => setForm({ ...form, buyerName: e.target.value })} placeholder="Buyer or organization name" className={assetInputCls} />
            </AssetField>

            <AssetField label="Disposal Reason" required className="sm:col-span-2 lg:col-span-3">
              <input value={form.disposalReason} onChange={(e) => setForm({ ...form, disposalReason: e.target.value })} placeholder="End of useful life, damaged beyond repair, upgraded..." className={assetInputCls} />
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Asset Disposals & Retirements" noPadding>
          <AssetDataTable columns={embeddedColumns} rows={list} loading={disposals.loading} emptyText="No asset disposal requests yet." />
        </AssetSectionCard>
      </AssetPageShell>
    );
  }

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-3 text-ink">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[15px] font-bold text-ink">Asset Disposal &amp; Retirement</h1>
          <p className="text-[11px] text-ink-muted">Sale, scrap, donation, or write-off with automatic Gain/Loss calculation (records are never deleted)</p>
        </div>
        <button
          type="button"
          onClick={() => setViewMode("create")}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700 shadow-2xs"
        >
          <Plus className="size-3.5" /> New Disposal Request
        </button>
      </div>

      <div className="overflow-hidden rounded-lg border border-line/80 bg-surface shadow-2xs">
        <div className="overflow-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-left text-[11.5px] font-semibold">
                <th className="px-3 py-2">Disposal No</th>
                <th className="px-3 py-2">Asset</th>
                <th className="px-3 py-2">Method</th>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2 text-right">Book Value</th>
                <th className="px-3 py-2 text-right">Sale Proceeds</th>
                <th className="px-3 py-2 text-right">Gain / (Loss)</th>
                <th className="px-3 py-2">Status / JV</th>
                <th className="px-3 py-2 text-center">Action</th>
              </tr>
            </thead>
            <tbody>
              {disposals.loading ? (
                <tr><td colSpan={9} className="py-10 text-center"><Spinner label="Loading disposals..." /></td></tr>
              ) : !list.length ? (
                <tr><td colSpan={9} className="py-10 text-center text-ink-faint">No asset disposal requests yet.</td></tr>
              ) : (
                list.map((d) => (
                  <tr key={d.id} className="border-b border-line/60 hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                    <td className="px-3 py-2 font-mono font-semibold text-blue-700 dark:text-blue-400">{d.disposalNo}</td>
                    <td className="px-3 py-2">
                      <Link href={assetPaths.assetDetail(d.assetId)} className="font-mono font-semibold text-blue-700 dark:text-blue-400 hover:underline">
                        {d.assetTag}
                      </Link>
                      <div className="text-[11px] text-ink-muted">{d.assetName}</div>
                    </td>
                    <td className="px-3 py-2">{d.disposalMethod.replace(/_/g, " ")}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{d.disposalDate}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtBdt(d.netBookValue)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtBdt(d.saleProceeds)}</td>
                    <td className={`px-3 py-2 text-right font-bold tabular-nums ${d.gainOrLoss >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                      {d.gainOrLoss >= 0 ? `+${fmtBdt(d.gainOrLoss)}` : `(${fmtBdt(Math.abs(d.gainOrLoss))})`}
                    </td>
                    <td className="px-3 py-2">
                      <AssetStatusPill status={d.status} /><AssetApprovalStage status={d.status} stage={d.currentStage} />
                      {d.journalVoucherRef && <div className="mt-0.5 font-mono text-[10.5px] text-ink-muted">{d.journalVoucherRef}</div>}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <AssetRowActions>
                        <AssetIconAction icon={<Eye />} label={`View ${d.disposalNo}`} tone="primary" onClick={() => openView(d)} />
                        <AssetPrintButton onClick={() => printDisposal(d)} label={`Print ${d.disposalNo}`} />
                        <AssetAttachmentsButton entityType="DISPOSAL" entityId={d.id} label={d.disposalNo} />
                        {d.status === "PENDING_APPROVAL" && (
                          <>
                            <AssetIconAction icon={<CheckCircle2 />} label={`Approve ${d.disposalNo}`} tone="success" onClick={() => updateStatus(d.id, "APPROVED")} />
                            <AssetIconAction icon={<XCircle />} label={`Reject ${d.disposalNo}`} tone="danger" onClick={() => updateStatus(d.id, "REJECTED")} />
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
