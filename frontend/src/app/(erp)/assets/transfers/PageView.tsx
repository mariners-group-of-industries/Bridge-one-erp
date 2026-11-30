"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeftRight, CheckCircle2, Plus, X } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetPaths } from "@/features/assets/paths";
import { assetsApi } from "@/features/assets/services/assets.api";
import { TRANSFER_TYPES } from "@/features/assets/types";

const field = "h-8 w-full rounded-md border border-line bg-surface px-2.5 text-xs text-ink focus:outline-none focus:ring-1 focus:ring-blue-500";
const labelCls = "mb-1 block text-[11px] font-semibold text-ink-muted";

export default function AssetTransfersPage() {
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    assetId: "",
    transferType: "LOCATION_TO_LOCATION",
    toOfficeId: "",
    toLocationId: "",
    toEmployeeId: "",
    toEmployeeName: "",
    toDepartment: "",
    transferDate: new Date().toISOString().slice(0, 10),
    status: "IN_TRANSIT",
    reason: "",
  });

  const masters = useResource("asset-masters", () => assetsApi.masters());
  const assets = useResource("asset-transfer-assets", () => assetsApi.listAssets());
  const transfers = useResource("asset-transfers-list", () => assetsApi.listTransfers());

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.assetId) {
      toast.error("Select an asset to transfer.");
      return;
    }
    setSaving(true);
    try {
      const loc = (masters.data?.locations ?? []).find((l) => l.id === form.toLocationId);
      await assetsApi.createTransfer({
        ...form,
        toLocationName: loc?.name ?? null,
      });
      toast.success("Asset transfer created!");
      setModalOpen(false);
      transfers.reload();
      assets.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Transfer failed");
    } finally {
      setSaving(false);
    }
  };

  const completeTransfer = async (id: string) => {
    try {
      await assetsApi.updateTransferStatus({ id, status: "COMPLETED" });
      toast.success("Transfer marked as Completed!");
      transfers.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to complete transfer");
    }
  };

  const list = transfers.data ?? [];

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-3 text-ink">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[15px] font-bold text-ink">Asset Transfers</h1>
          <p className="text-[11px] text-ink-muted">Track inter-employee, department, branch, and location asset movements</p>
        </div>
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700"
        >
          <Plus className="size-3.5" /> New Transfer
        </button>
      </div>

      <div className="overflow-hidden rounded-lg border border-line/80 bg-surface shadow-2xs">
        <div className="overflow-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-left text-[11.5px] font-semibold">
                <th className="px-3 py-2">Transfer No</th>
                <th className="px-3 py-2">Asset</th>
                <th className="px-3 py-2">Transfer Type</th>
                <th className="px-3 py-2">From</th>
                <th className="px-3 py-2">To</th>
                <th className="px-3 py-2">Transfer Date</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2 text-center">Action</th>
              </tr>
            </thead>
            <tbody>
              {transfers.loading ? (
                <tr><td colSpan={8} className="py-10 text-center"><Spinner label="Loading transfers..." /></td></tr>
              ) : !list.length ? (
                <tr><td colSpan={8} className="py-10 text-center text-ink-faint">No asset transfers recorded yet.</td></tr>
              ) : (
                list.map((t) => (
                  <tr key={t.id} className="border-b border-line/60 hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                    <td className="px-3 py-2 font-mono font-semibold">{t.transferNo}</td>
                    <td className="px-3 py-2">
                      <Link href={assetPaths.assetDetail(t.assetId)} className="font-semibold text-blue-700 dark:text-blue-400 hover:underline">
                        {t.assetTag}
                      </Link>
                      <div className="text-[11px] text-ink-muted">{t.assetName}</div>
                    </td>
                    <td className="px-3 py-2">{t.transferType.replace(/_/g, " ")}</td>
                    <td className="px-3 py-2">{t.fromEmployeeName || t.fromLocationName || t.fromDepartment || "—"}</td>
                    <td className="px-3 py-2 font-medium">{t.toEmployeeName || t.toLocationName || t.toDepartment || "—"}</td>
                    <td className="px-3 py-2">{t.transferDate}</td>
                    <td className="px-3 py-2">
                      <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${t.status === "COMPLETED" ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-800"}`}>
                        {t.status.replace(/_/g, " ")}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-center">
                      {t.status !== "COMPLETED" && t.status !== "REJECTED" ? (
                        <button
                          type="button"
                          onClick={() => completeTransfer(t.id)}
                          className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                        >
                          <CheckCircle2 className="size-3" /> Receive
                        </button>
                      ) : (
                        <span className="text-[11px] text-ink-faint">{t.receivedDate || "Done"}</span>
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
                <ArrowLeftRight className="size-4 text-blue-600" /> Create Asset Transfer
              </div>
              <button type="button" onClick={() => setModalOpen(false)} className="rounded p-1 text-ink-muted hover:bg-control">
                <X className="size-4" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className={labelCls}>Asset *</label>
                  <select required value={form.assetId} onChange={(e) => setForm({ ...form, assetId: e.target.value })} className={field}>
                    <option value="">Select Asset</option>
                    {(assets.data ?? []).map((a) => (
                      <option key={a.id} value={a.id}>{a.assetTag} — {a.assetName}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Transfer Type</label>
                  <select value={form.transferType} onChange={(e) => setForm({ ...form, transferType: e.target.value })} className={field}>
                    {TRANSFER_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Transfer Date</label>
                  <input type="date" value={form.transferDate} onChange={(e) => setForm({ ...form, transferDate: e.target.value })} className={field} />
                </div>
                <div>
                  <label className={labelCls}>Destination Branch / Office</label>
                  <select value={form.toOfficeId} onChange={(e) => setForm({ ...form, toOfficeId: e.target.value })} className={field}>
                    <option value="">Same / Select Office</option>
                    {(masters.data?.offices ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Destination Location</label>
                  <select value={form.toLocationId} onChange={(e) => setForm({ ...form, toLocationId: e.target.value })} className={field}>
                    <option value="">Select Location</option>
                    {(masters.data?.locations ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Destination Custodian</label>
                  <select
                    value={form.toEmployeeId}
                    onChange={(e) => {
                      const emp = (masters.data?.employees ?? []).find((x) => x.id === e.target.value);
                      setForm({ ...form, toEmployeeId: e.target.value, toEmployeeName: emp?.name ?? "" });
                    }}
                    className={field}
                  >
                    <option value="">Optional — Select Employee</option>
                    {(masters.data?.employees ?? []).map((emp) => <option key={emp.id} value={emp.id}>{emp.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Destination Department</label>
                  <input value={form.toDepartment} onChange={(e) => setForm({ ...form, toDepartment: e.target.value })} placeholder="e.g. Logistics, Production" className={field} />
                </div>
              </div>
              <div>
                <label className={labelCls}>Reason / Notes</label>
                <textarea rows={2} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} className="w-full rounded-md border border-line bg-surface p-2 text-xs" placeholder="Transfer reason..." />
              </div>
              <div className="flex justify-end gap-2 border-t border-line pt-3">
                <button type="button" onClick={() => setModalOpen(false)} className="h-8 rounded-md border border-line px-4 text-xs">Cancel</button>
                <button type="submit" disabled={saving} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
                  {saving && <Spinner className="size-3.5" />} Initiate Transfer
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
