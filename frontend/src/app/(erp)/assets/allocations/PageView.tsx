"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus, UserCheck, X } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetPaths } from "@/features/assets/paths";
import { assetsApi } from "@/features/assets/services/assets.api";
import { PHYSICAL_CONDITIONS } from "@/features/assets/types";

const field = "h-8 w-full rounded-md border border-line bg-surface px-2.5 text-xs text-ink focus:outline-none focus:ring-1 focus:ring-blue-500";
const labelCls = "mb-1 block text-[11px] font-semibold text-ink-muted";

export default function AssetAllocationsPage() {
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    assetId: "",
    employeeId: "",
    employeeName: "",
    department: "",
    locationId: "",
    assignedDate: new Date().toISOString().slice(0, 10),
    expectedReturnDate: "",
    handoverCondition: "GOOD",
    accessories: "",
    acknowledged: true,
    remarks: "",
  });

  const masters = useResource("asset-masters", () => assetsApi.masters());
  const availableAssets = useResource("available-assets", () =>
    assetsApi.listAssets({ allocationStatus: "AVAILABLE" })
  );
  const assignments = useResource("asset-assignments-all", () => assetsApi.listAssignments());

  const handleAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.assetId || !form.employeeName.trim()) {
      toast.error("Select an asset and custodian employee.");
      return;
    }
    setSaving(true);
    try {
      const loc = (masters.data?.locations ?? []).find((l) => l.id === form.locationId);
      await assetsApi.assignAsset({
        ...form,
        locationName: loc?.name ?? null,
      });
      toast.success("Asset allocated successfully!");
      setModalOpen(false);
      assignments.reload();
      availableAssets.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Allocation failed");
    } finally {
      setSaving(false);
    }
  };

  const list = assignments.data ?? [];

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-3 text-ink">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[15px] font-bold text-ink">Asset Allocation</h1>
          <p className="text-[11px] text-ink-muted">Assign available assets to employees, departments, or locations</p>
        </div>
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700"
        >
          <Plus className="size-3.5" /> Assign Asset
        </button>
      </div>

      <div className="overflow-hidden rounded-lg border border-line/80 bg-surface shadow-2xs">
        <div className="overflow-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-left text-[11.5px] font-semibold">
                <th className="px-3 py-2">Asset Tag</th>
                <th className="px-3 py-2">Asset Name</th>
                <th className="px-3 py-2">Assigned Custodian</th>
                <th className="px-3 py-2">Department</th>
                <th className="px-3 py-2">Location</th>
                <th className="px-3 py-2">Assigned Date</th>
                <th className="px-3 py-2">Expected Return</th>
                <th className="px-3 py-2">Condition</th>
                <th className="px-3 py-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {assignments.loading ? (
                <tr><td colSpan={9} className="py-10 text-center"><Spinner label="Loading allocations..." /></td></tr>
              ) : !list.length ? (
                <tr><td colSpan={9} className="py-10 text-center text-ink-faint">No asset allocations yet.</td></tr>
              ) : (
                list.map((a) => (
                  <tr key={a.id} className="border-b border-line/60 hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                    <td className="px-3 py-2 font-mono font-semibold text-blue-700 dark:text-blue-400">
                      <Link href={assetPaths.assetDetail(a.assetId)} className="hover:underline">{a.assetTag}</Link>
                    </td>
                    <td className="px-3 py-2 font-medium">{a.assetName}</td>
                    <td className="px-3 py-2 font-semibold">{a.employeeName}</td>
                    <td className="px-3 py-2">{a.department || "—"}</td>
                    <td className="px-3 py-2">{a.locationName || "—"}</td>
                    <td className="px-3 py-2">{a.assignedDate}</td>
                    <td className="px-3 py-2">{a.expectedReturnDate || "—"}</td>
                    <td className="px-3 py-2">{a.handoverCondition}</td>
                    <td className="px-3 py-2">
                      <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${a.status === "ACTIVE" ? "bg-blue-100 text-blue-700" : "bg-emerald-100 text-emerald-700"}`}>
                        {a.status}
                      </span>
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
                <UserCheck className="size-4 text-blue-600" /> Assign Asset to Custodian
              </div>
              <button type="button" onClick={() => setModalOpen(false)} className="rounded p-1 text-ink-muted hover:bg-control">
                <X className="size-4" />
              </button>
            </div>
            <form onSubmit={handleAssign} className="space-y-3">
              <div>
                <label className={labelCls}>Available Asset *</label>
                <select required value={form.assetId} onChange={(e) => setForm({ ...form, assetId: e.target.value })} className={field}>
                  <option value="">Select Available Asset</option>
                  {(availableAssets.data ?? []).map((a) => (
                    <option key={a.id} value={a.id}>{a.assetTag} — {a.assetName}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className={labelCls}>Select Employee</label>
                  <select
                    value={form.employeeId}
                    onChange={(e) => {
                      const emp = (masters.data?.employees ?? []).find((x) => x.id === e.target.value);
                      setForm({
                        ...form,
                        employeeId: e.target.value,
                        employeeName: emp?.name ?? form.employeeName,
                        department: emp?.department ?? form.department,
                      });
                    }}
                    className={field}
                  >
                    <option value="">Pick Employee (or type below)</option>
                    {(masters.data?.employees ?? []).map((emp) => (
                      <option key={emp.id} value={emp.id}>{emp.name} ({emp.code})</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Custodian Name *</label>
                  <input required value={form.employeeName} onChange={(e) => setForm({ ...form, employeeName: e.target.value })} placeholder="Employee or Team Name" className={field} />
                </div>
                <div>
                  <label className={labelCls}>Department</label>
                  <input value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} placeholder="e.g. IT, Accounts" className={field} />
                </div>
                <div>
                  <label className={labelCls}>Location</label>
                  <select value={form.locationId} onChange={(e) => setForm({ ...form, locationId: e.target.value })} className={field}>
                    <option value="">Select Location</option>
                    {(masters.data?.locations ?? []).map((l) => (
                      <option key={l.id} value={l.id}>{l.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Assignment Date *</label>
                  <input type="date" required value={form.assignedDate} onChange={(e) => setForm({ ...form, assignedDate: e.target.value })} className={field} />
                </div>
                <div>
                  <label className={labelCls}>Expected Return Date</label>
                  <input type="date" value={form.expectedReturnDate} onChange={(e) => setForm({ ...form, expectedReturnDate: e.target.value })} className={field} />
                </div>
                <div>
                  <label className={labelCls}>Handover Condition</label>
                  <select value={form.handoverCondition} onChange={(e) => setForm({ ...form, handoverCondition: e.target.value })} className={field}>
                    {PHYSICAL_CONDITIONS.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Accessories Included</label>
                  <input value={form.accessories} onChange={(e) => setForm({ ...form, accessories: e.target.value })} placeholder="e.g. Charger, Bag, Mouse" className={field} />
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs text-ink">
                <input type="checkbox" checked={form.acknowledged} onChange={(e) => setForm({ ...form, acknowledged: e.target.checked })} className="size-3.5 rounded" />
                <span>Employee digitally acknowledged receipt &amp; handover condition</span>
              </label>
              <div className="flex justify-end gap-2 border-t border-line pt-3">
                <button type="button" onClick={() => setModalOpen(false)} className="h-8 rounded-md border border-line px-4 text-xs">Cancel</button>
                <button type="submit" disabled={saving} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
                  {saving && <Spinner className="size-3.5" />} Confirm Allocation
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
