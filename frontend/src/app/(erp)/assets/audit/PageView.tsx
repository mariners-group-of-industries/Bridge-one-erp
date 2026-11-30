"use client";

import { useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetsApi } from "@/features/assets/services/assets.api";
import {
  AUDIT_RESULTS,
  PHYSICAL_CONDITIONS,
  type AssetAuditItemDto,
} from "@/features/assets/types";
import {
  AssetDataTable,
  AssetField,
  AssetFormHeader,
  AssetListHeader,
  AssetPageShell,
  AssetSectionCard,
  AssetStatusPill,
  assetInputCls,
  assetSelectCls,
  type AssetTableColumn,
} from "@/features/assets/components/AssetErpUi";

const initialForm = () => ({
  title: "",
  officeId: "",
  locationId: "",
  auditDate: new Date().toISOString().slice(0, 10),
  auditorName: "",
  remarks: "",
});

export default function AssetAuditPage() {
  const [createMode, setCreateMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selectedAuditId, setSelectedAuditId] = useState<string>("");
  const [form, setForm] = useState(initialForm);

  const masters = useResource("asset-masters", () => assetsApi.masters());
  const audits = useResource("asset-audits-list", () => assetsApi.listAudits());

  const list = audits.data ?? [];
  const activeAudit = list.find((a) => a.id === selectedAuditId) ?? list[0] ?? null;

  const handleSave = async (keepOpen: boolean) => {
    if (!form.title.trim()) {
      toast.error("Audit Title is required.");
      return;
    }
    setSaving(true);
    try {
      const created = await assetsApi.createAudit(form);
      toast.success(`Audit session ${created.auditNo} created with ${created.items.length} assets!`);
      setSelectedAuditId(created.id);
      setForm(initialForm());
      audits.reload();
      if (!keepOpen) setCreateMode(false);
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

  const itemColumns: AssetTableColumn<AssetAuditItemDto>[] = [
    {
      key: "tag",
      header: "Asset Tag",
      render: (it) => <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">{it.assetTag}</span>,
    },
    {
      key: "name",
      header: "Asset Name",
      render: (it) => <span className="font-semibold text-ink dark:text-slate-100">{it.assetName}</span>,
    },
    {
      key: "loc",
      header: "Expected Location",
      render: (it) => <span>{it.expectedLocation || "—"}</span>,
    },
    {
      key: "cust",
      header: "Expected Custodian",
      render: (it) => <span>{it.expectedCustodian || "Unassigned"}</span>,
    },
    {
      key: "cond",
      header: "Physical Condition",
      align: "center",
      render: (it) => (
        <select
          value={it.physicalCondition || "GOOD"}
          onChange={(e) =>
            verifyItem(it.id, it.result === "PENDING_VERIFICATION" ? "VERIFIED" : it.result, e.target.value)
          }
          className="h-7 rounded border border-line-strong dark:border-slate-700 bg-surface dark:bg-slate-800 px-2 text-[11px]"
        >
          {PHYSICAL_CONDITIONS.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      ),
    },
    {
      key: "result",
      header: "Audit Result",
      align: "center",
      render: (it) => (
        <select
          value={it.result}
          onChange={(e) => verifyItem(it.id, e.target.value, it.physicalCondition ?? undefined)}
          className="h-7 rounded border border-line-strong dark:border-slate-700 bg-surface dark:bg-slate-800 px-2 text-[11px] font-semibold"
        >
          {AUDIT_RESULTS.map((r) => (
            <option key={r} value={r}>
              {r.replace(/_/g, " ")}
            </option>
          ))}
        </select>
      ),
    },
  ];

  if (createMode) {
    return (
      <AssetPageShell>
        <AssetFormHeader
          title="Create Physical Audit Session"
          onBack={() => setCreateMode(false)}
          onSave={() => handleSave(false)}
          onSaveAndNew={() => handleSave(true)}
          saving={saving}
          saveLabel="Create Session"
        />

        <AssetSectionCard title="Basic Information">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <AssetField label="Audit Title" required className="lg:col-span-2">
              <input
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="e.g. Q4 2026 Head Office Physical Audit"
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Branch / Office Scope">
              <select
                value={form.officeId}
                onChange={(e) => setForm({ ...form, officeId: e.target.value })}
                className={assetSelectCls}
              >
                <option value="">All Branches</option>
                {(masters.data?.offices ?? []).map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </AssetField>
            <AssetField label="Location Scope">
              <select
                value={form.locationId}
                onChange={(e) => setForm({ ...form, locationId: e.target.value })}
                className={assetSelectCls}
              >
                <option value="">All Locations</option>
                {(masters.data?.locations ?? []).map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </AssetField>
            <AssetField label="Audit Date">
              <input
                type="date"
                value={form.auditDate}
                onChange={(e) => setForm({ ...form, auditDate: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Lead Auditor">
              <input
                value={form.auditorName}
                onChange={(e) => setForm({ ...form, auditorName: e.target.value })}
                placeholder="Auditor Name"
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Remarks" className="lg:col-span-6">
              <input
                value={form.remarks}
                onChange={(e) => setForm({ ...form, remarks: e.target.value })}
                placeholder="Audit instructions or scope notes..."
                className={assetInputCls}
              />
            </AssetField>
          </div>
        </AssetSectionCard>

        {activeAudit && (
          <AssetSectionCard title={`Audit Items — ${activeAudit.auditNo}`} collapsible={false}>
            <AssetDataTable
              columns={itemColumns}
              rows={activeAudit.items}
              loading={audits.loading}
              emptyText="No assets found in this audit scope."
            />
          </AssetSectionCard>
        )}
      </AssetPageShell>
    );
  }

  return (
    <AssetPageShell>
      <AssetListHeader
        title="Asset Audit & Physical Verification"
        subtitle="Verify physical assets against ERP registry, flag discrepancies, and reconcile"
        count={list.length}
        createLabel="Start Audit Session"
        onCreate={() => setCreateMode(true)}
      />

      {!list.length && !audits.loading ? (
        <AssetSectionCard title="Audit Sessions" collapsible={false}>
          <div className="py-10 text-center text-xs text-ink-faint">
            No physical audit sessions yet. Click &ldquo;Start Audit Session&rdquo; to begin verifying your assets.
          </div>
        </AssetSectionCard>
      ) : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-4">
          <div className="space-y-2">
            {list.map((a) => {
              const verified = a.items.filter((i) => i.result !== "PENDING_VERIFICATION").length;
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => setSelectedAuditId(a.id)}
                  className={`w-full rounded border p-3 text-left text-xs transition ${
                    activeAudit?.id === a.id
                      ? "border-blue-600 bg-grid-head/70 dark:bg-blue-950/40 shadow-2xs"
                      : "border-line bg-surface dark:bg-slate-900 hover:bg-control dark:hover:bg-slate-800"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-blue-700 dark:text-blue-400">{a.auditNo}</span>
                    <AssetStatusPill status={a.status} />
                  </div>
                  <div className="mt-1 font-semibold text-ink dark:text-slate-100">{a.title}</div>
                  <div className="mt-1 text-[11px] text-ink-muted">
                    {a.officeName} · {verified}/{a.items.length} checked
                  </div>
                </button>
              );
            })}
          </div>

          {activeAudit && (
            <div className="lg:col-span-3">
              <AssetSectionCard
                title={`${activeAudit.title} (${activeAudit.auditNo})`}
                collapsible={false}
                headerRight={
                  activeAudit.status !== "COMPLETED" ? (
                    <button
                      type="button"
                      onClick={() => completeAudit(activeAudit.id)}
                      className="inline-flex h-7 items-center gap-1 rounded bg-emerald-600 px-3 text-[11px] font-semibold text-white hover:bg-emerald-700 transition"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> Complete Audit
                    </button>
                  ) : (
                    <AssetStatusPill status="COMPLETED" />
                  )
                }
              >
                <p className="text-[11px] text-ink-muted mb-3">
                  Auditor: <strong>{activeAudit.auditorName || "—"}</strong> · Scope:{" "}
                  <strong>
                    {activeAudit.officeName} / {activeAudit.locationName}
                  </strong>{" "}
                  · Date: <strong>{activeAudit.auditDate}</strong>
                </p>
                <AssetDataTable
                  columns={itemColumns}
                  rows={activeAudit.items}
                  loading={audits.loading}
                  emptyText="No assets found in this audit scope."
                />
              </AssetSectionCard>
            </div>
          )}
        </div>
      )}
    </AssetPageShell>
  );
}
