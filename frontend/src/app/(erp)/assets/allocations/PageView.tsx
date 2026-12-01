"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetPaths } from "@/features/assets/paths";
import { assetsApi } from "@/features/assets/services/assets.api";
import { PHYSICAL_CONDITIONS, type AssetAssignmentDto } from "@/features/assets/types";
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
  assetId: "",
  employeeId: "",
  employeeName: "",
  department: "",
  locationId: "",
  assignedDate: new Date().toISOString().slice(0, 10),
  expectedReturnDate: "",
  handoverCondition: "GOOD",
  accessories: "",
  acknowledged: true,
  remarks: "",
});

export default function AssetAllocationsPage() {
  const [createMode, setCreateMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(initialForm);

  const masters = useResource("asset-masters", () => assetsApi.masters());
  const availableAssets = useResource("available-assets", () =>
    assetsApi.listAssets({ allocationStatus: "AVAILABLE" })
  );
  const assignments = useResource("asset-assignments-all", () => assetsApi.listAssignments());

  const handleSave = async (keepOpen: boolean) => {
    if (!form.assetId || !form.employeeName.trim()) {
      toast.error("Select an available asset and custodian employee.");
      return;
    }
    setSaving(true);
    try {
      const loc = (masters.data?.locations ?? []).find((l) => l.id === form.locationId);
      await assetsApi.assignAsset({
        ...form,
        locationName: loc?.name ?? null,
      });
      toast.success("Asset allocated successfully!");
      setForm(initialForm());
      assignments.reload();
      availableAssets.reload();
      if (!keepOpen) setCreateMode(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Allocation failed");
    } finally {
      setSaving(false);
    }
  };

  const list = assignments.data ?? [];

  const columns: AssetTableColumn<AssetAssignmentDto>[] = [
    {
      key: "tag",
      header: "Asset Tag",
      render: (a) => (
        <Link
          href={assetPaths.assetDetail(a.assetId)}
          className="font-mono font-semibold text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
        >
          {a.assetTag}
        </Link>
      ),
    },
    {
      key: "name",
      header: "Asset Name",
      render: (a) => <span className="font-semibold text-ink dark:text-slate-100">{a.assetName}</span>,
    },
    {
      key: "custodian",
      header: "Assigned Custodian",
      render: (a) => <span className="font-medium text-ink dark:text-slate-100">{a.employeeName}</span>,
    },
    {
      key: "dept",
      header: "Department",
      render: (a) => <span>{a.department || "—"}</span>,
    },
    {
      key: "location",
      header: "Location",
      render: (a) => <span>{a.locationName || "—"}</span>,
    },
    {
      key: "assignedDate",
      header: "Assigned Date",
      render: (a) => <span className="whitespace-nowrap">{a.assignedDate}</span>,
    },
    {
      key: "expectedReturn",
      header: "Expected Return",
      render: (a) => <span className="whitespace-nowrap">{a.expectedReturnDate || "—"}</span>,
    },
    {
      key: "condition",
      header: "Condition",
      align: "center",
      render: (a) => <AssetStatusPill status={a.handoverCondition} />,
    },
    {
      key: "status",
      header: "Status",
      align: "center",
      render: (a) => <AssetStatusPill status={a.status} />,
    },
  ];

  if (createMode) {
    return (
      <AssetPageShell>
        <AssetFormHeader
          title="Assign Asset to Custodian"
          onBack={() => setCreateMode(false)}
          onSave={() => handleSave(false)}
          onSaveAndNew={() => handleSave(true)}
          saving={saving}
        />

        <AssetSectionCard title="Basic Information">
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
              <AssetField label="Available Asset" required className="lg:col-span-2">
                <select
                  value={form.assetId}
                  onChange={(e) => setForm({ ...form, assetId: e.target.value })}
                  className={assetSelectCls}
                >
                  <option value="">Select Available Asset</option>
                  {(availableAssets.data ?? []).map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.assetTag} — {a.assetName}
                    </option>
                  ))}
                </select>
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
                  <option value="">Pick Employee</option>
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
                  placeholder="Employee / Team Name"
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
                <select
                  value={form.locationId}
                  onChange={(e) => setForm({ ...form, locationId: e.target.value })}
                  className={assetSelectCls}
                >
                  <option value="">Select Location</option>
                  {(masters.data?.locations ?? []).map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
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
              <AssetField label="Handover Condition">
                <select
                  value={form.handoverCondition}
                  onChange={(e) => setForm({ ...form, handoverCondition: e.target.value })}
                  className={assetSelectCls}
                >
                  {PHYSICAL_CONDITIONS.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </AssetField>
              <AssetField label="Accessories Included" className="lg:col-span-2">
                <input
                  value={form.accessories}
                  onChange={(e) => setForm({ ...form, accessories: e.target.value })}
                  placeholder="e.g. Charger, Bag, Mouse"
                  className={assetInputCls}
                />
              </AssetField>
              <AssetField label="Remarks">
                <input
                  value={form.remarks}
                  onChange={(e) => setForm({ ...form, remarks: e.target.value })}
                  placeholder="Handover notes"
                  className={assetInputCls}
                />
              </AssetField>
            </div>

            <label className="flex items-center gap-2 text-xs font-medium text-ink dark:text-slate-200 pt-1">
              <input
                type="checkbox"
                checked={form.acknowledged}
                onChange={(e) => setForm({ ...form, acknowledged: e.target.checked })}
                className="w-4 h-4 text-blue-600 rounded border-line-strong focus:ring-blue-500"
              />
              <span>Employee digitally acknowledged receipt &amp; handover condition</span>
            </label>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Allocation Records" collapsible={false}>
          <AssetDataTable
            columns={columns}
            rows={list}
            loading={assignments.loading}
            emptyText="No asset allocations yet."
          />
        </AssetSectionCard>
      </AssetPageShell>
    );
  }

  return (
    <AssetPageShell>
      <AssetListHeader
        title="Asset Allocation"
        subtitle="Assign available assets to employees, departments, or locations"
        count={list.length}
        createLabel="Assign Asset"
        onCreate={() => setCreateMode(true)}
      />

      <AssetSectionCard title="Allocation Records" collapsible={false}>
        <AssetDataTable
          columns={columns}
          rows={list}
          loading={assignments.loading}
          emptyText="No asset allocations yet."
        />
      </AssetSectionCard>
    </AssetPageShell>
  );
}
