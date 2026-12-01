"use client";

import { useState } from "react";
import Link from "next/link";
import { CheckCircle2, Plus, Wrench } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetPaths } from "@/features/assets/paths";
import { assetsApi } from "@/features/assets/services/assets.api";
import { AUDIT_RESULTS, PHYSICAL_CONDITIONS, type AssetAuditDto } from "@/features/assets/types";
import {
  AssetDataTable,
  AssetField,
  AssetFormHeader,
  AssetPageShell,
  AssetSectionCard,
  AssetStatusPill,
  assetInputCls,
  assetSelectCls,
  useUrlPrefill,
  type AssetTableColumn,
} from "@/features/assets/components/AssetErpUi";

const emptyForm = () => ({
  title: "",
  officeId: "",
  locationId: "",
  auditDate: new Date().toISOString().slice(0, 10),
  auditorName: "",
  remarks: "",
});

export default function AssetAuditPage() {
  const [viewMode, setViewMode] = useState<"list" | "create">("list");
  const [saving, setSaving] = useState(false);
  const [selectedAuditId, setSelectedAuditId] = useState<string>("");
  const [form, setForm] = useState(emptyForm);

  useUrlPrefill((sp) => {
    if (sp.get("create") === "1") setViewMode("create");
  });

  const masters = useResource("asset-masters", () => assetsApi.masters());
  const audits = useResource("asset-audits-list", () => assetsApi.listAudits());

  const list = audits.data ?? [];
  const activeAudit = list.find((a) => a.id === selectedAuditId) ?? list[0] ?? null;
  const scopedLocations = form.officeId
    ? (masters.data?.locations ?? []).filter((l) => !l.officeId || l.officeId === form.officeId)
    : masters.data?.locations ?? [];

  const submit = async (keepOpen: boolean) => {
    if (!form.title.trim()) {
      toast.error("Audit Session Title is required.");
      return;
    }
    setSaving(true);
    try {
      const created = await assetsApi.createAudit(form);
      toast.success(`Audit session ${created.auditNo} created with ${created.items.length} assets!`);
      setSelectedAuditId(created.id);
      setForm(emptyForm());
      audits.reload();
      if (!keepOpen) setViewMode("list");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create audit session");
    } finally {
      setSaving(false);
    }
  };

  const verifyItem = async (itemId: string, result: string, physicalCondition?: string) => {
    try {
      await assetsApi.verifyAuditItem({ itemId, result, physicalCondition });
      toast.success(`Item marked ${result.replace(/_/g, " ")} & synced to registry`);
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

  const embeddedColumns: AssetTableColumn<AssetAuditDto>[] = [
    { key: "no", header: "Audit No", render: (a) => <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">{a.auditNo}</span> },
    { key: "title", header: "Title", render: (a) => <span className="font-semibold text-ink">{a.title}</span> },
    { key: "scope", header: "Scope", render: (a) => `${a.officeName || "All Branches"} / ${a.locationName || "All Locations"}` },
    { key: "auditor", header: "Auditor", render: (a) => a.auditorName || "—" },
    { key: "date", header: "Audit Date", render: (a) => a.auditDate },
    {
      key: "progress",
      header: "Progress",
      render: (a) => {
        const verified = a.items.filter((i) => i.result !== "PENDING_VERIFICATION").length;
        return `${verified} / ${a.items.length}`;
      },
    },
    { key: "status", header: "Status", render: (a) => <AssetStatusPill status={a.status} /> },
  ];

  if (viewMode === "create") {
    return (
      <AssetPageShell>
        <AssetFormHeader
          title="Start Physical Audit Session"
          onBack={() => setViewMode("list")}
          onSave={() => submit(false)}
          onSaveAndNew={() => submit(true)}
          saving={saving}
        />

        <AssetSectionCard title="Audit Session Scope & Details">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <AssetField label="Audit Session Title" required className="sm:col-span-2">
              <input
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="e.g. Q4 2026 Head Office Physical Audit"
                className={assetInputCls}
              />
            </AssetField>

            <AssetField label="Audit Date" required>
              <input type="date" value={form.auditDate} onChange={(e) => setForm({ ...form, auditDate: e.target.value })} className={assetInputCls} />
            </AssetField>

            <AssetField label="Lead Auditor">
              <input value={form.auditorName} onChange={(e) => setForm({ ...form, auditorName: e.target.value })} placeholder="Auditor Name" className={assetInputCls} />
            </AssetField>

            <AssetField label="Branch / Office Scope">
              <select value={form.officeId} onChange={(e) => setForm({ ...form, officeId: e.target.value, locationId: "" })} className={assetSelectCls}>
                <option value="">All Branches</option>
                {(masters.data?.offices ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            </AssetField>

            <AssetField label="Location Scope">
              <select value={form.locationId} onChange={(e) => setForm({ ...form, locationId: e.target.value })} className={assetSelectCls}>
                <option value="">All Locations</option>
                {scopedLocations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </AssetField>

            <AssetField label="Remarks" className="sm:col-span-2">
              <input value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} placeholder="Audit instructions or scope notes..." className={assetInputCls} />
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Physical Audit Sessions" noPadding>
          <AssetDataTable columns={embeddedColumns} rows={list} loading={audits.loading} emptyText="No physical audit sessions yet." />
        </AssetSectionCard>
      </AssetPageShell>
    );
  }

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-4 text-ink">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[15px] font-bold text-ink">Asset Audit &amp; Physical Verification</h1>
          <p className="text-[11px] text-ink-muted">Verify physical assets against ERP registry, flag discrepancies, and reconcile</p>
        </div>
        <button
          type="button"
          onClick={() => setViewMode("create")}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700 shadow-2xs"
        >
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
                      <th className="px-3 py-2 text-center">Follow-up</th>
                    </tr>
                  </thead>
                  <tbody>
                    {!activeAudit.items.length ? (
                      <tr><td colSpan={7} className="py-10 text-center text-ink-faint">No assets found in this audit scope.</td></tr>
                    ) : (
                      activeAudit.items.map((it) => {
                        const needsRepair =
                          it.result === "DAMAGED" ||
                          it.physicalCondition === "DAMAGED" ||
                          it.physicalCondition === "POOR" ||
                          it.physicalCondition === "UNSERVICEABLE";
                        return (
                          <tr key={it.id} className="border-b border-line/60 hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                            <td className="px-3 py-2 font-mono font-semibold text-blue-700 dark:text-blue-400">
                              {it.assetId ? (
                                <Link href={assetPaths.assetDetail(it.assetId)} className="hover:underline">{it.assetTag}</Link>
                              ) : (
                                it.assetTag
                              )}
                            </td>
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
                            <td className="px-3 py-2 text-center">
                              {needsRepair && it.assetId ? (
                                <Link
                                  href={`${assetPaths.maintenance}?create=1&assetId=${encodeURIComponent(it.assetId)}&problem=${encodeURIComponent(`Flagged during Audit ${activeAudit.auditNo} (${it.physicalCondition || it.result})`)}`}
                                  className="inline-flex items-center gap-1 rounded bg-amber-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
                                >
                                  <Wrench className="size-3" /> Repair
                                </Link>
                              ) : (
                                <span className="text-[11px] text-ink-faint">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
