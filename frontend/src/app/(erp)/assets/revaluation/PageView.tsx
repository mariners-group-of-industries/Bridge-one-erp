"use client";

import { useState } from "react";
import { CheckCircle2, Plus, Scale, X, XCircle } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetsApi } from "@/features/assets/services/assets.api";
import { fmtBdt } from "@/features/assets/types";

const field = "h-8 w-full rounded-md border border-line bg-surface px-2.5 text-xs text-ink focus:outline-none focus:ring-1 focus:ring-blue-500";
const labelCls = "mb-1 block text-[11px] font-semibold text-ink-muted";

export default function AssetRevaluationPage() {
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    assetId: "",
    valuationType: "REVALUATION",
    valuationDate: new Date().toISOString().slice(0, 10),
    newValue: "",
    valuerName: "",
    reportReference: "",
    remarks: "",
  });

  const assets = useResource("asset-val-assets", () => assetsApi.listAssets({ lifecycleStatus: "ACTIVE" }));
  const valuations = useResource("asset-valuations-list", () => assetsApi.listValuations());

  const selectedAsset = (assets.data ?? []).find((a) => a.id === form.assetId);
  const prevNbv = selectedAsset?.netBookValue ?? 0;
  const diff = (Number(form.newValue) || 0) - prevNbv;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await assetsApi.createValuation({
        ...form,
        newValue: Number(form.newValue || 0),
      });
      toast.success("Valuation adjustment submitted for approval!");
      setModalOpen(false);
      setForm((f) => ({ ...f, assetId: "", newValue: "", remarks: "" }));
      valuations.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to submit valuation");
    } finally {
      setSaving(false);
    }
  };

  const updateStatus = async (id: string, status: string) => {
    try {
      await assetsApi.updateValuation({ id, status });
      toast.success(status === "POSTED" ? "Valuation posted & Asset NBV updated!" : "Valuation rejected");
      valuations.reload();
      assets.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Action failed");
    }
  };

  const list = valuations.data ?? [];

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-3 text-ink">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[15px] font-bold text-ink">Revaluation &amp; Impairment</h1>
          <p className="text-[11px] text-ink-muted">Adjust asset carrying values for fair-value revaluations or recoverable-value impairments</p>
        </div>
        <button type="button" onClick={() => setModalOpen(true)} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700">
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
                  <tr key={v.id} className="border-b border-line/60">
                    <td className="px-3 py-2 font-mono font-semibold text-blue-700 dark:text-blue-400">{v.valuationNo}</td>
                    <td className="px-3 py-2">
                      <div className="font-semibold">{v.assetTag}</div>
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
                      <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${v.status === "POSTED" ? "bg-emerald-100 text-emerald-700" : v.status === "REJECTED" ? "bg-rose-100 text-rose-700" : "bg-amber-100 text-amber-800"}`}>
                        {v.status.replace(/_/g, " ")}
                      </span>
                      {v.journalVoucherRef && <div className="mt-0.5 font-mono text-[10.5px] text-ink-muted">{v.journalVoucherRef}</div>}
                    </td>
                    <td className="px-3 py-2 text-center">
                      {v.status === "PENDING_APPROVAL" ? (
                        <div className="inline-flex gap-1">
                          <button type="button" onClick={() => updateStatus(v.id, "POSTED")} className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700">
                            <CheckCircle2 className="size-3" /> Post
                          </button>
                          <button type="button" onClick={() => updateStatus(v.id, "REJECTED")} className="rounded bg-rose-600 p-1 text-white hover:bg-rose-700">
                            <XCircle className="size-3.5" />
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-ink-faint">{v.approvedBy || "Locked"}</span>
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
          <div className="w-full max-w-lg rounded-xl border border-line bg-surface p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between border-b border-line pb-2">
              <div className="flex items-center gap-2 text-sm font-bold"><Scale className="size-4 text-blue-600" /> Record Revaluation / Impairment</div>
              <button type="button" onClick={() => setModalOpen(false)}><X className="size-4" /></button>
            </div>
            <form onSubmit={handleCreate} className="space-y-3">
              <div>
                <label className={labelCls}>Active Asset *</label>
                <select required value={form.assetId} onChange={(e) => setForm({ ...form, assetId: e.target.value })} className={field}>
                  <option value="">Select Asset</option>
                  {(assets.data ?? []).map((a) => <option key={a.id} value={a.id}>{a.assetTag} — {a.assetName} (NBV: {fmtBdt(a.netBookValue)})</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Valuation Type</label>
                  <select value={form.valuationType} onChange={(e) => setForm({ ...form, valuationType: e.target.value })} className={field}>
                    <option value="REVALUATION">Revaluation</option>
                    <option value="IMPAIRMENT">Impairment</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Valuation Date *</label>
                  <input type="date" required value={form.valuationDate} onChange={(e) => setForm({ ...form, valuationDate: e.target.value })} className={field} />
                </div>
                <div>
                  <label className={labelCls}>New Fair / Recoverable Value (৳) *</label>
                  <input type="number" min="0" step="0.01" required value={form.newValue} onChange={(e) => setForm({ ...form, newValue: e.target.value })} className={field} />
                </div>
                <div>
                  <label className={labelCls}>Valuer / Appraiser Name</label>
                  <input value={form.valuerName} onChange={(e) => setForm({ ...form, valuerName: e.target.value })} placeholder="Certified Valuer" className={field} />
                </div>
              </div>
              {selectedAsset && (
                <div className={`rounded-md p-2.5 text-xs font-semibold ${diff >= 0 ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300" : "bg-rose-50 text-rose-800 dark:bg-rose-500/10 dark:text-rose-300"}`}>
                  Current NBV: {fmtBdt(prevNbv)} → Adjustment: {diff >= 0 ? "+" : ""}{fmtBdt(diff)}
                </div>
              )}
              <div>
                <label className={labelCls}>Valuation Report / Remarks</label>
                <textarea rows={2} value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} className="w-full rounded-md border border-line bg-surface p-2 text-xs" placeholder="Basis of valuation or impairment evidence..." />
              </div>
              <div className="flex justify-end gap-2 border-t border-line pt-3">
                <button type="button" onClick={() => setModalOpen(false)} className="h-8 rounded-md border border-line px-4 text-xs">Cancel</button>
                <button type="submit" disabled={saving} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
                  {saving && <Spinner className="size-3.5" />} Submit Adjustment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
