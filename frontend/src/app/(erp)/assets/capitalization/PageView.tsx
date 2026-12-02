"use client";

import { useState } from "react";
import Link from "next/link";
import { CheckCircle2, Eye, Plus, XCircle } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetPaths } from "@/features/assets/paths";
import { assetsApi } from "@/features/assets/services/assets.api";
import { fmtBdt, type AssetCapitalizationDto } from "@/features/assets/types";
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
  const [viewMode, setViewMode] = useState<"list" | "create">("list");
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [viewSpec, setViewSpec] = useState<DetailSpec | null>(null);
  const [printSpec, setPrintSpec] = useState<AssetPrintSpec | null>(null);

  const openView = (c: AssetCapitalizationDto) =>
    setViewSpec({
      title: `Asset Capitalization — ${c.capitalizationNo}`,
      info: [
        ["Capitalization No", c.capitalizationNo],
        ["Status", c.status.replace(/_/g, " ")],
        ["Asset Tag", c.assetTag],
        ["Asset Name", c.assetName],
        ["Capitalization Date", fmtDate(c.capitalizationDate)],
        ["Available For Use", fmtDate(c.availableForUseDate)],
        ["CWIP Transfer", c.isCwip ? "Yes" : "No"],
        ["Acquisition Cost", fmtBdt(c.acquisitionCost)],
        ["Additional Costs", fmtBdt(c.additionalCosts)],
        ["Total Capitalized Value", fmtBdt(c.capitalizedValue)],
        ["GL Asset Account (Dr)", c.glAssetAccount],
        ["GL Clearing Account (Cr)", c.glClearingAccount],
        ["GL Voucher Ref", c.journalVoucherRef],
        ["Approved By", c.approvedBy],
        ["Remarks", c.remarks],
      ],
      footer: (
        <div className="flex justify-end">
          <Link href={assetPaths.assetDetail(c.assetId)} className="text-xs font-semibold text-blue-600 hover:underline">
            Open Asset Profile →
          </Link>
        </div>
      ),
    });

  const printCap = (c: AssetCapitalizationDto) =>
    setPrintSpec({
      title: "Asset Capitalization Voucher",
      metaLeft: [
        ["Capitalization No", c.capitalizationNo],
        ["Asset", `${c.assetTag} — ${c.assetName}`],
        ["GL Asset (Dr)", c.glAssetAccount ?? "—"],
      ],
      metaRight: [
        ["Date", fmtDate(c.capitalizationDate)],
        ["Status", c.status.replace(/_/g, " ")],
        ["GL Clearing (Cr)", c.glClearingAccount ?? "—"],
      ],
      columns: [
        { header: "Particulars" },
        { header: "Amount", align: "right", widthClass: "w-36" },
      ],
      rows: [
        ["Acquisition Cost", fmtBdt(c.acquisitionCost)],
        ["Additional Installation / Freight Costs", fmtBdt(c.additionalCosts)],
      ],
      totalRows: [["Total Capitalized Value", fmtBdt(c.capitalizedValue)]],
      signatures: [
        { roleLabel: "Prepared By" },
        { roleLabel: "Accounts Review" },
        { roleLabel: "Approved By", name: c.approvedBy ?? "" },
      ],
    });

  useUrlPrefill((sp) => {
    if (sp.get("create") === "1") {
      setViewMode("create");
      const assetId = sp.get("assetId") ?? "";
      const cost = sp.get("cost") ?? "";
      if (assetId) setForm((f) => ({ ...f, assetId, acquisitionCost: cost || f.acquisitionCost }));
    }
  });

  const assets = useResource("asset-cap-assets", () => assetsApi.listAssets());
  const caps = useResource("asset-cap-list", () => assetsApi.listCapitalizations());

  const totalCapValue = (Number(form.acquisitionCost) || 0) + (Number(form.additionalCosts) || 0);

  const submit = async (keepOpen: boolean) => {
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
      setForm(emptyForm());
      caps.reload();
      if (!keepOpen) setViewMode("list");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create capitalization");
    } finally {
      setSaving(false);
    }
  };

  const updateStatus = async (id: string, status: string) => {
    try {
      const res = await assetsApi.updateCapitalization({ id, status });
      toast.success(res.final === false && res.approvalNote ? res.approvalNote : status === "POSTED" ? "Capitalization posted to GL & Asset updated!" : "Capitalization rejected");
      caps.reload();
      assets.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Action failed");
    }
  };

  const list = caps.data ?? [];

  const embeddedColumns: AssetTableColumn<AssetCapitalizationDto>[] = [
    { key: "no", header: "Cap No", render: (c) => <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">{c.capitalizationNo}</span> },
    {
      key: "asset",
      header: "Asset",
      render: (c) => (
        <div>
          <Link href={assetPaths.assetDetail(c.assetId)} className="font-mono font-semibold text-blue-700 dark:text-blue-400 hover:underline">{c.assetTag}</Link>
          <div className="text-[11px] text-ink-muted">{c.assetName}</div>
        </div>
      ),
    },
    { key: "date", header: "Cap Date", render: (c) => c.capitalizationDate },
    { key: "acq", header: "Acquisition Cost", align: "right", render: (c) => <span className="tabular-nums">{fmtBdt(c.acquisitionCost)}</span> },
    { key: "add", header: "Add. Costs", align: "right", render: (c) => <span className="tabular-nums">{fmtBdt(c.additionalCosts)}</span> },
    { key: "val", header: "Capitalized Value", align: "right", render: (c) => <span className="font-bold tabular-nums">{fmtBdt(c.capitalizedValue)}</span> },
    { key: "status", header: "Status", render: (c) => <><AssetStatusPill status={c.status} /><AssetApprovalStage status={c.status} stage={c.currentStage} /></> },
  ];

  if (viewMode === "create") {
    return (
      <AssetPageShell>
        <AssetFormHeader
          title="Capitalize Fixed Asset"
          onBack={() => setViewMode("list")}
          onSave={() => submit(false)}
          onSaveAndNew={() => submit(true)}
          saving={saving}
        />

        <AssetSectionCard title="Asset & Capitalization Dates">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <AssetField label="Asset" required className="sm:col-span-2">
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
                  <option key={a.id} value={a.id}>{a.assetTag} — {a.assetName} ({fmtBdt(a.purchaseCost)})</option>
                ))}
              </select>
            </AssetField>

            <AssetField label="Capitalization Date" required>
              <input type="date" value={form.capitalizationDate} onChange={(e) => setForm({ ...form, capitalizationDate: e.target.value })} className={assetInputCls} />
            </AssetField>

            <AssetField label="Available for Use Date">
              <input type="date" value={form.availableForUseDate} onChange={(e) => setForm({ ...form, availableForUseDate: e.target.value })} className={assetInputCls} />
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Costs & GL Account Mapping">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <AssetField label="Acquisition Cost (৳)">
              <input type="number" min="0" step="0.01" value={form.acquisitionCost} onChange={(e) => setForm({ ...form, acquisitionCost: e.target.value })} className={assetInputCls} />
            </AssetField>

            <AssetField label="Additional Costs (Freight/Install ৳)">
              <input type="number" min="0" step="0.01" value={form.additionalCosts} onChange={(e) => setForm({ ...form, additionalCosts: e.target.value })} className={assetInputCls} />
            </AssetField>

            <AssetField label="Total Capitalized Value">
              <input readOnly value={fmtBdt(totalCapValue)} className={assetReadonlyCls} />
            </AssetField>

            <AssetField label="Debit GL Account">
              <input value={form.glAssetAccount} onChange={(e) => setForm({ ...form, glAssetAccount: e.target.value })} className={assetInputCls} />
            </AssetField>

            <AssetField label="Credit GL Account">
              <input value={form.glClearingAccount} onChange={(e) => setForm({ ...form, glClearingAccount: e.target.value })} className={assetInputCls} />
            </AssetField>

            <AssetField label="Remarks" className="sm:col-span-2 lg:col-span-3">
              <input value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} placeholder="Capitalization notes or CWIP project reference..." className={assetInputCls} />
            </AssetField>

            <div className="sm:col-span-2 flex items-end pb-1.5">
              <label className="inline-flex items-center gap-2 text-xs text-ink cursor-pointer">
                <input type="checkbox" checked={form.isCwip} onChange={(e) => setForm({ ...form, isCwip: e.target.checked })} className="size-3.5 rounded" />
                <span>Capital Work in Progress (CWIP) project capitalization</span>
              </label>
            </div>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Capitalization Records" noPadding>
          <AssetDataTable columns={embeddedColumns} rows={list} loading={caps.loading} emptyText="No capitalization records yet." />
        </AssetSectionCard>
      </AssetPageShell>
    );
  }

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-3 text-ink">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[15px] font-bold text-ink">Asset Capitalization &amp; CWIP</h1>
          <p className="text-[11px] text-ink-muted">Recognize fixed assets, add installation/freight costs, map GL accounts &amp; post journal vouchers</p>
        </div>
        <button
          type="button"
          onClick={() => setViewMode("create")}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700 shadow-2xs"
        >
          <Plus className="size-3.5" /> New Capitalization
        </button>
      </div>

      <div className="overflow-hidden rounded-lg border border-line/80 bg-surface shadow-2xs">
        <div className="overflow-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-left text-[11.5px] font-semibold">
                <th className="px-3 py-2">Cap No</th>
                <th className="px-3 py-2">Asset</th>
                <th className="px-3 py-2">Cap Date</th>
                <th className="px-3 py-2 text-right">Acquisition Cost</th>
                <th className="px-3 py-2 text-right">Add. Costs</th>
                <th className="px-3 py-2 text-right">Capitalized Value</th>
                <th className="px-3 py-2">GL Mapping</th>
                <th className="px-3 py-2">Status / JV</th>
                <th className="px-3 py-2 text-center">Action</th>
              </tr>
            </thead>
            <tbody>
              {caps.loading ? (
                <tr><td colSpan={9} className="py-10 text-center"><Spinner label="Loading capitalizations..." /></td></tr>
              ) : !list.length ? (
                <tr><td colSpan={9} className="py-10 text-center text-ink-faint">No capitalization records yet.</td></tr>
              ) : (
                list.map((c) => (
                  <tr key={c.id} className="border-b border-line/60 hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                    <td className="px-3 py-2 font-mono font-semibold text-blue-700 dark:text-blue-400">
                      {c.capitalizationNo}
                      {c.isCwip && <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-800">CWIP</span>}
                    </td>
                    <td className="px-3 py-2">
                      <Link href={assetPaths.assetDetail(c.assetId)} className="font-mono font-semibold text-blue-700 dark:text-blue-400 hover:underline">
                        {c.assetTag}
                      </Link>
                      <div className="text-[11px] text-ink-muted">{c.assetName}</div>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">{c.capitalizationDate}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtBdt(c.acquisitionCost)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtBdt(c.additionalCosts)}</td>
                    <td className="px-3 py-2 text-right font-bold tabular-nums">{fmtBdt(c.capitalizedValue)}</td>
                    <td className="px-3 py-2 text-[11px] text-ink-muted">
                      <div>Dr: {c.glAssetAccount}</div>
                      <div>Cr: {c.glClearingAccount}</div>
                    </td>
                    <td className="px-3 py-2">
                      <AssetStatusPill status={c.status} /><AssetApprovalStage status={c.status} stage={c.currentStage} />
                      {c.journalVoucherRef && <div className="mt-0.5 font-mono text-[10.5px] text-ink-muted">{c.journalVoucherRef}</div>}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <AssetRowActions>
                        <AssetIconAction icon={<Eye />} label={`View ${c.capitalizationNo}`} tone="primary" onClick={() => openView(c)} />
                        <AssetPrintButton onClick={() => printCap(c)} label={`Print ${c.capitalizationNo}`} />
                        {c.status === "PENDING_APPROVAL" && (
                          <>
                            <AssetIconAction icon={<CheckCircle2 />} label={`Approve & Post ${c.capitalizationNo}`} tone="success" onClick={() => updateStatus(c.id, "POSTED")} />
                            <AssetIconAction icon={<XCircle />} label={`Reject ${c.capitalizationNo}`} tone="danger" onClick={() => updateStatus(c.id, "REJECTED")} />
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
