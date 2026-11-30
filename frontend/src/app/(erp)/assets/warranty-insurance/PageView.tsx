"use client";

import { useState } from "react";
import { Plus, ShieldCheck, X } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetsApi } from "@/features/assets/services/assets.api";
import { fmtBdt } from "@/features/assets/types";

const field = "h-8 w-full rounded-md border border-line bg-surface px-2.5 text-xs text-ink focus:outline-none focus:ring-1 focus:ring-blue-500";
const labelCls = "mb-1 block text-[11px] font-semibold text-ink-muted";

export default function WarrantyInsurancePage() {
  const [filterType, setFilterType] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    assetId: "",
    recordType: "WARRANTY",
    provider: "",
    policyNumber: "",
    coverageAmount: "0",
    premiumAmount: "0",
    startDate: new Date().toISOString().slice(0, 10),
    expiryDate: "",
  });

  const assets = useResource("asset-wi-assets", () => assetsApi.listAssets());
  const records = useResource(`asset-wi-${filterType}`, () =>
    assetsApi.listWarrantyInsurance(filterType || undefined)
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await assetsApi.createWarrantyInsurance({
        ...form,
        coverageAmount: Number(form.coverageAmount || 0),
        premiumAmount: Number(form.premiumAmount || 0),
      });
      toast.success("Warranty / Insurance record added!");
      setModalOpen(false);
      setForm((f) => ({ ...f, provider: "", policyNumber: "", expiryDate: "" }));
      records.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save record");
    } finally {
      setSaving(false);
    }
  };

  const updateClaim = async (id: string, claimStatus: string) => {
    try {
      await assetsApi.updateWarrantyInsurance({ id, claimStatus });
      toast.success(`Claim status updated to ${claimStatus}`);
      records.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed");
    }
  };

  const daysLeft = (expiry: string) => {
    const diff = Math.ceil((Date.parse(expiry) - Date.now()) / 86_400_000);
    return diff;
  };

  const list = records.data ?? [];

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-3 text-ink">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[15px] font-bold text-ink">Warranty &amp; Insurance Register</h1>
          <p className="text-[11px] text-ink-muted">Centralized warranty certificates, insurance policies, claims &amp; 7/15/30/60-day expiry tracking</p>
        </div>
        <div className="flex items-center gap-2">
          <select value={filterType} onChange={(e) => setFilterType(e.target.value)} className="h-8 rounded-md border border-line bg-surface px-2.5 text-xs text-ink">
            <option value="">All Records</option>
            <option value="WARRANTY">Warranties Only</option>
            <option value="INSURANCE">Insurance Policies Only</option>
          </select>
          <button type="button" onClick={() => setModalOpen(true)} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700">
            <Plus className="size-3.5" /> Add Record
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border border-line/80 bg-surface shadow-2xs">
        <div className="overflow-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-left text-[11.5px] font-semibold">
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2">Asset</th>
                <th className="px-3 py-2">Provider &amp; Policy No</th>
                <th className="px-3 py-2 text-right">Coverage</th>
                <th className="px-3 py-2 text-right">Premium</th>
                <th className="px-3 py-2">Start – Expiry</th>
                <th className="px-3 py-2">Expiry Alert</th>
                <th className="px-3 py-2">Claim Status</th>
              </tr>
            </thead>
            <tbody>
              {records.loading ? (
                <tr><td colSpan={8} className="py-10 text-center"><Spinner label="Loading records..." /></td></tr>
              ) : !list.length ? (
                <tr><td colSpan={8} className="py-10 text-center text-ink-faint">No warranty or insurance policies registered yet.</td></tr>
              ) : (
                list.map((w) => {
                  const left = daysLeft(w.expiryDate);
                  return (
                    <tr key={w.id} className="border-b border-line/60">
                      <td className="px-3 py-2">
                        <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold ${w.recordType === "INSURANCE" ? "bg-indigo-100 text-indigo-700" : "bg-teal-100 text-teal-700"}`}>
                          {w.recordType}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-mono font-semibold">{w.assetTag}</div>
                        <div className="text-[11px] text-ink-muted">{w.assetName}</div>
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-semibold">{w.provider}</div>
                        <div className="text-[11px] text-ink-muted">{w.policyNumber || "—"}</div>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtBdt(w.coverageAmount)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtBdt(w.premiumAmount)}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{w.startDate} → {w.expiryDate}</td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold ${
                          left < 0 ? "bg-rose-100 text-rose-700" :
                          left <= 30 ? "bg-amber-100 text-amber-800" :
                          left <= 60 ? "bg-blue-100 text-blue-700" : "bg-emerald-100 text-emerald-700"
                        }`}>
                          {left < 0 ? "Expired" : `${left} days left`}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <select
                          value={w.claimStatus}
                          onChange={(e) => updateClaim(w.id, e.target.value)}
                          className="h-7 rounded border border-line bg-surface px-2 text-[11px] font-semibold"
                        >
                          <option value="NONE">No Claim</option>
                          <option value="CLAIMED">Claim Submitted</option>
                          <option value="APPROVED">Claim Approved</option>
                          <option value="SETTLED">Claim Settled</option>
                          <option value="REJECTED">Claim Rejected</option>
                        </select>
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
              <div className="flex items-center gap-2 text-sm font-bold"><ShieldCheck className="size-4 text-blue-600" /> Add Warranty / Insurance</div>
              <button type="button" onClick={() => setModalOpen(false)}><X className="size-4" /></button>
            </div>
            <form onSubmit={handleCreate} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="col-span-2">
                  <label className={labelCls}>Asset *</label>
                  <select required value={form.assetId} onChange={(e) => setForm({ ...form, assetId: e.target.value })} className={field}>
                    <option value="">Select Asset</option>
                    {(assets.data ?? []).map((a) => <option key={a.id} value={a.id}>{a.assetTag} — {a.assetName}</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Record Type</label>
                  <select value={form.recordType} onChange={(e) => setForm({ ...form, recordType: e.target.value })} className={field}>
                    <option value="WARRANTY">Warranty</option>
                    <option value="INSURANCE">Insurance Policy</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Provider *</label>
                  <input required value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })} placeholder="e.g. Dell BD / Green Delta" className={field} />
                </div>
                <div>
                  <label className={labelCls}>Policy / Warranty No</label>
                  <input value={form.policyNumber} onChange={(e) => setForm({ ...form, policyNumber: e.target.value })} placeholder="POL-2026-001" className={field} />
                </div>
                <div>
                  <label className={labelCls}>Coverage Amount (৳)</label>
                  <input type="number" min="0" value={form.coverageAmount} onChange={(e) => setForm({ ...form, coverageAmount: e.target.value })} className={field} />
                </div>
                <div>
                  <label className={labelCls}>Start Date *</label>
                  <input type="date" required value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} className={field} />
                </div>
                <div>
                  <label className={labelCls}>Expiry Date *</label>
                  <input type="date" required value={form.expiryDate} onChange={(e) => setForm({ ...form, expiryDate: e.target.value })} className={field} />
                </div>
              </div>
              <div className="flex justify-end gap-2 border-t border-line pt-3">
                <button type="button" onClick={() => setModalOpen(false)} className="h-8 rounded-md border border-line px-4 text-xs">Cancel</button>
                <button type="submit" disabled={saving} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
                  {saving && <Spinner className="size-3.5" />} Save Record
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
