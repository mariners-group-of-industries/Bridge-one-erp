"use client";

import { useState } from "react";
import { CheckCircle2, Landmark, Plus, X, XCircle } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetsApi } from "@/features/assets/services/assets.api";
import { fmtBdt } from "@/features/assets/types";

const field = "h-8 w-full rounded-md border border-line bg-surface px-2.5 text-xs text-ink focus:outline-none focus:ring-1 focus:ring-blue-500";
const labelCls = "mb-1 block text-[11px] font-semibold text-ink-muted";

export default function AssetCapitalizationPage() {
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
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

  const assets = useResource("asset-cap-assets", () => assetsApi.listAssets());
  const caps = useResource("asset-cap-list", () => assetsApi.listCapitalizations());

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await assetsApi.createCapitalization({
        ...form,
        acquisitionCost: Number(form.acquisitionCost || 0),
        additionalCosts: Number(form.additionalCosts || 0),
      });
      toast.success("Capitalization entry created for finance approval!");
      setModalOpen(false);
      caps.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create capitalization");
    } finally {
      setSaving(false);
    }
  };

  const updateStatus = async (id: string, status: string) => {
    try {
      await assetsApi.updateCapitalization({ id, status });
      toast.success(status === "POSTED" ? "Capitalization posted to GL & Asset updated!" : "Capitalization rejected");
      caps.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Action failed");
    }
  };

  const list = caps.data ?? [];

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-3 text-ink">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[15px] font-bold text-ink">Asset Capitalization &amp; CWIP</h1>
          <p className="text-[11px] text-ink-muted">Recognize fixed assets, add installation/freight costs, map GL accounts &amp; post journal vouchers</p>
        </div>
        <button type="button" onClick={() => setModalOpen(true)} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700">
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
                  <tr key={c.id} className="border-b border-line/60">
                    <td className="px-3 py-2 font-mono font-semibold text-blue-700 dark:text-blue-400">
                      {c.capitalizationNo}
                      {c.isCwip && <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-800">CWIP</span>}
                    </td>
                    <td className="px-3 py-2">
                      <div className="font-semibold">{c.assetTag}</div>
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
                      <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${c.status === "POSTED" ? "bg-emerald-100 text-emerald-700" : c.status === "REJECTED" ? "bg-rose-100 text-rose-700" : "bg-amber-100 text-amber-800"}`}>
                        {c.status.replace(/_/g, " ")}
                      </span>
                      {c.journalVoucherRef && <div className="mt-0.5 font-mono text-[10.5px] text-ink-muted">{c.journalVoucherRef}</div>}
                    </td>
                    <td className="px-3 py-2 text-center">
                      {c.status === "PENDING_APPROVAL" ? (
                        <div className="inline-flex gap-1">
                          <button type="button" onClick={() => updateStatus(c.id, "POSTED")} className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700">
                            <CheckCircle2 className="size-3" /> Post GL
                          </button>
                          <button type="button" onClick={() => updateStatus(c.id, "REJECTED")} className="rounded bg-rose-600 p-1 text-white hover:bg-rose-700">
                            <XCircle className="size-3.5" />
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-ink-faint">{c.approvedBy || "Locked"}</span>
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
            <div className="mb-3 flex items-center justify-between border-b border-line pb-2">
              <div className="flex items-center gap-2 text-sm font-bold"><Landmark className="size-4 text-blue-600" /> Capitalize Asset</div>
              <button type="button" onClick={() => setModalOpen(false)}><X className="size-4" /></button>
            </div>
            <form onSubmit={handleCreate} className="space-y-3">
              <div>
                <label className={labelCls}>Asset *</label>
                <select
                  required
                  value={form.assetId}
                  onChange={(e) => {
                    const a = (assets.data ?? []).find((x) => x.id === e.target.value);
                    setForm({ ...form, assetId: e.target.value, acquisitionCost: a ? String(a.purchaseCost) : "0" });
                  }}
                  className={field}
                >
                  <option value="">Select Asset</option>
                  {(assets.data ?? []).map((a) => <option key={a.id} value={a.id}>{a.assetTag} — {a.assetName} ({fmtBdt(a.purchaseCost)})</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Capitalization Date *</label>
                  <input type="date" required value={form.capitalizationDate} onChange={(e) => setForm({ ...form, capitalizationDate: e.target.value })} className={field} />
                </div>
                <div>
                  <label className={labelCls}>Available for Use Date</label>
                  <input type="date" value={form.availableForUseDate} onChange={(e) => setForm({ ...form, availableForUseDate: e.target.value })} className={field} />
                </div>
                <div>
                  <label className={labelCls}>Acquisition Cost (৳)</label>
                  <input type="number" min="0" value={form.acquisitionCost} onChange={(e) => setForm({ ...form, acquisitionCost: e.target.value })} className={field} />
                </div>
                <div>
                  <label className={labelCls}>Additional Costs (Freight / Install ৳)</label>
                  <input type="number" min="0" value={form.additionalCosts} onChange={(e) => setForm({ ...form, additionalCosts: e.target.value })} className={field} />
                </div>
                <div>
                  <label className={labelCls}>Debit GL Account</label>
                  <input value={form.glAssetAccount} onChange={(e) => setForm({ ...form, glAssetAccount: e.target.value })} className={field} />
                </div>
                <div>
                  <label className={labelCls}>Credit GL Account</label>
                  <input value={form.glClearingAccount} onChange={(e) => setForm({ ...form, glClearingAccount: e.target.value })} className={field} />
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs text-ink">
                <input type="checkbox" checked={form.isCwip} onChange={(e) => setForm({ ...form, isCwip: e.target.checked })} className="size-3.5 rounded" />
                <span>Capital Work in Progress (CWIP) project capitalization</span>
              </label>
              <div className="rounded-md bg-blue-50 dark:bg-blue-500/10 p-2.5 text-xs font-semibold text-blue-800 dark:text-blue-200">
                Total Capitalized Value: {fmtBdt((Number(form.acquisitionCost) || 0) + (Number(form.additionalCosts) || 0))}
              </div>
              <div className="flex justify-end gap-2 border-t border-line pt-3">
                <button type="button" onClick={() => setModalOpen(false)} className="h-8 rounded-md border border-line px-4 text-xs">Cancel</button>
                <button type="submit" disabled={saving} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
                  {saving && <Spinner className="size-3.5" />} Submit for Approval
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
