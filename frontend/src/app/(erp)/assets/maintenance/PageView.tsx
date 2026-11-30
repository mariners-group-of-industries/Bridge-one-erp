"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus, Wrench, X } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetPaths } from "@/features/assets/paths";
import { assetsApi } from "@/features/assets/services/assets.api";
import { MAINTENANCE_TYPES, WORK_ORDER_STATUSES, fmtBdt } from "@/features/assets/types";

const field = "h-8 w-full rounded-md border border-line bg-surface px-2.5 text-xs text-ink focus:outline-none focus:ring-1 focus:ring-blue-500";
const labelCls = "mb-1 block text-[11px] font-semibold text-ink-muted";

export default function AssetMaintenancePage() {
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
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

  const assets = useResource("asset-maint-assets", () => assetsApi.listAssets());
  const workOrders = useResource("asset-maintenance-list", () => assetsApi.listMaintenance());

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await assetsApi.createMaintenance({
        ...form,
        laborCost: Number(form.laborCost || 0),
        partsCost: Number(form.partsCost || 0),
        downtimeHours: Number(form.downtimeHours || 0),
      });
      toast.success("Maintenance Work Order created!");
      setModalOpen(false);
      setForm((f) => ({ ...f, problemDescription: "", spareParts: "", laborCost: "0", partsCost: "0", downtimeHours: "0" }));
      workOrders.reload();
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
          <button type="button" onClick={() => setModalOpen(true)} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700">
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

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-xl rounded-xl border border-line bg-surface p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between border-b border-line pb-2.5">
              <div className="flex items-center gap-2 font-bold text-sm text-ink">
                <Wrench className="size-4 text-blue-600" /> Create Maintenance Work Order
              </div>
              <button type="button" onClick={() => setModalOpen(false)}><X className="size-4" /></button>
            </div>
            <form onSubmit={handleCreate} className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className={labelCls}>Asset *</label>
                  <select required value={form.assetId} onChange={(e) => setForm({ ...form, assetId: e.target.value })} className={field}>
                    <option value="">Select Asset</option>
                    {(assets.data ?? []).map((a) => <option key={a.id} value={a.id}>{a.assetTag} — {a.assetName}</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Maintenance Type</label>
                  <select value={form.maintenanceType} onChange={(e) => setForm({ ...form, maintenanceType: e.target.value })} className={field}>
                    {MAINTENANCE_TYPES.map((t) => <option key={t} value={t}>{t.replace(/_/g, " ")}</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Scheduled Date</label>
                  <input type="date" value={form.scheduledDate} onChange={(e) => setForm({ ...form, scheduledDate: e.target.value })} className={field} />
                </div>
                <div>
                  <label className={labelCls}>Assigned Technician</label>
                  <input value={form.assignedTechnician} onChange={(e) => setForm({ ...form, assignedTechnician: e.target.value })} placeholder="Technician Name" className={field} />
                </div>
                <div>
                  <label className={labelCls}>Service Vendor</label>
                  <input value={form.serviceVendor} onChange={(e) => setForm({ ...form, serviceVendor: e.target.value })} placeholder="External Service Center" className={field} />
                </div>
                <div>
                  <label className={labelCls}>Labor Cost (৳)</label>
                  <input type="number" min="0" value={form.laborCost} onChange={(e) => setForm({ ...form, laborCost: e.target.value })} className={field} />
                </div>
                <div>
                  <label className={labelCls}>Parts Cost (৳)</label>
                  <input type="number" min="0" value={form.partsCost} onChange={(e) => setForm({ ...form, partsCost: e.target.value })} className={field} />
                </div>
                <div>
                  <label className={labelCls}>Spare Parts Used</label>
                  <input value={form.spareParts} onChange={(e) => setForm({ ...form, spareParts: e.target.value })} placeholder="e.g. Air Filter, Belt" className={field} />
                </div>
                <div>
                  <label className={labelCls}>Downtime (Hours)</label>
                  <input type="number" min="0" step="0.5" value={form.downtimeHours} onChange={(e) => setForm({ ...form, downtimeHours: e.target.value })} className={field} />
                </div>
              </div>
              <div>
                <label className={labelCls}>Problem Description *</label>
                <textarea required rows={2} value={form.problemDescription} onChange={(e) => setForm({ ...form, problemDescription: e.target.value })} className="w-full rounded-md border border-line bg-surface p-2 text-xs" placeholder="Describe the issue or required service..." />
              </div>
              <div className="flex justify-end gap-2 border-t border-line pt-3">
                <button type="button" onClick={() => setModalOpen(false)} className="h-8 rounded-md border border-line px-4 text-xs">Cancel</button>
                <button type="submit" disabled={saving} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
                  {saving && <Spinner className="size-3.5" />} Create Work Order
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
