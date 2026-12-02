"use client";

import { useState } from "react";
import Link from "next/link";
import { Eye, Pencil, Plus } from "lucide-react";
import { AssetAttachmentsButton } from "@/features/assets/components/AssetAttachments";
import { AssetPrintButton, AssetPrintModal, fmtDate, type AssetPrintSpec } from "@/features/assets/components/AssetDocs";
import { AssetDetailModal, AssetEditModal, AssetIconAction, AssetRowActions, type DetailSpec } from "@/features/assets/components/AssetRowKit";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetPaths } from "@/features/assets/paths";
import { assetsApi } from "@/features/assets/services/assets.api";
import { MAINTENANCE_TYPES, WORK_ORDER_STATUSES, fmtBdt, type AssetMaintenanceDto } from "@/features/assets/types";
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
  maintenanceType: "CORRECTIVE",
  problemDescription: "",
  assignedTechnician: "",
  serviceVendor: "",
  scheduledDate: new Date().toISOString().slice(0, 10),
  spareParts: "",
  laborCost: "0",
  partsCost: "0",
  downtimeHours: "0",
});

export default function AssetMaintenancePage() {
  const [viewMode, setViewMode] = useState<"list" | "create">("list");
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(emptyForm);

  useUrlPrefill((sp) => {
    if (sp.get("create") === "1") {
      setViewMode("create");
      const assetId = sp.get("assetId") ?? "";
      const type = sp.get("type") ?? "";
      const problem = sp.get("problem") ?? "";
      const tech = sp.get("technician") ?? "";
      if (assetId || type || problem || tech) {
        setForm((f) => ({
          ...f,
          assetId: assetId || f.assetId,
          maintenanceType: type || f.maintenanceType,
          problemDescription: problem || f.problemDescription,
          assignedTechnician: tech || f.assignedTechnician,
        }));
      }
    }
  });

  const assets = useResource("asset-maint-assets", () => assetsApi.listAssets());
  const workOrders = useResource("asset-maintenance-list", () => assetsApi.listMaintenance());

  const activeAssets = (assets.data ?? []).filter((a) => a.lifecycleStatus !== "DISPOSED" && a.lifecycleStatus !== "WRITTEN_OFF");
  const computedTotalCost = (Number(form.laborCost || 0) || 0) + (Number(form.partsCost || 0) || 0);

  const submit = async (keepOpen: boolean) => {
    if (!form.assetId || !form.problemDescription.trim()) {
      toast.error("Asset and Problem Description are required.");
      return;
    }
    setSaving(true);
    try {
      await assetsApi.createMaintenance({
        ...form,
        laborCost: Number(form.laborCost || 0),
        partsCost: Number(form.partsCost || 0),
        downtimeHours: Number(form.downtimeHours || 0),
      });
      toast.success("Maintenance Work Order created!");
      setForm(emptyForm());
      workOrders.reload();
      if (!keepOpen) setViewMode("list");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create work order");
    } finally {
      setSaving(false);
    }
  };

  const [viewSpec, setViewSpec] = useState<DetailSpec | null>(null);
  const [printSpec, setPrintSpec] = useState<AssetPrintSpec | null>(null);
  const [editing, setEditing] = useState<AssetMaintenanceDto | null>(null);
  const [editingInitial, setEditingInitial] = useState<Record<string, string | boolean>>({});
  // Costs can change while the work is going on; once completed they are posted to the ledger.
  const OPEN_STATES = ["OPEN", "ASSIGNED", "IN_PROGRESS", "PENDING_PARTS"];

  const view = (w: AssetMaintenanceDto) =>
    setViewSpec({
      title: `Work Order ${w.workOrderNo}`,
      info: [
        ["Asset", `${w.assetTag} — ${w.assetName}`],
        ["Type", w.maintenanceType.replace(/_/g, " ")],
        ["Status", w.status.replace(/_/g, " ")],
        ["Scheduled", fmtDate(w.scheduledDate)],
        ["Completed", fmtDate(w.completionDate)],
        ["Technician", w.assignedTechnician ?? ""],
        ["Service Vendor", w.serviceVendor ?? ""],
        ["Spare Parts", w.spareParts ?? ""],
        ["Labor Cost", fmtBdt(w.laborCost)],
        ["Parts Cost", fmtBdt(w.partsCost)],
        ["Total Cost", fmtBdt(w.totalCost)],
        ["Downtime", `${w.downtimeHours} h`],
        ["Problem", w.problemDescription],
        ["Service Report", w.serviceReport ?? ""],
      ],
    });

  const print = (w: AssetMaintenanceDto) =>
    setPrintSpec({
      title: "Maintenance Work Order",
      metaLeft: [
        ["Work Order No", w.workOrderNo],
        ["Asset", `${w.assetTag} — ${w.assetName}`],
        ["Type", w.maintenanceType.replace(/_/g, " ")],
        ["Scheduled", fmtDate(w.scheduledDate)],
      ],
      metaRight: [
        ["Status", w.status.replace(/_/g, " ")],
        ["Technician", w.assignedTechnician ?? ""],
        ["Vendor", w.serviceVendor ?? ""],
        ["Completed", fmtDate(w.completionDate)],
      ],
      columns: [{ header: "Particulars" }, { header: "Details / Amount (৳)", align: "right" }],
      rows: [
        ["Problem / work", w.problemDescription],
        ["Spare parts", w.spareParts ?? ""],
        ["Labor cost", fmtBdt(w.laborCost)],
        ["Parts cost", fmtBdt(w.partsCost)],
        ["Downtime (hours)", String(w.downtimeHours)],
      ],
      totalRows: [["Total cost", fmtBdt(w.totalCost)]],
      signatures: [{ roleLabel: "Requested By", name: w.createdBy ?? "" }, { roleLabel: "Technician", name: w.assignedTechnician ?? "" }, { roleLabel: "Verified By" }],
    });

  const startEdit = (w: AssetMaintenanceDto) => {
    setEditingInitial({
      laborCost: String(w.laborCost),
      partsCost: String(w.partsCost),
      downtimeHours: String(w.downtimeHours),
      serviceReport: w.serviceReport ?? "",
    });
    setEditing(w);
  };

  const changeStatus = async (id: string, status: string) => {
    try {
      const res = await assetsApi.updateMaintenance({ id, status });
      toast.success(
        res.final === false && res.approvalNote
          ? res.approvalNote
          : status === "APPROVED"
            ? "Work order approved; work can start."
            : `Work Order updated to ${status.replace(/_/g, " ")}`,
      );
      workOrders.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed");
    }
  };

  const list = workOrders.data ?? [];
  const totalCost = list.reduce((s, w) => s + w.totalCost, 0);

  const embeddedColumns: AssetTableColumn<AssetMaintenanceDto>[] = [
    { key: "no", header: "Work Order", render: (w) => <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">{w.workOrderNo}</span> },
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
    { key: "type", header: "Type", render: (w) => w.maintenanceType.replace(/_/g, " ") },
    { key: "problem", header: "Problem / Work", render: (w) => <span className="block max-w-[220px] truncate">{w.problemDescription}</span> },
    { key: "tech", header: "Technician / Vendor", render: (w) => w.assignedTechnician || w.serviceVendor || "—" },
    { key: "date", header: "Scheduled", render: (w) => w.scheduledDate },
    { key: "cost", header: "Total Cost", align: "right", render: (w) => <span className="font-semibold tabular-nums">{fmtBdt(w.totalCost)}</span> },
    { key: "status", header: "Status", render: (w) => <><AssetStatusPill status={w.status} /><AssetApprovalStage status={w.status} stage={w.currentStage} /></> },
  ];

  if (viewMode === "create") {
    return (
      <AssetPageShell>
        <AssetFormHeader
          title="Create Maintenance Work Order"
          onBack={() => setViewMode("list")}
          onSave={() => submit(false)}
          onSaveAndNew={() => submit(true)}
          saving={saving}
        />

        <AssetSectionCard title="Work Order Details">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <AssetField label="Asset" required className="sm:col-span-2">
              <select value={form.assetId} onChange={(e) => setForm({ ...form, assetId: e.target.value })} className={assetSelectCls}>
                <option value="">Select Asset ({activeAssets.length})</option>
                {activeAssets.map((a) => (
                  <option key={a.id} value={a.id}>{a.assetTag} — {a.assetName}</option>
                ))}
              </select>
            </AssetField>

            <AssetField label="Maintenance Type">
              <select value={form.maintenanceType} onChange={(e) => setForm({ ...form, maintenanceType: e.target.value })} className={assetSelectCls}>
                {MAINTENANCE_TYPES.map((t) => <option key={t} value={t}>{t.replace(/_/g, " ")}</option>)}
              </select>
            </AssetField>

            <AssetField label="Scheduled Date" required>
              <input type="date" value={form.scheduledDate} onChange={(e) => setForm({ ...form, scheduledDate: e.target.value })} className={assetInputCls} />
            </AssetField>

            <AssetField label="Assigned Technician">
              <input value={form.assignedTechnician} onChange={(e) => setForm({ ...form, assignedTechnician: e.target.value })} placeholder="Technician Name" className={assetInputCls} />
            </AssetField>

            <AssetField label="Service Vendor">
              <input value={form.serviceVendor} onChange={(e) => setForm({ ...form, serviceVendor: e.target.value })} placeholder="External Service Center" className={assetInputCls} />
            </AssetField>

            <AssetField label="Problem Description" required className="sm:col-span-2">
              <input value={form.problemDescription} onChange={(e) => setForm({ ...form, problemDescription: e.target.value })} placeholder="Describe the issue or required service..." className={assetInputCls} />
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Spare Parts, Costs & Downtime">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <AssetField label="Spare Parts Used">
              <input value={form.spareParts} onChange={(e) => setForm({ ...form, spareParts: e.target.value })} placeholder="e.g. Air Filter, Belt" className={assetInputCls} />
            </AssetField>

            <AssetField label="Labor Cost (৳)">
              <input type="number" min="0" step="0.01" value={form.laborCost} onChange={(e) => setForm({ ...form, laborCost: e.target.value })} className={assetInputCls} />
            </AssetField>

            <AssetField label="Parts Cost (৳)">
              <input type="number" min="0" step="0.01" value={form.partsCost} onChange={(e) => setForm({ ...form, partsCost: e.target.value })} className={assetInputCls} />
            </AssetField>

            <AssetField label="Total Cost (৳)">
              <input readOnly value={fmtBdt(computedTotalCost)} className={assetReadonlyCls} />
            </AssetField>

            <AssetField label="Downtime (Hours)">
              <input type="number" min="0" step="0.5" value={form.downtimeHours} onChange={(e) => setForm({ ...form, downtimeHours: e.target.value })} className={assetInputCls} />
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Maintenance Work Orders" noPadding>
          <AssetDataTable columns={embeddedColumns} rows={list} loading={workOrders.loading} emptyText="No maintenance work orders yet." />
        </AssetSectionCard>
      </AssetPageShell>
    );
  }

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-3 text-ink">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[15px] font-bold text-ink">Maintenance &amp; Repairs</h1>
          <p className="text-[11px] text-ink-muted">Track work orders, spare parts, labor cost, and asset downtime</p>
        </div>
        <div className="flex items-center gap-3">
          <span className="rounded-md border border-line bg-surface px-3 py-1 text-xs font-semibold">
            Total Cost: <strong className="text-blue-600">{fmtBdt(totalCost)}</strong>
          </span>
          <button
            type="button"
            onClick={() => setViewMode("create")}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700 shadow-2xs"
          >
            <Plus className="size-3.5" /> New Work Order
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border border-line/80 bg-surface shadow-2xs">
        <div className="overflow-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-left text-[11.5px] font-semibold">
                <th className="px-3 py-2">Work Order</th>
                <th className="px-3 py-2">Asset</th>
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2">Problem / Work</th>
                <th className="px-3 py-2">Technician / Vendor</th>
                <th className="px-3 py-2">Scheduled</th>
                <th className="px-3 py-2 text-right">Total Cost</th>
                <th className="px-3 py-2 text-right">Downtime</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2 text-center">Action</th>
              </tr>
            </thead>
            <tbody>
              {workOrders.loading ? (
                <tr><td colSpan={10} className="py-10 text-center"><Spinner label="Loading work orders..." /></td></tr>
              ) : !list.length ? (
                <tr><td colSpan={10} className="py-10 text-center text-ink-faint">No maintenance work orders yet.</td></tr>
              ) : (
                list.map((w) => (
                  <tr key={w.id} className="border-b border-line/60 hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                    <td className="px-3 py-2 font-mono font-semibold text-blue-700 dark:text-blue-400">{w.workOrderNo}</td>
                    <td className="px-3 py-2">
                      <Link href={assetPaths.assetDetail(w.assetId)} className="font-semibold hover:underline">{w.assetTag}</Link>
                      <div className="text-[11px] text-ink-muted">{w.assetName}</div>
                    </td>
                    <td className="px-3 py-2">{w.maintenanceType.replace(/_/g, " ")}</td>
                    <td className="px-3 py-2 max-w-[220px] truncate" title={w.problemDescription}>{w.problemDescription}</td>
                    <td className="px-3 py-2">{w.assignedTechnician || w.serviceVendor || "—"}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{w.scheduledDate}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">{fmtBdt(w.totalCost)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{w.downtimeHours}h</td>
                    <td className="px-3 py-2">
                      {w.status === "PENDING_APPROVAL" ? (
                        // Multilayer approval (Approval Setup › Asset Maintenance) before any work starts.
                        <div className="flex flex-col items-start gap-1">
                          <AssetStatusPill status={w.status} />
                          <AssetApprovalStage status={w.status} stage={w.currentStage} />
                          <div className="inline-flex gap-1">
                            <button type="button" onClick={() => changeStatus(w.id, "APPROVED")} className="inline-flex items-center rounded bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700">
                              Approve
                            </button>
                            <button type="button" onClick={() => changeStatus(w.id, "REJECTED")} className="inline-flex items-center rounded bg-rose-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-rose-700">
                              Reject
                            </button>
                          </div>
                        </div>
                      ) : w.status === "REJECTED" ? (
                        <AssetStatusPill status={w.status} />
                      ) : (
                        <select
                          value={w.status}
                          onChange={(e) => changeStatus(w.id, e.target.value)}
                          aria-label={`Status of ${w.workOrderNo}`}
                          className="h-7 rounded border border-line bg-surface px-2 text-[11px] font-semibold"
                        >
                          {/* A finished order only moves forward (completed → verified → closed). */}
                          {WORK_ORDER_STATUSES.filter(
                            (s) => !["COMPLETED", "VERIFIED", "CLOSED"].includes(w.status) || WORK_ORDER_STATUSES.indexOf(s) >= WORK_ORDER_STATUSES.indexOf(w.status as (typeof WORK_ORDER_STATUSES)[number]),
                          ).map((s) => (
                            <option key={s} value={s}>{s.replace(/_/g, " ")}</option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td className="px-2 py-2 text-center whitespace-nowrap">
                      <AssetRowActions>
                        <AssetIconAction icon={<Eye />} label={`View ${w.workOrderNo}`} tone="primary" onClick={() => view(w)} />
                        <AssetIconAction
                          icon={<Pencil />}
                          label={OPEN_STATES.includes(w.status) ? `Edit costs of ${w.workOrderNo}` : "Costs are final once the order is completed (or waiting for approval)"}
                          disabled={!OPEN_STATES.includes(w.status)}
                          onClick={() => startEdit(w)}
                        />
                        <AssetPrintButton onClick={() => print(w)} label={`Print ${w.workOrderNo}`} />
                        <AssetAttachmentsButton entityType="MAINTENANCE" entityId={w.id} label={w.workOrderNo} />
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
      <AssetEditModal
        open={!!editing}
        title={`Edit ${editing?.workOrderNo ?? "work order"}`}
        initial={editingInitial}
        fields={[
          { name: "laborCost", label: "Labor Cost (৳)", type: "number", min: 0, step: "0.01" },
          { name: "partsCost", label: "Parts Cost (৳)", type: "number", min: 0, step: "0.01" },
          { name: "downtimeHours", label: "Downtime (hours)", type: "number", min: 0, step: "0.5" },
          { name: "serviceReport", label: "Service Report", type: "textarea" },
        ]}
        onClose={() => setEditing(null)}
        onSave={async (v) => {
          if (!editing) return;
          try {
            await assetsApi.updateMaintenance({
              id: editing.id,
              laborCost: Number(v.laborCost || 0),
              partsCost: Number(v.partsCost || 0),
              downtimeHours: Number(v.downtimeHours || 0),
              serviceReport: String(v.serviceReport ?? ""),
            });
            toast.success(`${editing.workOrderNo} updated`);
            setEditing(null);
            workOrders.reload();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Update failed");
          }
        }}
      />
    </div>
  );
}
