"use client";

import { useState } from "react";
import { CalendarClock, CheckCircle2, Plus, Trash2, X } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetsApi } from "@/features/assets/services/assets.api";
import { MAINTENANCE_TYPES, SCHEDULE_FREQUENCIES, fmtBdt } from "@/features/assets/types";

const field = "h-8 w-full rounded-md border border-line bg-surface px-2.5 text-xs text-ink focus:outline-none focus:ring-1 focus:ring-blue-500";
const labelCls = "mb-1 block text-[11px] font-semibold text-ink-muted";

export default function MaintenanceSchedulePage() {
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    assetId: "",
    title: "",
    maintenanceType: "PREVENTIVE",
    frequency: "MONTHLY",
    intervalValue: "1",
    nextDueDate: new Date().toISOString().slice(0, 10),
    assignedTo: "",
    estimatedCost: "0",
    notes: "",
  });

  const assets = useResource("asset-sched-assets", () => assetsApi.listAssets());
  const schedules = useResource("asset-schedules-list", () => assetsApi.listSchedules());

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await assetsApi.createSchedule({
        ...form,
        intervalValue: Number(form.intervalValue || 1),
        estimatedCost: Number(form.estimatedCost || 0),
      });
      toast.success("Maintenance schedule created!");
      setModalOpen(false);
      setForm((f) => ({ ...f, title: "", notes: "" }));
      schedules.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create schedule");
    } finally {
      setSaving(false);
    }
  };

  const markServiced = async (id: string) => {
    try {
      await assetsApi.markScheduleServiced(id);
      toast.success("Service logged & next due date automatically updated!");
      schedules.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update schedule");
    }
  };

  const remove = async (id: string) => {
    try {
      await assetsApi.deleteSchedule(id);
      toast.success("Schedule removed");
      schedules.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed");
    }
  };

  const list = schedules.data ?? [];
  const todayStr = new Date().toISOString().slice(0, 10);

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-3 text-ink">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[15px] font-bold text-ink">Preventive Maintenance Schedule</h1>
          <p className="text-[11px] text-ink-muted">Recurring servicing calendar (Daily, Weekly, Monthly, Quarterly, Yearly, Hours/Mileage)</p>
        </div>
        <button type="button" onClick={() => setModalOpen(true)} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700">
          <Plus className="size-3.5" /> Add Schedule
        </button>
      </div>

      <div className="overflow-hidden rounded-lg border border-line/80 bg-surface shadow-2xs">
        <div className="overflow-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-left text-[11.5px] font-semibold">
                <th className="px-3 py-2">Next Due</th>
                <th className="px-3 py-2">Asset</th>
                <th className="px-3 py-2">Service Task</th>
                <th className="px-3 py-2">Frequency</th>
                <th className="px-3 py-2">Assigned To</th>
                <th className="px-3 py-2">Last Serviced</th>
                <th className="px-3 py-2 text-right">Est. Cost</th>
                <th className="px-3 py-2 text-center">Actions</th>
              </tr>
            </thead>
            <tbody>
              {schedules.loading ? (
                <tr><td colSpan={8} className="py-10 text-center"><Spinner label="Loading schedules..." /></td></tr>
              ) : !list.length ? (
                <tr><td colSpan={8} className="py-10 text-center text-ink-faint">No preventive maintenance schedules yet.</td></tr>
              ) : (
                list.map((s) => {
                  const overdue = s.nextDueDate < todayStr;
                  return (
                    <tr key={s.id} className="border-b border-line/60">
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${overdue ? "bg-rose-100 text-rose-700" : "bg-blue-50 text-blue-700"}`}>
                          {s.nextDueDate}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-mono font-semibold">{s.assetTag}</div>
                        <div className="text-[11px] text-ink-muted">{s.assetName}</div>
                      </td>
                      <td className="px-3 py-2 font-semibold">{s.title}</td>
                      <td className="px-3 py-2">{s.frequency.replace(/_/g, " ")}</td>
                      <td className="px-3 py-2">{s.assignedTo || "—"}</td>
                      <td className="px-3 py-2">{s.lastServiceDate || "Never"}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtBdt(s.estimatedCost)}</td>
                      <td className="px-3 py-2 text-center">
                        <div className="inline-flex items-center gap-1.5">
                          <button type="button" onClick={() => markServiced(s.id)} className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700">
                            <CheckCircle2 className="size-3" /> Serviced
                          </button>
                          <button type="button" onClick={() => remove(s.id)} className="rounded p-1 text-rose-600 hover:bg-rose-50">
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg rounded-xl border border-line bg-surface p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between border-b border-line pb-2">
              <div className="flex items-center gap-2 text-sm font-bold"><CalendarClock className="size-4 text-blue-600" /> New Preventive Schedule</div>
              <button type="button" onClick={() => setModalOpen(false)}><X className="size-4" /></button>
            </div>
            <form onSubmit={handleCreate} className="space-y-3">
              <div>
                <label className={labelCls}>Asset *</label>
                <select required value={form.assetId} onChange={(e) => setForm({ ...form, assetId: e.target.value })} className={field}>
                  <option value="">Select Asset</option>
                  {(assets.data ?? []).map((a) => <option key={a.id} value={a.id}>{a.assetTag} — {a.assetName}</option>)}
                </select>
              </div>
              <div>
                <label className={labelCls}>Service Title *</label>
                <input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Generator Oil Change / AC Servicing" className={field} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Type</label>
                  <select value={form.maintenanceType} onChange={(e) => setForm({ ...form, maintenanceType: e.target.value })} className={field}>
                    {MAINTENANCE_TYPES.map((t) => <option key={t} value={t}>{t.replace(/_/g, " ")}</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Frequency</label>
                  <select value={form.frequency} onChange={(e) => setForm({ ...form, frequency: e.target.value })} className={field}>
                    {SCHEDULE_FREQUENCIES.map((f) => <option key={f} value={f}>{f.replace(/_/g, " ")}</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Next Due Date *</label>
                  <input type="date" required value={form.nextDueDate} onChange={(e) => setForm({ ...form, nextDueDate: e.target.value })} className={field} />
                </div>
                <div>
                  <label className={labelCls}>Estimated Cost (৳)</label>
                  <input type="number" min="0" value={form.estimatedCost} onChange={(e) => setForm({ ...form, estimatedCost: e.target.value })} className={field} />
                </div>
              </div>
              <div>
                <label className={labelCls}>Assigned Technician / Team</label>
                <input value={form.assignedTo} onChange={(e) => setForm({ ...form, assignedTo: e.target.value })} placeholder="Maintenance Team or Vendor" className={field} />
              </div>
              <div className="flex justify-end gap-2 border-t border-line pt-3">
                <button type="button" onClick={() => setModalOpen(false)} className="h-8 rounded-md border border-line px-4 text-xs">Cancel</button>
                <button type="submit" disabled={saving} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
                  {saving && <Spinner className="size-3.5" />} Save Schedule
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
