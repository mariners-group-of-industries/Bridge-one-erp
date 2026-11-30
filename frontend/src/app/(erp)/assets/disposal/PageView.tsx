"use client";

import { useState } from "react";
import { ArchiveX, CheckCircle2, Plus, X, XCircle } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetsApi } from "@/features/assets/services/assets.api";
import { DISPOSAL_METHODS, fmtBdt } from "@/features/assets/types";

const field = "h-8 w-full rounded-md border border-line bg-surface px-2.5 text-xs text-ink focus:outline-none focus:ring-1 focus:ring-blue-500";
const labelCls = "mb-1 block text-[11px] font-semibold text-ink-muted";

export default function AssetDisposalPage() {
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    assetId: "",
    disposalMethod: "SALE",
    disposalDate: new Date().toISOString().slice(0, 10),
    buyerName: "",
    saleProceeds: "0",
    disposalExpenses: "0",
    disposalReason: "",
  });

  const assets = useResource("asset-disp-assets", () => assetsApi.listAssets({ lifecycleStatus: "ACTIVE" }));
  const disposals = useResource("asset-disposals-list", () => assetsApi.listDisposals());

  const selectedAsset = (assets.data ?? []).find((a) => a.id === form.assetId);
  const nbv = selectedAsset?.netBookValue ?? 0;
  const gainOrLoss = (Number(form.saleProceeds) || 0) - (Number(form.disposalExpenses) || 0) - nbv;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await assetsApi.createDisposal({
        ...form,
        saleProceeds: Number(form.saleProceeds || 0),
        disposalExpenses: Number(form.disposalExpenses || 0),
      });
      toast.success("Disposal request submitted for approval!");
      setModalOpen(false);
      setForm((f) => ({ ...f, assetId: "", buyerName: "", saleProceeds: "0", disposalExpenses: "0", disposalReason: "" }));
      disposals.reload();
      assets.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to submit disposal");
    } finally {
      setSaving(false);
    }
  };

  const updateStatus = async (id: string, status: string) => {
    try {
      await assetsApi.updateDisposal({ id, status });
      toast.success(status === "APPROVED" ? "Disposal approved, JV posted & Asset retired!" : "Disposal request rejected");
      disposals.reload();
      assets.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Action failed");
    }
  };

  const list = disposals.data ?? [];

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-3 text-ink">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[15px] font-bold text-ink">Asset Disposal &amp; Retirement</h1>
          <p className="text-[11px] text-ink-muted">Sale, scrap, donation, or write-off with automatic Gain/Loss calculation (records are never deleted)</p>
        </div>
        <button type="button" onClick={() => setModalOpen(true)} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700">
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
                  <tr key={d.id} className="border-b border-line/60">
                    <td className="px-3 py-2 font-mono font-semibold text-blue-700 dark:text-blue-400">{d.disposalNo}</td>
                    <td className="px-3 py-2">
                      <div className="font-semibold">{d.assetTag}</div>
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
                      <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${d.status === "APPROVED" ? "bg-emerald-100 text-emerald-700" : d.status === "REJECTED" ? "bg-rose-100 text-rose-700" : "bg-amber-100 text-amber-800"}`}>
                        {d.status.replace(/_/g, " ")}
                      </span>
                      {d.journalVoucherRef && <div className="mt-0.5 font-mono text-[10.5px] text-ink-muted">{d.journalVoucherRef}</div>}
                    </td>
                    <td className="px-3 py-2 text-center">
                      {d.status === "PENDING_APPROVAL" ? (
                        <div className="inline-flex gap-1">
                          <button type="button" onClick={() => updateStatus(d.id, "APPROVED")} className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700">
                            <CheckCircle2 className="size-3" /> Approve
                          </button>
                          <button type="button" onClick={() => updateStatus(d.id, "REJECTED")} className="rounded bg-rose-600 p-1 text-white hover:bg-rose-700">
                            <XCircle className="size-3.5" />
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-ink-faint">{d.approvedBy || "Closed"}</span>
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
              <div className="flex items-center gap-2 text-sm font-bold"><ArchiveX className="size-4 text-rose-600" /> Request Asset Disposal</div>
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
                  <label className={labelCls}>Disposal Method</label>
                  <select value={form.disposalMethod} onChange={(e) => setForm({ ...form, disposalMethod: e.target.value })} className={field}>
                    {DISPOSAL_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Disposal Date *</label>
                  <input type="date" required value={form.disposalDate} onChange={(e) => setForm({ ...form, disposalDate: e.target.value })} className={field} />
                </div>
                <div>
                  <label className={labelCls}>Sale Proceeds (৳)</label>
                  <input type="number" min="0" value={form.saleProceeds} onChange={(e) => setForm({ ...form, saleProceeds: e.target.value })} className={field} />
                </div>
                <div>
                  <label className={labelCls}>Disposal Expenses (৳)</label>
                  <input type="number" min="0" value={form.disposalExpenses} onChange={(e) => setForm({ ...form, disposalExpenses: e.target.value })} className={field} />
                </div>
              </div>
              <div>
                <label className={labelCls}>Buyer / Recipient (if Sale or Donation)</label>
                <input value={form.buyerName} onChange={(e) => setForm({ ...form, buyerName: e.target.value })} placeholder="Buyer or organization name" className={field} />
              </div>
              {selectedAsset && (
                <div className={`rounded-md p-2.5 text-xs font-semibold ${gainOrLoss >= 0 ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300" : "bg-rose-50 text-rose-800 dark:bg-rose-500/10 dark:text-rose-300"}`}>
                  Book Value: {fmtBdt(nbv)} · Net Proceeds: {fmtBdt((Number(form.saleProceeds) || 0) - (Number(form.disposalExpenses) || 0))} → Estimated {gainOrLoss >= 0 ? "Gain" : "Loss"}: {fmtBdt(Math.abs(gainOrLoss))}
                </div>
              )}
              <div>
                <label className={labelCls}>Disposal Reason *</label>
                <textarea required rows={2} value={form.disposalReason} onChange={(e) => setForm({ ...form, disposalReason: e.target.value })} className="w-full rounded-md border border-line bg-surface p-2 text-xs" placeholder="End of useful life, damaged beyond repair, upgraded..." />
              </div>
              <div className="flex justify-end gap-2 border-t border-line pt-3">
                <button type="button" onClick={() => setModalOpen(false)} className="h-8 rounded-md border border-line px-4 text-xs">Cancel</button>
                <button type="submit" disabled={saving} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-rose-600 px-5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50">
                  {saving && <Spinner className="size-3.5" />} Submit Disposal Request
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
