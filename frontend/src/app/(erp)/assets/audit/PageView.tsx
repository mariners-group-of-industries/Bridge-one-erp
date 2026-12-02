"use client";

import { useState } from "react";
import Link from "next/link";
import { Ban, CheckCircle2, ExternalLink, Eye, Plus, Printer, Wrench } from "lucide-react";
import { AssetPrintModal, fmtDate, type AssetPrintSpec } from "@/features/assets/components/AssetDocs";
import { AssetConfirm, AssetDetailModal, AssetIconAction, AssetRowActions, type DetailSpec } from "@/features/assets/components/AssetRowKit";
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

  const [viewSpec, setViewSpec] = useState<DetailSpec | null>(null);
  const [printSpec, setPrintSpec] = useState<AssetPrintSpec | null>(null);
  const [cancellingAudit, setCancellingAudit] = useState<AssetAuditDto | null>(null);
  /** Audit report: every asset in scope with what was found. */
  const printAudit = (a: AssetAuditDto) =>
    setPrintSpec({
      title: "Physical Asset Audit Report",
      officeName: a.officeName,
      metaLeft: [
        ["Audit No", a.auditNo],
        ["Title", a.title],
        ["Audit Date", fmtDate(a.auditDate)],
        ["Auditor", a.auditorName],
      ],
      metaRight: [
        ["Office", a.officeName ?? ""],
        ["Location", a.locationName ?? ""],
        ["Status", a.status.replace(/_/g, " ")],
        ["Checked", `${a.items.filter((i) => i.result !== "PENDING_VERIFICATION").length} / ${a.items.length}`],
      ],
      columns: [
        { header: "SL", align: "center", widthClass: "w-10" },
        { header: "Asset Tag" },
        { header: "Asset Name" },
        { header: "Expected Location" },
        { header: "Expected Custodian" },
        { header: "Condition" },
        { header: "Result" },
      ],
      rows: a.items.map((it, i) => [i + 1, it.assetTag, it.assetName, it.expectedLocation ?? "", it.expectedCustodian ?? "", it.physicalCondition ?? "", it.result.replace(/_/g, " ")]),
      signatures: [{ roleLabel: "Auditor", name: a.auditorName }, { roleLabel: "Store / Custodian" }, { roleLabel: "Approved By" }],
    });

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
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => printAudit(activeAudit)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-xs font-semibold text-ink hover:bg-control"
                  >
                    <Printer className="size-3.5" /> Print Report
                  </button>
                  {activeAudit.status === "IN_PROGRESS" && (
                    <>
                      <button
                        type="button"
                        onClick={() => setCancellingAudit(activeAudit)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-rose-300 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-500/10"
                      >
                        <Ban className="size-3.5" /> Cancel Session
                      </button>
                      <button
                        type="button"
                        onClick={() => completeAudit(activeAudit.id)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-md bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        <CheckCircle2 className="size-3.5" /> Complete Audit
                      </button>
                    </>
                  )}
                </div>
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
                      <th className="px-3 py-2 text-center whitespace-nowrap">Action</th>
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
                                disabled={activeAudit.status !== "IN_PROGRESS"}
                                onChange={(e) => verifyItem(it.id, it.result === "PENDING_VERIFICATION" ? "VERIFIED" : it.result, e.target.value)}
                                className="h-7 rounded border border-line bg-surface px-2 text-[11px]"
                              >
                                {PHYSICAL_CONDITIONS.map((c) => <option key={c} value={c}>{c}</option>)}
                              </select>
                            </td>
                            <td className="px-3 py-2">
                              <select
                                value={it.result}
                                disabled={activeAudit.status !== "IN_PROGRESS"}
                                onChange={(e) => verifyItem(it.id, e.target.value, it.physicalCondition ?? undefined)}
                                className="h-7 rounded border border-line bg-surface px-2 text-[11px] font-semibold"
                              >
                                {AUDIT_RESULTS.map((r) => (
                                  <option key={r} value={r}>{r.replace(/_/g, " ")}</option>
                                ))}
                              </select>
                            </td>
                            <td className="px-2 py-2 text-center whitespace-nowrap">
                              <AssetRowActions>
                                <AssetIconAction
                                  icon={<Eye />}
                                  label={`View audit item ${it.assetTag}`}
                                  tone="primary"
                                  onClick={() =>
                                    setViewSpec({
                                      title: `Audit Verification — ${it.assetTag}`,
                                      subtitle: `${activeAudit.auditNo} · ${activeAudit.title}`,
                                      openHref: it.assetId ? assetPaths.assetDetail(it.assetId) : undefined,
                                      info: [
                                        ["Asset Tag", it.assetTag],
                                        ["Asset Name", it.assetName],
                                        ["Expected Location", it.expectedLocation ?? "—"],
                                        ["Expected Custodian", it.expectedCustodian ?? "Unassigned"],
                                        ["Physical Condition", it.physicalCondition ?? "GOOD"],
                                        ["Audit Result", it.result.replace(/_/g, " ")],
                                        ["Verified At", it.verifiedAt ? fmtDate(it.verifiedAt) : "Pending"],
                                        ["Remarks", it.remarks ?? "—"],
                                      ],
                                    })
                                  }
                                />
                                {activeAudit.status === "IN_PROGRESS" && it.result === "PENDING_VERIFICATION" && (
                                  <AssetIconAction
                                    icon={<CheckCircle2 />}
                                    label={`Quick Verify ${it.assetTag}`}
                                    tone="success"
                                    onClick={() => verifyItem(it.id, "VERIFIED", it.physicalCondition ?? "GOOD")}
                                  />
                                )}
                                {it.assetId && (
                                  <AssetIconAction
                                    icon={<Wrench />}
                                    label={needsRepair ? `Create Repair Work Order (${it.physicalCondition || it.result})` : "Log Maintenance Work Order"}
                                    tone={needsRepair ? "warn" : "neutral"}
                                    href={`${assetPaths.maintenance}?create=1&assetId=${encodeURIComponent(it.assetId)}&problem=${encodeURIComponent(`Flagged during Audit ${activeAudit.auditNo} (${it.physicalCondition || it.result})`)}`}
                                  />
                                )}
                                {it.assetId && (
                                  <AssetIconAction
                                    icon={<ExternalLink />}
                                    label={`Open profile for ${it.assetTag}`}
                                    tone="neutral"
                                    href={assetPaths.assetDetail(it.assetId)}
                                  />
                                )}
                              </AssetRowActions>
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
      <AssetDetailModal spec={viewSpec} onClose={() => setViewSpec(null)} />
      <AssetPrintModal spec={printSpec} onClose={() => setPrintSpec(null)} />
      <AssetConfirm
        open={!!cancellingAudit}
        question={`Cancel audit ${cancellingAudit?.auditNo ?? ""}?`}
        detail="A cancelled audit keeps what was recorded but can no longer be changed or completed."
        onNo={() => setCancellingAudit(null)}
        onYes={async () => {
          if (!cancellingAudit) return;
          try {
            await assetsApi.updateAuditStatus({ auditId: cancellingAudit.id, auditStatus: "CANCELLED" });
            toast.success("Audit session cancelled");
            setCancellingAudit(null);
            audits.reload();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Cancel failed");
          }
        }}
      />
    </div>
  );
}
