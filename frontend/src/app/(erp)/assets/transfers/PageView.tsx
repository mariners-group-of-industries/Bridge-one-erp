"use client";

import { useState } from "react";
import Link from "next/link";
import { CheckCircle2, Eye, Plus, XCircle } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetPaths } from "@/features/assets/paths";
import { assetsApi } from "@/features/assets/services/assets.api";
import { TRANSFER_TYPES, type AssetTransferDto } from "@/features/assets/types";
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
import { AssetMultiPicker } from "@/features/assets/components/AssetMultiPicker";
import { AssetPrintButton, AssetPrintModal, fmtDate, type AssetPrintSpec } from "@/features/assets/components/AssetDocs";
import { AssetDetailModal, AssetIconAction, AssetRowActions, type DetailSpec } from "@/features/assets/components/AssetRowKit";

const emptyForm = () => ({
  assetIds: [] as string[],
  transferType: "LOCATION_TO_LOCATION",
  toOfficeId: "",
  toLocationId: "",
  toEmployeeId: "",
  toEmployeeName: "",
  toDepartment: "",
  transferDate: new Date().toISOString().slice(0, 10),
  status: "IN_TRANSIT",
  reason: "",
});

export default function AssetTransfersPage() {
  const [viewMode, setViewMode] = useState<"list" | "create">("list");
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [viewSpec, setViewSpec] = useState<DetailSpec | null>(null);
  const [printSpec, setPrintSpec] = useState<AssetPrintSpec | null>(null);

  const openView = (t: AssetTransferDto) =>
    setViewSpec({
      title: `Asset Transfer — ${t.transferNo}`,
      info: [
        ["Transfer No", t.transferNo],
        ["Status", t.status.replace(/_/g, " ")],
        ["Asset Tag", t.assetTag],
        ["Asset Name", t.assetName],
        ["Transfer Type", t.transferType.replace(/_/g, " ")],
        ["From Location / Dept", [t.fromLocationName, t.fromDepartment].filter(Boolean).join(" · ")],
        ["From Employee", t.fromEmployeeName],
        ["To Location / Dept", [t.toLocationName, t.toDepartment].filter(Boolean).join(" · ")],
        ["To Employee", t.toEmployeeName],
        ["Transfer Date", fmtDate(t.transferDate)],
        ["Received Date", fmtDate(t.receivedDate)],
        ["Approved By", t.approvedBy],
        ["Received By", t.receivedBy],
        ["Reason", t.reason],
      ],
      footer: (
        <div className="flex justify-end">
          <Link href={assetPaths.assetDetail(t.assetId)} className="text-xs font-semibold text-blue-600 hover:underline">
            Open Asset Profile →
          </Link>
        </div>
      ),
    });

  const printTransfer = (t: AssetTransferDto) =>
    setPrintSpec({
      title: "Asset Transfer Challan",
      metaLeft: [
        ["Transfer No", t.transferNo],
        ["Transfer Type", t.transferType.replace(/_/g, " ")],
        ["From", t.fromEmployeeName || t.fromLocationName || t.fromDepartment || "—"],
      ],
      metaRight: [
        ["Transfer Date", fmtDate(t.transferDate)],
        ["Status", t.status.replace(/_/g, " ")],
        ["To", t.toEmployeeName || t.toLocationName || t.toDepartment || "—"],
      ],
      columns: [
        { header: "SL", align: "center", widthClass: "w-10" },
        { header: "Asset Tag" },
        { header: "Asset Name" },
        { header: "Reason / Remarks" },
      ],
      rows: [[1, t.assetTag ?? "", t.assetName ?? "", t.reason ?? ""]],
      signatures: [
        { roleLabel: "Issued By", name: t.createdBy ?? "" },
        { roleLabel: "Approved By", name: t.approvedBy ?? "" },
        { roleLabel: "Received By", name: t.receivedBy ?? t.toEmployeeName ?? "" },
      ],
    });

  useUrlPrefill((sp) => {
    if (sp.get("create") === "1") {
      setViewMode("create");
      const assetId = sp.get("assetId") ?? "";
      if (assetId) setForm((f) => ({ ...f, assetIds: [assetId] }));
    }
  });

  const masters = useResource("asset-masters", () => assetsApi.masters());
  const assets = useResource("asset-transfer-assets", () => assetsApi.listAssets());
  const transfers = useResource("asset-transfers-list", () => assetsApi.listTransfers());

  const transferableAssets = (assets.data ?? []).filter(
    (a) => a.lifecycleStatus !== "DISPOSED" && a.lifecycleStatus !== "WRITTEN_OFF" && a.allocationStatus !== "IN_TRANSIT"
  );
  // Current custody is shown for a single asset; with several, each row shows its own.
  const selectedAsset = form.assetIds.length === 1 ? (assets.data ?? []).find((a) => a.id === form.assetIds[0]) : undefined;
  const many = form.assetIds.length > 1;
  const destLocations = form.toOfficeId
    ? (masters.data?.locations ?? []).filter((l) => !l.officeId || l.officeId === form.toOfficeId)
    : masters.data?.locations ?? [];

  const submit = async (keepOpen: boolean) => {
    if (!form.assetIds.length) {
      toast.error("Add at least one asset to transfer.");
      return;
    }
    if (!form.toOfficeId && !form.toLocationId && !form.toEmployeeName.trim() && !form.toDepartment.trim()) {
      toast.error("Choose where the assets go: an office, location, employee or department.");
      return;
    }
    if (form.transferType.endsWith("TO_EMPLOYEE") && !form.toEmployeeName.trim()) {
      toast.error("Choose the employee who receives the assets.");
      return;
    }
    setSaving(true);
    try {
      const loc = (masters.data?.locations ?? []).find((l) => l.id === form.toLocationId);
      await assetsApi.createTransfer({
        ...form,
        toLocationName: loc?.name ?? null,
      });
      toast.success(form.assetIds.length > 1 ? `${form.assetIds.length} asset transfers created!` : "Asset transfer created!");
      setForm(emptyForm());
      transfers.reload();
      assets.reload();
      if (!keepOpen) setViewMode("list");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Transfer failed");
    } finally {
      setSaving(false);
    }
  };

  const updateTransfer = async (id: string, status: "APPROVED" | "COMPLETED" | "REJECTED") => {
    try {
      const res = await assetsApi.updateTransferStatus({ id, status });
      toast.success(
        res.final === false && res.approvalNote
          ? res.approvalNote
          : status === "APPROVED"
            ? "Transfer approved; now in transit."
            : status === "COMPLETED"
              ? "Transfer received & asset updated!"
              : "Transfer rejected.",
      );
      transfers.reload();
      assets.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update transfer");
    }
  };

  const list = transfers.data ?? [];

  const embeddedColumns: AssetTableColumn<AssetTransferDto>[] = [
    { key: "no", header: "Transfer No", render: (t) => <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">{t.transferNo}</span> },
    {
      key: "asset",
      header: "Asset",
      render: (t) => (
        <div>
          <Link href={assetPaths.assetDetail(t.assetId)} className="font-mono font-semibold text-blue-700 dark:text-blue-400 hover:underline">
            {t.assetTag}
          </Link>
          <div className="text-[11px] text-ink-muted">{t.assetName}</div>
        </div>
      ),
    },
    { key: "type", header: "Transfer Type", render: (t) => t.transferType.replace(/_/g, " ") },
    { key: "from", header: "From", render: (t) => t.fromEmployeeName || t.fromLocationName || t.fromDepartment || "—" },
    { key: "to", header: "To", render: (t) => <span className="font-medium text-ink">{t.toEmployeeName || t.toLocationName || t.toDepartment || "—"}</span> },
    { key: "date", header: "Transfer Date", render: (t) => t.transferDate },
    { key: "status", header: "Status", render: (t) => <><AssetStatusPill status={t.status} /><AssetApprovalStage status={t.status} stage={t.currentStage} /></> },
  ];

  if (viewMode === "create") {
    return (
      <AssetPageShell>
        <AssetFormHeader
          title="Create Asset Transfer"
          onBack={() => setViewMode("list")}
          onSave={() => submit(false)}
          onSaveAndNew={() => submit(true)}
          saving={saving}
        />

        <AssetSectionCard title="Asset & Current Custody">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <AssetField label={`Assets (${form.assetIds.length} added)`} required className="sm:col-span-2 lg:col-span-4">
              <AssetMultiPicker
                assets={transferableAssets}
                value={form.assetIds}
                onChange={(assetIds) => setForm({ ...form, assetIds })}
                placeholder="Add asset to transfer"
                extraColumn={{ header: "Current Custody", render: (a) => a.custodianName || a.locationName || a.department || "Available" }}
              />
            </AssetField>

            <AssetField label="Transfer Type">
              <select value={form.transferType} onChange={(e) => setForm({ ...form, transferType: e.target.value })} className={assetSelectCls}>
                {TRANSFER_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </AssetField>

            <AssetField label="Transfer Date" required>
              <input type="date" value={form.transferDate} onChange={(e) => setForm({ ...form, transferDate: e.target.value })} className={assetInputCls} />
            </AssetField>

            <AssetField label="Current Custodian" className={many ? "hidden" : ""}>
              <input readOnly value={selectedAsset?.custodianName || "Unassigned"} className={assetReadonlyCls} />
            </AssetField>

            <AssetField label="Current Location" className={many ? "hidden" : ""}>
              <input readOnly value={selectedAsset?.locationName || selectedAsset?.officeName || "—"} className={assetReadonlyCls} />
            </AssetField>

            <AssetField label="Current Department" className={many ? "hidden" : ""}>
              <input readOnly value={selectedAsset?.department || "—"} className={assetReadonlyCls} />
            </AssetField>

            <AssetField label="Transfer Mode">
              <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} className={assetSelectCls}>
                <option value="IN_TRANSIT">In Transit (Requires Receive)</option>
                <option value="COMPLETED">Direct Transfer (Complete Now)</option>
              </select>
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Destination Details">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <AssetField label="Destination Branch / Office">
              <select value={form.toOfficeId} onChange={(e) => setForm({ ...form, toOfficeId: e.target.value, toLocationId: "" })} className={assetSelectCls}>
                <option value="">Same / Select Office</option>
                {(masters.data?.offices ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            </AssetField>

            <AssetField label="Destination Location">
              <select value={form.toLocationId} onChange={(e) => setForm({ ...form, toLocationId: e.target.value })} className={assetSelectCls}>
                <option value="">Select Location</option>
                {destLocations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </AssetField>

            <AssetField label="Destination Custodian">
              <select
                value={form.toEmployeeId}
                onChange={(e) => {
                  const emp = (masters.data?.employees ?? []).find((x) => x.id === e.target.value);
                  setForm({
                    ...form,
                    toEmployeeId: e.target.value,
                    toEmployeeName: emp?.name ?? "",
                    toDepartment: emp?.department ?? form.toDepartment,
                  });
                }}
                className={assetSelectCls}
              >
                <option value="">Optional — Select Employee</option>
                {(masters.data?.employees ?? []).map((emp) => (
                  <option key={emp.id} value={emp.id}>{emp.name} ({emp.code})</option>
                ))}
              </select>
            </AssetField>

            <AssetField label="Destination Department">
              <input
                value={form.toDepartment}
                onChange={(e) => setForm({ ...form, toDepartment: e.target.value })}
                placeholder="e.g. Logistics, Production"
                className={assetInputCls}
              />
            </AssetField>

            <AssetField label="Reason / Notes" className="sm:col-span-2 lg:col-span-4">
              <input
                value={form.reason}
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
                placeholder="Transfer reason or dispatch remarks..."
                className={assetInputCls}
              />
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Asset Transfers" noPadding>
          <AssetDataTable columns={embeddedColumns} rows={list} loading={transfers.loading} emptyText="No asset transfers recorded yet." />
        </AssetSectionCard>
      </AssetPageShell>
    );
  }

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-3 text-ink">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[15px] font-bold text-ink">Asset Transfers</h1>
          <p className="text-[11px] text-ink-muted">Track inter-employee, department, branch, and location asset movements</p>
        </div>
        <button
          type="button"
          onClick={() => setViewMode("create")}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700 shadow-2xs"
        >
          <Plus className="size-3.5" /> New Transfer
        </button>
      </div>

      <div className="overflow-hidden rounded-lg border border-line/80 bg-surface shadow-2xs">
        <div className="overflow-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-left text-[11.5px] font-semibold">
                <th className="px-3 py-2">Transfer No</th>
                <th className="px-3 py-2">Asset</th>
                <th className="px-3 py-2">Transfer Type</th>
                <th className="px-3 py-2">From</th>
                <th className="px-3 py-2">To</th>
                <th className="px-3 py-2">Transfer Date</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2 text-center">Action</th>
              </tr>
            </thead>
            <tbody>
              {transfers.loading ? (
                <tr><td colSpan={8} className="py-10 text-center"><Spinner label="Loading transfers..." /></td></tr>
              ) : !list.length ? (
                <tr><td colSpan={8} className="py-10 text-center text-ink-faint">No asset transfers recorded yet.</td></tr>
              ) : (
                list.map((t) => (
                  <tr key={t.id} className="border-b border-line/60 hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                    <td className="px-3 py-2 font-mono font-semibold">{t.transferNo}</td>
                    <td className="px-3 py-2">
                      <Link href={assetPaths.assetDetail(t.assetId)} className="font-semibold text-blue-700 dark:text-blue-400 hover:underline">
                        {t.assetTag}
                      </Link>
                      <div className="text-[11px] text-ink-muted">{t.assetName}</div>
                    </td>
                    <td className="px-3 py-2">{t.transferType.replace(/_/g, " ")}</td>
                    <td className="px-3 py-2">{t.fromEmployeeName || t.fromLocationName || t.fromDepartment || "—"}</td>
                    <td className="px-3 py-2 font-medium">{t.toEmployeeName || t.toLocationName || t.toDepartment || "—"}</td>
                    <td className="px-3 py-2">{t.transferDate}</td>
                    <td className="px-3 py-2"><AssetStatusPill status={t.status} /><AssetApprovalStage status={t.status} stage={t.currentStage} /></td>
                    <td className="px-3 py-2 text-center">
                      <AssetRowActions>
                        <AssetIconAction icon={<Eye />} label={`View ${t.transferNo}`} tone="primary" onClick={() => openView(t)} />
                        <AssetPrintButton onClick={() => printTransfer(t)} label={`Print challan ${t.transferNo}`} />
                        {(t.status === "PENDING_APPROVAL" || t.status === "IN_TRANSIT") && (
                          <>
                            <AssetIconAction
                              icon={<CheckCircle2 />}
                              label={t.status === "PENDING_APPROVAL" ? `Approve ${t.transferNo}` : `Receive ${t.transferNo}`}
                              tone="success"
                              onClick={() => updateTransfer(t.id, t.status === "PENDING_APPROVAL" ? "APPROVED" : "COMPLETED")}
                            />
                            <AssetIconAction
                              icon={<XCircle />}
                              label={`Reject ${t.transferNo}`}
                              tone="danger"
                              onClick={() => updateTransfer(t.id, "REJECTED")}
                            />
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
