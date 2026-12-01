"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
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

  const changeStatus = async (id: string, status: string) => {
    try {
      await assetsApi.updateMaintenance({ id, status });
      toast.success(`Work Order updated to ${status.replace(/_/g, " ")}`);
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
    { key: "status", header: "Status", render: (w) => <AssetStatusPill status={w.status} /> },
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
              </tr>
            </thead>
            <tbody>
              {workOrders.loading ? (
                <tr><td colSpan={9} className="py-10 text-center"><Spinner label="Loading work orders..." /></td></tr>
              ) : !list.length ? (
                <tr><td colSpan={9} className="py-10 text-center text-ink-faint">No maintenance work orders yet.</td></tr>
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
                      <select
                        value={w.status}
                        onChange={(e) => changeStatus(w.id, e.target.value)}
                        className="h-7 rounded border border-line bg-surface px-2 text-[11px] font-semibold"
                      >
                        {WORK_ORDER_STATUSES.map((s) => (
                          <option key={s} value={s}>{s.replace(/_/g, " ")}</option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
