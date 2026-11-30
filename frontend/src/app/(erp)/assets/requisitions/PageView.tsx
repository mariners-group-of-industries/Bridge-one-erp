"use client";

import { useState } from "react";
import { Check, ClipboardList, Plus, ShoppingCart, X, XCircle } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetsApi } from "@/features/assets/services/assets.api";
import { fmtBdt } from "@/features/assets/types";

const field = "h-8 w-full rounded-md border border-line bg-surface px-2.5 text-xs text-ink focus:outline-none focus:ring-1 focus:ring-blue-500";
const labelCls = "mb-1 block text-[11px] font-semibold text-ink-muted";

export default function AssetRequisitionsPage() {
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    requestedByName: "",
    department: "",
    categoryId: "",
    itemName: "",
    specification: "",
    quantity: "1",
    estimatedBudget: "",
    priority: "NORMAL",
    requiredDate: "",
    purpose: "",
  });

  const masters = useResource("asset-masters", () => assetsApi.masters());
  const reqs = useResource("asset-requisitions-list", () => assetsApi.listRequisitions());

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await assetsApi.createRequisition({
        ...form,
        quantity: Number(form.quantity || 1),
        estimatedBudget: Number(form.estimatedBudget || 0),
      });
      toast.success("Asset requisition submitted!");
      setModalOpen(false);
      setForm({
        requestedByName: "",
        department: "",
        categoryId: "",
        itemName: "",
        specification: "",
        quantity: "1",
        estimatedBudget: "",
        priority: "NORMAL",
        requiredDate: "",
        purpose: "",
      });
      reqs.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to submit requisition");
    } finally {
      setSaving(false);
    }
  };

  const updateStatus = async (id: string, status: string) => {
    try {
      await assetsApi.updateRequisition({ id, status });
      toast.success(`Requisition marked as ${status.replace(/_/g, " ")}`);
      reqs.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Action failed");
    }
  };

  const list = reqs.data ?? [];

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-3 text-ink">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[15px] font-bold text-ink">Asset Requisitions</h1>
          <p className="text-[11px] text-ink-muted">Employee &amp; department asset requests with stock availability check and approval workflow</p>
        </div>
        <button type="button" onClick={() => setModalOpen(true)} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700">
          <Plus className="size-3.5" /> New Requisition
        </button>
      </div>

      <div className="overflow-hidden rounded-lg border border-line/80 bg-surface shadow-2xs">
        <div className="overflow-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-left text-[11.5px] font-semibold">
                <th className="px-3 py-2">Req No</th>
                <th className="px-3 py-2">Requested Item</th>
                <th className="px-3 py-2">Requested By / Dept</th>
                <th className="px-3 py-2 text-right">Qty</th>
                <th className="px-3 py-2 text-right">Est. Budget</th>
                <th className="px-3 py-2">Priority</th>
                <th className="px-3 py-2">Stock Check</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2 text-center">Actions</th>
              </tr>
            </thead>
            <tbody>
              {reqs.loading ? (
                <tr><td colSpan={9} className="py-10 text-center"><Spinner label="Loading requisitions..." /></td></tr>
              ) : !list.length ? (
                <tr><td colSpan={9} className="py-10 text-center text-ink-faint">No asset requisitions submitted yet.</td></tr>
              ) : (
                list.map((r) => (
                  <tr key={r.id} className="border-b border-line/60 hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                    <td className="px-3 py-2 font-mono font-semibold text-blue-700 dark:text-blue-400">{r.requisitionNo}</td>
                    <td className="px-3 py-2">
                      <div className="font-semibold text-ink">{r.itemName}</div>
                      <div className="text-[11px] text-ink-muted">{r.categoryName || "General"} {r.purpose ? `· ${r.purpose}` : ""}</div>
                    </td>
                    <td className="px-3 py-2">
                      <div className="font-medium">{r.requestedByName}</div>
                      <div className="text-[11px] text-ink-muted">{r.department || "—"}</div>
                    </td>
                    <td className="px-3 py-2 text-right font-semibold">{r.quantity}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtBdt(r.estimatedBudget)}</td>
                    <td className="px-3 py-2">
                      <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                        r.priority === "URGENT" ? "bg-rose-100 text-rose-700" :
                        r.priority === "HIGH" ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-700"
                      }`}>
                        {r.priority}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                        r.stockAvailable ? "bg-emerald-100 text-emerald-700" : "bg-orange-100 text-orange-700"
                      }`}>
                        {r.stockAvailable ? "In Stock" : "Needs Purchase"}
                      </span>
                    </td>
                    <td className="px-3 py-2 font-semibold">{r.status.replace(/_/g, " ")}</td>
                    <td className="px-3 py-2 text-center">
                      {r.status === "PENDING" ? (
                        <div className="inline-flex items-center gap-1">
                          <button type="button" onClick={() => updateStatus(r.id, "APPROVED")} title="Approve" className="rounded bg-emerald-600 p-1 text-white hover:bg-emerald-700">
                            <Check className="size-3.5" />
                          </button>
                          <button type="button" onClick={() => updateStatus(r.id, "PROCUREMENT_REQUESTED")} title="Send to Procurement" className="rounded bg-blue-600 p-1 text-white hover:bg-blue-700">
                            <ShoppingCart className="size-3.5" />
                          </button>
                          <button type="button" onClick={() => updateStatus(r.id, "REJECTED")} title="Reject" className="rounded bg-rose-600 p-1 text-white hover:bg-rose-700">
                            <XCircle className="size-3.5" />
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-ink-faint">{r.approvedBy || "Processed"}</span>
                      )}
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
                <ClipboardList className="size-4 text-blue-600" /> Submit Asset Requisition
              </div>
              <button type="button" onClick={() => setModalOpen(false)}><X className="size-4" /></button>
            </div>
            <form onSubmit={handleCreate} className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className={labelCls}>Requested By *</label>
                  <input required value={form.requestedByName} onChange={(e) => setForm({ ...form, requestedByName: e.target.value })} placeholder="Employee Name" className={field} />
                </div>
                <div>
                  <label className={labelCls}>Department</label>
                  <input value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} placeholder="e.g. IT, Operations" className={field} />
                </div>
                <div>
                  <label className={labelCls}>Asset Category</label>
                  <select value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })} className={field}>
                    <option value="">Select Category</option>
                    {(masters.data?.categories ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Requested Asset / Item *</label>
                  <input required value={form.itemName} onChange={(e) => setForm({ ...form, itemName: e.target.value })} placeholder="e.g. Dell Laptop Core i7" className={field} />
                </div>
                <div>
                  <label className={labelCls}>Quantity</label>
                  <input type="number" min="1" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} className={field} />
                </div>
                <div>
                  <label className={labelCls}>Estimated Budget (৳)</label>
                  <input type="number" min="0" value={form.estimatedBudget} onChange={(e) => setForm({ ...form, estimatedBudget: e.target.value })} placeholder="e.g. 95000" className={field} />
                </div>
                <div>
                  <label className={labelCls}>Priority</label>
                  <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} className={field}>
                    <option value="LOW">Low</option>
                    <option value="NORMAL">Normal</option>
                    <option value="HIGH">High</option>
                    <option value="URGENT">Urgent</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Required By Date</label>
                  <input type="date" value={form.requiredDate} onChange={(e) => setForm({ ...form, requiredDate: e.target.value })} className={field} />
                </div>
              </div>
              <div>
                <label className={labelCls}>Purpose &amp; Specification</label>
                <textarea rows={2} value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })} className="w-full rounded-md border border-line bg-surface p-2 text-xs" placeholder="Why is this asset needed?" />
              </div>
              <div className="flex justify-end gap-2 border-t border-line pt-3">
                <button type="button" onClick={() => setModalOpen(false)} className="h-8 rounded-md border border-line px-4 text-xs">Cancel</button>
                <button type="submit" disabled={saving} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
                  {saving && <Spinner className="size-3.5" />} Submit Request
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
