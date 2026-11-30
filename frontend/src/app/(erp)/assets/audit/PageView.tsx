"use client";

import { useState } from "react";
import { CheckCircle2, ClipboardCheck, Plus, X } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetsApi } from "@/features/assets/services/assets.api";
import { AUDIT_RESULTS, PHYSICAL_CONDITIONS } from "@/features/assets/types";

const field = "h-8 w-full rounded-md border border-line bg-surface px-2.5 text-xs text-ink focus:outline-none focus:ring-1 focus:ring-blue-500";
const labelCls = "mb-1 block text-[11px] font-semibold text-ink-muted";

export default function AssetAuditPage() {
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selectedAuditId, setSelectedAuditId] = useState<string>("");
  const [form, setForm] = useState({
    title: "",
    officeId: "",
    locationId: "",
    auditDate: new Date().toISOString().slice(0, 10),
    auditorName: "",
    remarks: "",
  });

  const masters = useResource("asset-masters", () => assetsApi.masters());
  const audits = useResource("asset-audits-list", () => assetsApi.listAudits());

  const list = audits.data ?? [];
  const activeAudit = list.find((a) => a.id === selectedAuditId) ?? list[0] ?? null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const created = await assetsApi.createAudit(form);
      toast.success(`Audit session ${created.auditNo} created with ${created.items.length} assets!`);
      setSelectedAuditId(created.id);
      setModalOpen(false);
      setForm((f) => ({ ...f, title: "", remarks: "" }));
      audits.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create audit session");
    } finally {
      setSaving(false);
    }
  };

  const verifyItem = async (itemId: string, result: string, physicalCondition?: string) => {
    try {
      await assetsApi.verifyAuditItem({ itemId, result, physicalCondition });
      toast.success(`Item marked ${result.replace(/_/g, " ")}`);
      audits.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Verification update failed");
    }
  };

  const completeAudit = async (auditId: string) => {
    try {
      await assetsApi.updateAuditStatus({ auditId, auditStatus: "COMPLETED" });
      toast.success("Audit session completed & submitted for management reconciliation!");
      audits.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to finalize audit");
    }
  };

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-4 text-ink">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[15px] font-bold text-ink">Asset Audit &amp; Physical Verification</h1>
          <p className="text-[11px] text-ink-muted">Verify physical assets against ERP registry, flag discrepancies, and reconcile</p>
        </div>
        <button type="button" onClick={() => setModalOpen(true)} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700">
          <Plus className="size-3.5" /> Start Audit Session
        </button>
      </div>

      {audits.loading ? (
        <div className="rounded-lg border border-line bg-surface py-12 text-center"><Spinner label="Loading audits..." /></div>
      ) : !list.length ? (
        <div className="rounded-lg border border-line bg-surface py-12 text-center text-xs text-ink-faint">
          No physical audit sessions yet. Click &ldquo;Start Audit Session&rdquo; to begin verifying your assets.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
          {/* Sessions Sidebar */}
          <div className="space-y-2">
            {list.map((a) => {
              const verified = a.items.filter((i) => i.result !== "PENDING_VERIFICATION").length;
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => setSelectedAuditId(a.id)}
                  className={`w-full rounded-lg border p-3 text-left text-xs transition-colors ${
                    activeAudit?.id === a.id
                      ? "border-blue-600 bg-blue-50/60 dark:bg-blue-500/10"
                      : "border-line bg-surface hover:bg-control"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-bold text-blue-700 dark:text-blue-400">{a.auditNo}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${a.status === "COMPLETED" ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-800"}`}>
                      {a.status.replace(/_/g, " ")}
                    </span>
                  </div>
                  <div className="mt-1 font-semibold text-ink">{a.title}</div>
                  <div className="mt-1 text-[11px] text-ink-muted">
                    {a.officeName} · {verified}/{a.items.length} checked
                  </div>
                </button>
              );
            })}
          </div>

          {/* Active Session Verification Table */}
          {activeAudit && (
            <div className="lg:col-span-3 overflow-hidden rounded-lg border border-line/80 bg-surface shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
                <div>
                  <h2 className="text-sm font-bold text-ink">{activeAudit.title} ({activeAudit.auditNo})</h2>
                  <p className="text-[11px] text-ink-muted">
                    Auditor: {activeAudit.auditorName} · Scope: {activeAudit.officeName} / {activeAudit.locationName} · Date: {activeAudit.auditDate}
                  </p>
                </div>
                {activeAudit.status !== "COMPLETED" && (
                  <button
                    type="button"
                    onClick={() => completeAudit(activeAudit.id)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <CheckCircle2 className="size-3.5" /> Complete Audit
                  </button>
                )}
              </div>

              <div className="overflow-auto">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-left text-[11.5px] font-semibold">
                      <th className="px-3 py-2">Asset Tag</th>
                      <th className="px-3 py-2">Asset Name</th>
                      <th className="px-3 py-2">Expected Location</th>
                      <th className="px-3 py-2">Expected Custodian</th>
                      <th className="px-3 py-2">Condition</th>
                      <th className="px-3 py-2">Audit Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {!activeAudit.items.length ? (
                      <tr><td colSpan={6} className="py-10 text-center text-ink-faint">No assets found in this audit scope.</td></tr>
                    ) : (
                      activeAudit.items.map((it) => (
                        <tr key={it.id} className="border-b border-line/60">
                          <td className="px-3 py-2 font-mono font-semibold">{it.assetTag}</td>
                          <td className="px-3 py-2 font-medium">{it.assetName}</td>
                          <td className="px-3 py-2">{it.expectedLocation || "—"}</td>
                          <td className="px-3 py-2">{it.expectedCustodian || "Unassigned"}</td>
                          <td className="px-3 py-2">
                            <select
                              value={it.physicalCondition || "GOOD"}
                              onChange={(e) => verifyItem(it.id, it.result === "PENDING_VERIFICATION" ? "VERIFIED" : it.result, e.target.value)}
                              className="h-7 rounded border border-line bg-surface px-2 text-[11px]"
                            >
                              {PHYSICAL_CONDITIONS.map((c) => <option key={c} value={c}>{c}</option>)}
                            </select>
                          </td>
                          <td className="px-3 py-2">
                            <select
                              value={it.result}
                              onChange={(e) => verifyItem(it.id, e.target.value, it.physicalCondition ?? undefined)}
                              className="h-7 rounded border border-line bg-surface px-2 text-[11px] font-semibold"
                            >
                              {AUDIT_RESULTS.map((r) => (
                                <option key={r} value={r}>{r.replace(/_/g, " ")}</option>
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
          )}
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-line bg-surface p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between border-b border-line pb-2">
              <div className="flex items-center gap-2 text-sm font-bold"><ClipboardCheck className="size-4 text-blue-600" /> New Physical Audit Session</div>
              <button type="button" onClick={() => setModalOpen(false)}><X className="size-4" /></button>
            </div>
            <form onSubmit={handleCreate} className="space-y-3">
              <div>
                <label className={labelCls}>Audit Title *</label>
                <input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Q4 2026 Head Office Physical Audit" className={field} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Branch / Office Scope</label>
                  <select value={form.officeId} onChange={(e) => setForm({ ...form, officeId: e.target.value })} className={field}>
                    <option value="">All Branches</option>
                    {(masters.data?.offices ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Location Scope</label>
                  <select value={form.locationId} onChange={(e) => setForm({ ...form, locationId: e.target.value })} className={field}>
                    <option value="">All Locations</option>
                    {(masters.data?.locations ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Audit Date</label>
                  <input type="date" value={form.auditDate} onChange={(e) => setForm({ ...form, auditDate: e.target.value })} className={field} />
                </div>
                <div>
                  <label className={labelCls}>Auditor Name</label>
                  <input value={form.auditorName} onChange={(e) => setForm({ ...form, auditorName: e.target.value })} placeholder="Lead Auditor" className={field} />
                </div>
              </div>
              <div className="flex justify-end gap-2 border-t border-line pt-3">
                <button type="button" onClick={() => setModalOpen(false)} className="h-8 rounded-md border border-line px-4 text-xs">Cancel</button>
                <button type="submit" disabled={saving} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
                  {saving && <Spinner className="size-3.5" />} Create Session
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
