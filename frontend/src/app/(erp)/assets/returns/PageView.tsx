"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus, RotateCcw, Trash2, Wrench } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetPaths } from "@/features/assets/paths";
import { assetsApi } from "@/features/assets/services/assets.api";
import { PHYSICAL_CONDITIONS, type AssetAssignmentDto } from "@/features/assets/types";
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
  /** Narrows the assignment list to one custodian (e.g. exit clearance). */
  custodian: "",
  returnedDate: new Date().toISOString().slice(0, 10),
  receivingOfficer: "",
});

interface ReturnRow {
  assignmentId: string;
  returnCondition: string;
  damageNotes: string;
}

export default function AssetReturnsPage() {
  const [viewMode, setViewMode] = useState<"list" | "create">("list");
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [rows, setRows] = useState<ReturnRow[]>([]);

  const active = useResource("asset-assignments-active", () => assetsApi.listAssignments("ACTIVE"));
  const returned = useResource("asset-assignments-returned", () => assetsApi.listAssignments("RETURNED"));

  const activeList = active.data ?? [];
  const returnedList = returned.data ?? [];
  const byId = new Map(activeList.map((a) => [a.id, a]));
  const custodians = [...new Set(activeList.map((a) => a.employeeName))].sort((a, b) => a.localeCompare(b));
  const pickable = activeList.filter((a) => (!form.custodian || a.employeeName === form.custodian) && !rows.some((r) => r.assignmentId === a.id));

  const rowFor = (a: AssetAssignmentDto): ReturnRow => ({ assignmentId: a.id, returnCondition: a.handoverCondition || "GOOD", damageNotes: "" });
  const addRow = (id: string) => {
    const a = byId.get(id);
    if (a) setRows((prev) => [...prev, rowFor(a)]);
  };
  const updateRow = (id: string, patch: Partial<ReturnRow>) => setRows((prev) => prev.map((r) => (r.assignmentId === id ? { ...r, ...patch } : r)));

  // A link with ?assignmentId= opens the form with that assignment, once the list has loaded.
  const [pendingId, setPendingId] = useState("");
  useUrlPrefill((sp) => {
    if (sp.get("create") === "1") {
      setViewMode("create");
      setPendingId(sp.get("assignmentId") ?? "");
    }
  });
  if (pendingId && active.data) {
    const a = byId.get(pendingId);
    setPendingId("");
    if (a) setRows([rowFor(a)]);
  }

  const openReturnFor = (a: AssetAssignmentDto) => {
    setForm({ ...emptyForm(), custodian: a.employeeName });
    setRows([rowFor(a)]);
    setViewMode("create");
  };

  const submit = async (keepOpen: boolean) => {
    if (!rows.length) {
      toast.error("Add at least one allocated asset to return.");
      return;
    }
    const early = rows.map((r) => byId.get(r.assignmentId)).find((a) => a && form.returnedDate < a.assignedDate);
    if (early) {
      toast.error(`${early.assetTag}: the return date is before it was assigned (${early.assignedDate}).`);
      return;
    }
    setSaving(true);
    try {
      await assetsApi.returnAsset({
        items: rows.map((r) => ({ assignmentId: r.assignmentId, returnCondition: r.returnCondition, damageNotes: r.damageNotes })),
        returnedDate: form.returnedDate,
        receivingOfficer: form.receivingOfficer || undefined,
      });
      toast.success(rows.length > 1 ? `${rows.length} assets returned & marked Available!` : `Asset ${byId.get(rows[0].assignmentId)?.assetTag ?? ""} returned & marked Available!`);
      setForm(emptyForm());
      setRows([]);
      active.reload();
      returned.reload();
      if (!keepOpen) setViewMode("list");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Return failed");
    } finally {
      setSaving(false);
    }
  };

  const embeddedColumns: AssetTableColumn<AssetAssignmentDto>[] = [
    {
      key: "tag",
      header: "Asset",
      render: (a) => (
        <div>
          <Link href={assetPaths.assetDetail(a.assetId)} className="font-mono font-semibold text-blue-700 dark:text-blue-400 hover:underline">
            {a.assetTag}
          </Link>
          <div className="text-[11px] text-ink-muted">{a.assetName}</div>
        </div>
      ),
    },
    { key: "by", header: "Returned By", render: (a) => <span className="font-semibold text-ink">{a.employeeName}</span> },
    { key: "date", header: "Return Date", render: (a) => a.returnedDate || "—" },
    { key: "cond", header: "Condition", render: (a) => <AssetStatusPill status={a.returnCondition || "GOOD"} /> },
    { key: "officer", header: "Receiving Officer", render: (a) => a.receivingOfficer || "—" },
    { key: "notes", header: "Inspection Notes", render: (a) => a.damageNotes || "No damage reported" },
  ];

  if (viewMode === "create") {
    return (
      <AssetPageShell>
        <AssetFormHeader
          title="Process Asset Return & Clearance"
          badge={rows.length ? `${rows.length} asset${rows.length > 1 ? "s" : ""}` : undefined}
          onBack={() => setViewMode("list")}
          onSave={() => submit(false)}
          onSaveAndNew={() => submit(true)}
          saving={saving}
          saveLabel="Confirm Return"
        />

        <AssetSectionCard title="Return Details">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <AssetField label="Custodian">
              <select value={form.custodian} onChange={(e) => setForm({ ...form, custodian: e.target.value })} className={assetSelectCls}>
                <option value="">All custodians</option>
                {custodians.map((name) => (
                  <option key={name} value={name}>{name}</option>
                ))}
              </select>
            </AssetField>

            <AssetField label="Return Date" required>
              <input type="date" value={form.returnedDate} onChange={(e) => setForm({ ...form, returnedDate: e.target.value })} className={assetInputCls} />
            </AssetField>

            <AssetField label="Receiving Officer">
              <input
                value={form.receivingOfficer}
                onChange={(e) => setForm({ ...form, receivingOfficer: e.target.value })}
                placeholder="Defaults to current user"
                className={assetInputCls}
              />
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard
          title={`Assets Being Returned (${rows.length})`}
          headerRight={
            form.custodian && pickable.length > 0 ? (
              <button
                type="button"
                onClick={() => setRows((prev) => [...prev, ...pickable.map(rowFor)])}
                className="inline-flex h-7 items-center gap-1 rounded bg-blue-600 px-2.5 text-[11px] font-semibold text-white hover:bg-blue-700"
              >
                <Plus className="size-3.5" /> Add all of {form.custodian} ({pickable.length})
              </button>
            ) : undefined
          }
        >
          <div className="space-y-2">
            <select aria-label="Add allocated asset" value="" onChange={(e) => e.target.value && addRow(e.target.value)} className={assetSelectCls}>
              <option value="">Add allocated asset ({pickable.length} available)</option>
              {pickable.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.assetTag} — {a.assetName} (Custodian: {a.employeeName})
                </option>
              ))}
            </select>

            {rows.length > 0 ? (
              <div className="overflow-x-auto rounded border border-line">
                <table className="w-full min-w-[760px] border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-line bg-[#edf3fb] text-left text-[11px] font-semibold dark:bg-blue-950/40">
                      <th className="w-10 px-2 py-1.5 text-center">#</th>
                      <th className="px-2 py-1.5">Asset</th>
                      <th className="px-2 py-1.5">Custodian</th>
                      <th className="px-2 py-1.5">Assigned</th>
                      <th className="w-40 px-2 py-1.5">Return Condition</th>
                      <th className="px-2 py-1.5">Inspection / Damage Notes</th>
                      <th className="w-12 px-2 py-1.5">
                        <span className="sr-only">Remove</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, index) => {
                      const a = byId.get(r.assignmentId);
                      return (
                        <tr key={r.assignmentId} className="border-b border-line/60 last:border-0">
                          <td className="px-2 py-1 text-center text-ink-faint">{index + 1}</td>
                          <td className="px-2 py-1">
                            <div className="font-mono font-semibold text-blue-700 dark:text-blue-400">{a?.assetTag ?? "—"}</div>
                            <div className="text-[11px] text-ink-muted">{a?.assetName}</div>
                          </td>
                          <td className="px-2 py-1 text-ink">{a?.employeeName ?? "—"}</td>
                          <td className="px-2 py-1 text-ink-muted">{a?.assignedDate ?? "—"}</td>
                          <td className="px-2 py-1">
                            <select
                              aria-label={`Return condition of ${a?.assetTag ?? "asset"}`}
                              value={r.returnCondition}
                              onChange={(e) => updateRow(r.assignmentId, { returnCondition: e.target.value })}
                              className={assetSelectCls}
                            >
                              {PHYSICAL_CONDITIONS.map((c) => <option key={c} value={c}>{c}</option>)}
                            </select>
                          </td>
                          <td className="px-2 py-1">
                            <input
                              aria-label={`Notes for ${a?.assetTag ?? "asset"}`}
                              value={r.damageNotes}
                              onChange={(e) => updateRow(r.assignmentId, { damageNotes: e.target.value })}
                              placeholder="Accessories checked, condition remarks..."
                              className={assetInputCls}
                            />
                          </td>
                          <td className="px-2 py-1 text-center">
                            <button
                              type="button"
                              onClick={() => setRows((prev) => prev.filter((x) => x.assignmentId !== r.assignmentId))}
                              aria-label={`Remove ${a?.assetTag ?? "asset"}`}
                              className="inline-flex size-7 items-center justify-center rounded text-ink-faint hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10"
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-[11px] text-ink-faint">No asset added yet. Pick a custodian and add their assets, or choose from the list above.</p>
            )}
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Return History" noPadding>
          <AssetDataTable columns={embeddedColumns} rows={returnedList} loading={returned.loading} emptyText="No return records yet." />
        </AssetSectionCard>
      </AssetPageShell>
    );
  }

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-4 text-ink">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[15px] font-bold text-ink">Asset Returns &amp; Clearance</h1>
          <p className="text-[11px] text-ink-muted">Process employee asset check-ins, condition inspection, and exit clearance</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setForm(emptyForm());
            setRows([]);
            setViewMode("create");
          }}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700 shadow-2xs"
        >
          <Plus className="size-3.5" /> Process Return
        </button>
      </div>

      {/* Currently Allocated (Pending Return) */}
      <div className="overflow-hidden rounded-lg border border-line/80 bg-surface shadow-2xs">
        <div className="border-b border-line px-3 py-2 text-xs font-bold text-ink">
          Currently Allocated Assets ({activeList.length})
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
              ) : !activeList.length ? (
                <tr><td colSpan={6} className="py-8 text-center text-ink-faint">No active allocations pending return.</td></tr>
              ) : (
                activeList.map((a) => (
                  <tr key={a.id} className="border-b border-line/60 hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                    <td className="px-3 py-2">
                      <Link href={assetPaths.assetDetail(a.assetId)} className="font-mono font-semibold text-blue-700 dark:text-blue-400 hover:underline">{a.assetTag}</Link>
                      <div className="text-[11px] text-ink-muted">{a.assetName}</div>
                    </td>
                    <td className="px-3 py-2 font-semibold">{a.employeeName}</td>
                    <td className="px-3 py-2">{a.department || "—"}</td>
                    <td className="px-3 py-2">{a.assignedDate}</td>
                    <td className="px-3 py-2">{a.expectedReturnDate || "—"}</td>
                    <td className="px-3 py-2 text-center">
                      <button
                        type="button"
                        onClick={() => openReturnFor(a)}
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
          Return History ({returnedList.length})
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
                <th className="px-3 py-2 text-center">Next Step</th>
              </tr>
            </thead>
            <tbody>
              {!returnedList.length ? (
                <tr><td colSpan={7} className="py-8 text-center text-ink-faint">No return records yet.</td></tr>
              ) : (
                returnedList.map((a) => (
                  <tr key={a.id} className="border-b border-line/60 hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                    <td className="px-3 py-2">
                      <Link href={assetPaths.assetDetail(a.assetId)} className="font-mono font-semibold text-blue-700 dark:text-blue-400 hover:underline">
                        {a.assetTag}
                      </Link>
                      <span className="ml-1.5 text-ink-muted">{a.assetName}</span>
                    </td>
                    <td className="px-3 py-2">{a.employeeName}</td>
                    <td className="px-3 py-2">{a.returnedDate}</td>
                    <td className="px-3 py-2 font-semibold">{a.returnCondition}</td>
                    <td className="px-3 py-2">{a.receivingOfficer || "—"}</td>
                    <td className="px-3 py-2 text-ink-muted">{a.damageNotes || "No damage reported"}</td>
                    <td className="px-3 py-2 text-center">
                      {a.returnCondition === "DAMAGED" || a.returnCondition === "POOR" || a.returnCondition === "UNSERVICEABLE" ? (
                        <Link
                          href={`${assetPaths.maintenance}?create=1&assetId=${encodeURIComponent(a.assetId)}&problem=${encodeURIComponent(a.damageNotes || `Returned in ${a.returnCondition} condition`)}`}
                          className="inline-flex items-center gap-1 rounded bg-amber-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
                        >
                          <Wrench className="size-3" /> Open Repair
                        </Link>
                      ) : (
                        <span className="text-[11px] text-emerald-600 font-medium">Available</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
