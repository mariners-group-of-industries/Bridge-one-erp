"use client";

import { useState } from "react";
import Link from "next/link";
import { RotateCcw, X } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetPaths } from "@/features/assets/paths";
import { assetsApi } from "@/features/assets/services/assets.api";
import { PHYSICAL_CONDITIONS, type AssetAssignmentDto } from "@/features/assets/types";

const field = "h-8 w-full rounded-md border border-line bg-surface px-2.5 text-xs text-ink focus:outline-none focus:ring-1 focus:ring-blue-500";
const labelCls = "mb-1 block text-[11px] font-semibold text-ink-muted";

export default function AssetReturnsPage() {
  const [returning, setReturning] = useState<AssetAssignmentDto | null>(null);
  const [saving, setSaving] = useState(false);
  const [returnDate, setReturnDate] = useState(new Date().toISOString().slice(0, 10));
  const [returnCondition, setReturnCondition] = useState("GOOD");
  const [damageNotes, setDamageNotes] = useState("");

  const active = useResource("asset-assignments-active", () => assetsApi.listAssignments("ACTIVE"));
  const returned = useResource("asset-assignments-returned", () => assetsApi.listAssignments("RETURNED"));

  const submitReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returning) return;
    setSaving(true);
    try {
      await assetsApi.returnAsset({
        assignmentId: returning.id,
        returnedDate: returnDate,
        returnCondition,
        damageNotes,
      });
      toast.success(`Asset ${returning.assetTag} returned & marked Available!`);
      setReturning(null);
      setDamageNotes("");
      active.reload();
      returned.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Return failed");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-4 text-ink">
      <div>
        <h1 className="text-[15px] font-bold text-ink">Asset Returns &amp; Clearance</h1>
        <p className="text-[11px] text-ink-muted">Process employee asset check-ins, condition inspection, and exit clearance</p>
      </div>

      {/* Currently Allocated (Pending Return) */}
      <div className="overflow-hidden rounded-lg border border-line/80 bg-surface shadow-2xs">
        <div className="border-b border-line px-3 py-2 text-xs font-bold text-ink">
          Currently Allocated Assets ({(active.data ?? []).length})
        </div>
        <div className="overflow-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-left text-[11.5px] font-semibold">
                <th className="px-3 py-2">Asset</th>
                <th className="px-3 py-2">Custodian</th>
                <th className="px-3 py-2">Department</th>
                <th className="px-3 py-2">Assigned Date</th>
                <th className="px-3 py-2">Expected Return</th>
                <th className="px-3 py-2 text-center">Action</th>
              </tr>
            </thead>
            <tbody>
              {active.loading ? (
                <tr><td colSpan={6} className="py-8 text-center"><Spinner label="Loading..." /></td></tr>
              ) : !(active.data ?? []).length ? (
                <tr><td colSpan={6} className="py-8 text-center text-ink-faint">No active allocations pending return.</td></tr>
              ) : (
                (active.data ?? []).map((a) => (
                  <tr key={a.id} className="border-b border-line/60">
                    <td className="px-3 py-2">
                      <Link href={assetPaths.assetDetail(a.assetId)} className="font-mono font-semibold text-blue-700 hover:underline">{a.assetTag}</Link>
                      <div className="text-[11px] text-ink-muted">{a.assetName}</div>
                    </td>
                    <td className="px-3 py-2 font-semibold">{a.employeeName}</td>
                    <td className="px-3 py-2">{a.department || "—"}</td>
                    <td className="px-3 py-2">{a.assignedDate}</td>
                    <td className="px-3 py-2">{a.expectedReturnDate || "—"}</td>
                    <td className="px-3 py-2 text-center">
                      <button
                        type="button"
                        onClick={() => setReturning(a)}
                        className="inline-flex items-center gap-1 rounded bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-700"
                      >
                        <RotateCcw className="size-3" /> Process Return
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Returned History */}
      <div className="overflow-hidden rounded-lg border border-line/80 bg-surface shadow-2xs">
        <div className="border-b border-line px-3 py-2 text-xs font-bold text-ink">
          Return History ({(returned.data ?? []).length})
        </div>
        <div className="overflow-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-left text-[11.5px] font-semibold">
                <th className="px-3 py-2">Asset</th>
                <th className="px-3 py-2">Returned By</th>
                <th className="px-3 py-2">Return Date</th>
                <th className="px-3 py-2">Return Condition</th>
                <th className="px-3 py-2">Receiving Officer</th>
                <th className="px-3 py-2">Inspection Notes</th>
              </tr>
            </thead>
            <tbody>
              {!(returned.data ?? []).length ? (
                <tr><td colSpan={6} className="py-8 text-center text-ink-faint">No return records yet.</td></tr>
              ) : (
                (returned.data ?? []).map((a) => (
                  <tr key={a.id} className="border-b border-line/60">
                    <td className="px-3 py-2 font-mono font-semibold">{a.assetTag} · {a.assetName}</td>
                    <td className="px-3 py-2">{a.employeeName}</td>
                    <td className="px-3 py-2">{a.returnedDate}</td>
                    <td className="px-3 py-2 font-semibold">{a.returnCondition}</td>
                    <td className="px-3 py-2">{a.receivingOfficer || "—"}</td>
                    <td className="px-3 py-2 text-ink-muted">{a.damageNotes || "No damage reported"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {returning && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-line bg-surface p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between border-b border-line pb-2.5">
              <div className="font-bold text-sm text-ink">Return Inspection: {returning.assetTag}</div>
              <button type="button" onClick={() => setReturning(null)} className="rounded p-1 text-ink-muted hover:bg-control">
                <X className="size-4" />
              </button>
            </div>
            <form onSubmit={submitReturn} className="space-y-3">
              <div>
                <label className={labelCls}>Return Date *</label>
                <input type="date" required value={returnDate} onChange={(e) => setReturnDate(e.target.value)} className={field} />
              </div>
              <div>
                <label className={labelCls}>Return Condition *</label>
                <select value={returnCondition} onChange={(e) => setReturnCondition(e.target.value)} className={field}>
                  {PHYSICAL_CONDITIONS.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div>
                <label className={labelCls}>Inspection / Damage Notes</label>
                <textarea rows={3} value={damageNotes} onChange={(e) => setDamageNotes(e.target.value)} className="w-full rounded-md border border-line bg-surface p-2 text-xs" placeholder="Accessories checked, condition remarks..." />
              </div>
              <div className="flex justify-end gap-2 border-t border-line pt-3">
                <button type="button" onClick={() => setReturning(null)} className="h-8 rounded-md border border-line px-4 text-xs">Cancel</button>
                <button type="submit" disabled={saving} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
                  {saving && <Spinner className="size-3.5" />} Confirm Return
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
