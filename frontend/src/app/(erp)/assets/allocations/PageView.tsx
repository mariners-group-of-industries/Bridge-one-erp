"use client";

import { useState } from "react";
import Link from "next/link";
import { Eye, Plus, RotateCcw } from "lucide-react";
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
import { AssetMultiPicker } from "@/features/assets/components/AssetMultiPicker";
import { AssetPrintButton, AssetPrintModal, fmtDate, type AssetPrintSpec } from "@/features/assets/components/AssetDocs";
import { AssetDetailModal, AssetIconAction, AssetRowActions, type DetailSpec } from "@/features/assets/components/AssetRowKit";

const emptyForm = () => ({
  requisitionId: "",
  filterCategoryId: "",
  assetIds: [] as string[],
  employeeId: "",
  employeeName: "",
  department: "",
  locationId: "",
  assignedDate: new Date().toISOString().slice(0, 10),
  expectedReturnDate: "",
  /** "" keeps each asset's own condition. */
  handoverCondition: "",
  accessories: "",
  acknowledged: true,
  remarks: "",
});

export default function AssetAllocationsPage() {
  const [viewMode, setViewMode] = useState<"list" | "create">("list");
  const [viewSpec, setViewSpec] = useState<DetailSpec | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [printSpec, setPrintSpec] = useState<AssetPrintSpec | null>(null);

  /** Asset handover slip: what the custodian received, in what condition, signed by both sides. */
  const printHandover = (a: AssetAssignmentDto) =>
    setPrintSpec({
      title: "Asset Handover Slip",
      officeName: a.locationName ?? null,
      metaLeft: [
        ["Custodian", a.employeeName],
        ["Department", a.department ?? ""],
        ["Handover Date", fmtDate(a.assignedDate)],
        ["Expected Return", fmtDate(a.expectedReturnDate)],
      ],
      metaRight: [
        ["Location", a.locationName ?? ""],
        ["Status", a.status],
        ["Returned On", fmtDate(a.returnedDate)],
        ["Prepared By", a.createdBy ?? ""],
      ],
      columns: [
        { header: "SL", align: "center", widthClass: "w-10" },
        { header: "Asset Tag" },
        { header: "Asset Name" },
        { header: "Condition at Handover" },
        { header: "Accessories" },
      ],
      rows: [[1, a.assetTag ?? "", a.assetName ?? "", a.handoverCondition, a.accessories ?? ""]],
      signatures: [{ roleLabel: "Handed Over By", name: a.createdBy ?? "" }, { roleLabel: "Received By (Custodian)", name: a.employeeName }, { roleLabel: "Witness" }],
    });

  useUrlPrefill((sp) => {
    if (sp.get("create") === "1") {
      setViewMode("create");
      const assetId = sp.get("assetId") ?? "";
      const requisitionId = sp.get("requisitionId") ?? "";
      const employeeName = sp.get("employeeName") ?? "";
      const department = sp.get("department") ?? "";
      const categoryId = sp.get("categoryId") ?? "";
      if (assetId || requisitionId || employeeName || department || categoryId) {
        setForm((f) => ({
          ...f,
          assetIds: assetId ? [assetId] : f.assetIds,
          requisitionId: requisitionId || f.requisitionId,
          employeeName: employeeName || f.employeeName,
          department: department || f.department,
          filterCategoryId: categoryId || f.filterCategoryId,
        }));
      }
    }
  });

  const masters = useResource("asset-masters", () => assetsApi.masters());
  const availableAssets = useResource("available-assets-active", () =>
    assetsApi.listAssets({ allocationStatus: "AVAILABLE", lifecycleStatus: "ACTIVE" })
  );
  const assignments = useResource("asset-assignments-all", () => assetsApi.listAssignments());

  const selectableAssets = form.filterCategoryId
    ? (availableAssets.data ?? []).filter((a) => a.categoryId === form.filterCategoryId)
    : availableAssets.data ?? [];

  const submit = async (keepOpen: boolean) => {
    if (!form.assetIds.length || !form.employeeName.trim()) {
      toast.error("Add at least one available asset and enter the custodian name.");
      return;
    }
    if (form.expectedReturnDate && form.expectedReturnDate < form.assignedDate) {
      toast.error("Expected return date cannot be before the assignment date.");
      return;
    }
    setSaving(true);
    try {
      const loc = (masters.data?.locations ?? []).find((l) => l.id === form.locationId);
      const { assetIds, filterCategoryId: _filter, ...rest } = form;
      await assetsApi.assignAsset({
        ...rest,
        assetIds,
        requisitionId: form.requisitionId || undefined,
        locationId: form.locationId || null,
        handoverCondition: form.handoverCondition || null,
        locationName: loc?.name ?? null,
      });
      const what = assetIds.length > 1 ? `${assetIds.length} assets allocated` : "Asset allocated";
      toast.success(form.requisitionId ? `${what} & requisition fulfilled!` : `${what} successfully!`);
      setForm(emptyForm());
      assignments.reload();
      availableAssets.reload();
      if (!keepOpen) setViewMode("list");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Allocation failed");
    } finally {
      setSaving(false);
    }
  };

  const list = assignments.data ?? [];

  const embeddedColumns: AssetTableColumn<AssetAssignmentDto>[] = [
    {
      key: "tag",
      header: "Asset Tag",
      render: (a) => (
        <Link href={assetPaths.assetDetail(a.assetId)} className="font-mono font-semibold text-blue-700 dark:text-blue-400 hover:underline">
          {a.assetTag}
        </Link>
      ),
    },
    { key: "name", header: "Asset Name", render: (a) => <span className="font-medium text-ink">{a.assetName}</span> },
    { key: "custodian", header: "Custodian", render: (a) => <span className="font-semibold text-ink">{a.employeeName}</span> },
    { key: "dept", header: "Department", render: (a) => a.department || "—" },
    { key: "loc", header: "Location", render: (a) => a.locationName || "—" },
    { key: "date", header: "Assigned Date", render: (a) => a.assignedDate },
    { key: "exp", header: "Expected Return", render: (a) => a.expectedReturnDate || "—" },
    { key: "cond", header: "Condition", render: (a) => a.handoverCondition },
    { key: "status", header: "Status", render: (a) => <AssetStatusPill status={a.status} /> },
  ];

  if (viewMode === "create") {
    return (
      <AssetPageShell>
        <AssetFormHeader
          title="Assign Asset to Custodian"
          badge={form.requisitionId ? "Fulfilling Requisition" : undefined}
          onBack={() => setViewMode("list")}
          onSave={() => submit(false)}
          onSaveAndNew={() => submit(true)}
          saving={saving}
        />

        <AssetSectionCard title="Asset & Custodian Selection">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <AssetField label={`Available Assets (${form.assetIds.length} added)`} required className="sm:col-span-2 lg:col-span-4">
              <AssetMultiPicker
                assets={selectableAssets}
                value={form.assetIds}
                onChange={(assetIds) => setForm({ ...form, assetIds })}
                placeholder="Add available asset"
                extraColumn={{ header: "Condition", render: (a) => a.physicalCondition }}
              />
            </AssetField>

            <AssetField label="Select Employee">
              <select
                value={form.employeeId}
                onChange={(e) => {
                  const emp = (masters.data?.employees ?? []).find((x) => x.id === e.target.value);
                  setForm({
                    ...form,
                    employeeId: e.target.value,
                    employeeName: emp?.name ?? form.employeeName,
                    department: emp?.department ?? form.department,
                  });
                }}
                className={assetSelectCls}
              >
                <option value="">Pick Employee (or type name)</option>
                {(masters.data?.employees ?? []).map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.name} ({emp.code})
                  </option>
                ))}
              </select>
            </AssetField>

            <AssetField label="Custodian Name" required>
              <input
                value={form.employeeName}
                onChange={(e) => setForm({ ...form, employeeName: e.target.value })}
                placeholder="Employee or Team Name"
                className={assetInputCls}
              />
            </AssetField>

            <AssetField label="Department">
              <input
                value={form.department}
                onChange={(e) => setForm({ ...form, department: e.target.value })}
                placeholder="e.g. IT, Accounts"
                className={assetInputCls}
              />
            </AssetField>

            <AssetField label="Location">
              <select value={form.locationId} onChange={(e) => setForm({ ...form, locationId: e.target.value })} className={assetSelectCls}>
                <option value="">Keep each asset&apos;s location</option>
                {(masters.data?.locations ?? []).map((l) => (
                  <option key={l.id} value={l.id}>{l.name}</option>
                ))}
              </select>
            </AssetField>

            <AssetField label="Assignment Date" required>
              <input
                type="date"
                value={form.assignedDate}
                onChange={(e) => setForm({ ...form, assignedDate: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>

            <AssetField label="Expected Return Date">
              <input
                type="date"
                value={form.expectedReturnDate}
                onChange={(e) => setForm({ ...form, expectedReturnDate: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Handover Condition & Accessories">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <AssetField label="Handover Condition">
              <select value={form.handoverCondition} onChange={(e) => setForm({ ...form, handoverCondition: e.target.value })} className={assetSelectCls}>
                <option value="">Keep each asset&apos;s condition</option>
                {PHYSICAL_CONDITIONS.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </AssetField>

            <AssetField label="Accessories Included">
              <input
                value={form.accessories}
                onChange={(e) => setForm({ ...form, accessories: e.target.value })}
                placeholder="e.g. Charger, Bag, Mouse"
                className={assetInputCls}
              />
            </AssetField>

            <AssetField label="Remarks" className="sm:col-span-2">
              <input
                value={form.remarks}
                onChange={(e) => setForm({ ...form, remarks: e.target.value })}
                placeholder="Handover notes..."
                className={assetInputCls}
              />
            </AssetField>

            <div className="sm:col-span-2 lg:col-span-4">
              <label className="inline-flex items-center gap-2 text-xs text-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.acknowledged}
                  onChange={(e) => setForm({ ...form, acknowledged: e.target.checked })}
                  className="size-3.5 rounded"
                />
                <span>Employee digitally acknowledged receipt &amp; handover condition</span>
              </label>
            </div>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Asset Allocations" noPadding>
          <AssetDataTable columns={embeddedColumns} rows={list} loading={assignments.loading} emptyText="No asset allocations yet." />
        </AssetSectionCard>
      </AssetPageShell>
    );
  }

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-3 text-ink">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[15px] font-bold text-ink">Asset Allocation</h1>
          <p className="text-[11px] text-ink-muted">Assign available assets to employees, departments, or locations</p>
        </div>
        <button
          type="button"
          onClick={() => setViewMode("create")}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700 shadow-2xs"
        >
          <Plus className="size-3.5" /> Assign Asset
        </button>
      </div>

      <div className="overflow-hidden rounded-lg border border-line/80 bg-surface shadow-2xs">
        <div className="overflow-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-left text-[11.5px] font-semibold">
                <th className="px-3 py-2">Asset Tag</th>
                <th className="px-3 py-2">Asset Name</th>
                <th className="px-3 py-2">Assigned Custodian</th>
                <th className="px-3 py-2">Department</th>
                <th className="px-3 py-2">Location</th>
                <th className="px-3 py-2">Assigned Date</th>
                <th className="px-3 py-2">Expected Return</th>
                <th className="px-3 py-2">Condition</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2 text-center">Action</th>
              </tr>
            </thead>
            <tbody>
              {assignments.loading ? (
                <tr><td colSpan={10} className="py-10 text-center"><Spinner label="Loading allocations..." /></td></tr>
              ) : !list.length ? (
                <tr><td colSpan={10} className="py-10 text-center text-ink-faint">No asset allocations yet.</td></tr>
              ) : (
                list.map((a) => (
                  <tr key={a.id} className="border-b border-line/60 hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                    <td className="px-3 py-2 font-mono font-semibold text-blue-700 dark:text-blue-400">
                      <Link href={assetPaths.assetDetail(a.assetId)} className="hover:underline">{a.assetTag}</Link>
                    </td>
                    <td className="px-3 py-2 font-medium">{a.assetName}</td>
                    <td className="px-3 py-2 font-semibold">{a.employeeName}</td>
                    <td className="px-3 py-2">{a.department || "—"}</td>
                    <td className="px-3 py-2">{a.locationName || "—"}</td>
                    <td className="px-3 py-2">{a.assignedDate}</td>
                    <td className="px-3 py-2">{a.expectedReturnDate || "—"}</td>
                    <td className="px-3 py-2">{a.handoverCondition}</td>
                    <td className="px-3 py-2"><AssetStatusPill status={a.status} /></td>
                    <td className="px-3 py-2 text-center">
                      <AssetRowActions>
                        <AssetIconAction
                          icon={<Eye />}
                          label={`View allocation of ${a.assetTag}`}
                          tone="primary"
                          onClick={() =>
                            setViewSpec({
                              title: `Asset Allocation — ${a.assetTag ?? ""}`,
                              info: [
                                ["Asset Tag", a.assetTag],
                                ["Asset Name", a.assetName],
                                ["Assigned Custodian", a.employeeName],
                                ["Department", a.department],
                                ["Location", a.locationName],
                                ["Assigned Date", fmtDate(a.assignedDate)],
                                ["Expected Return", fmtDate(a.expectedReturnDate)],
                                ["Returned Date", fmtDate(a.returnedDate)],
                                ["Handover Condition", a.handoverCondition],
                                ["Return Condition", a.returnCondition],
                                ["Accessories", a.accessories],
                                ["Status", a.status],
                                ["Remarks", a.remarks],
                              ],
                              footer: (
                                <div className="flex justify-end">
                                  <Link href={assetPaths.assetDetail(a.assetId)} className="text-xs font-semibold text-blue-600 hover:underline">
                                    Open Asset Profile →
                                  </Link>
                                </div>
                              ),
                            })
                          }
                        />
                        <AssetPrintButton onClick={() => printHandover(a)} label={`Print handover slip of ${a.assetTag}`} />
                        {a.status === "ACTIVE" && (
                          <Link
                            href={`${assetPaths.returns}?create=1&assignmentId=${encodeURIComponent(a.id)}`}
                            title={`Return ${a.assetTag}`}
                            aria-label={`Return ${a.assetTag}`}
                            className="inline-flex size-6 items-center justify-center rounded text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-500/10"
                          >
                            <RotateCcw className="size-3.5" />
                          </Link>
                        )}
                      </AssetRowActions>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      <AssetDetailModal spec={viewSpec} onClose={() => setViewSpec(null)} />
      <AssetPrintModal spec={printSpec} onClose={() => setPrintSpec(null)} />
    </div>
  );
}
