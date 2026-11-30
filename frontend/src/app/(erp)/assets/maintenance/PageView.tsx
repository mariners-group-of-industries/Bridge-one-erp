"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetPaths } from "@/features/assets/paths";
import { assetsApi } from "@/features/assets/services/assets.api";
import {
  MAINTENANCE_TYPES,
  WORK_ORDER_STATUSES,
  fmtBdt,
  type AssetMaintenanceDto,
} from "@/features/assets/types";
import {
  AssetDataTable,
  AssetField,
  AssetFormHeader,
  AssetListHeader,
  AssetPageShell,
  AssetSectionCard,
  assetInputCls,
  assetSelectCls,
  type AssetTableColumn,
} from "@/features/assets/components/AssetErpUi";

const initialForm = () => ({
  assetId: "",
  maintenanceType: "CORRECTIVE",
  problemDescription: "",
  assignedTechnician: "",
  serviceVendor: "",
  scheduledDate: new Date().toISOString().slice(0, 10),
  spareParts: "",
  laborCost: "0",
  partsCost: "0",
  downtimeHours: "0",
});

export default function AssetMaintenancePage() {
  const [createMode, setCreateMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(initialForm);

  const assets = useResource("asset-maint-assets", () => assetsApi.listAssets());
  const workOrders = useResource("asset-maintenance-list", () => assetsApi.listMaintenance());

  const handleSave = async (keepOpen: boolean) => {
    if (!form.assetId || !form.problemDescription.trim()) {
      toast.error("Asset and Problem Description are required.");
      return;
    }
    setSaving(true);
    try {
      await assetsApi.createMaintenance({
        ...form,
        laborCost: Number(form.laborCost || 0),
        partsCost: Number(form.partsCost || 0),
        downtimeHours: Number(form.downtimeHours || 0),
      });
      toast.success("Maintenance Work Order created!");
      setForm(initialForm());
      workOrders.reload();
      if (!keepOpen) setCreateMode(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create work order");
    } finally {
      setSaving(false);
    }
  };

  const changeStatus = async (id: string, status: string) => {
    try {
      await assetsApi.updateMaintenance({ id, status });
      toast.success(`Work Order updated to ${status.replace(/_/g, " ")}`);
      workOrders.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed");
    }
  };

  const list = workOrders.data ?? [];
  const totalCost = list.reduce((s, w) => s + w.totalCost, 0);

  const columns: AssetTableColumn<AssetMaintenanceDto>[] = [
    {
      key: "wo",
      header: "Work Order",
      render: (w) => (
        <span className="font-mono font-semibold text-blue-700 dark:text-blue-400 whitespace-nowrap">
          {w.workOrderNo}
        </span>
      ),
    },
    {
      key: "asset",
      header: "Asset",
      render: (w) => (
        <div>
          <Link href={assetPaths.assetDetail(w.assetId)} className="font-mono font-semibold hover:underline">
            {w.assetTag}
          </Link>
          <div className="text-[11px] text-ink-muted">{w.assetName}</div>
        </div>
      ),
    },
    {
      key: "type",
      header: "Type",
      render: (w) => <span className="whitespace-nowrap">{w.maintenanceType.replace(/_/g, " ")}</span>,
    },
    {
      key: "problem",
      header: "Problem / Work",
      render: (w) => (
        <span className="block max-w-[240px] truncate" title={w.problemDescription}>
          {w.problemDescription}
        </span>
      ),
    },
    {
      key: "tech",
      header: "Technician / Vendor",
      render: (w) => <span>{w.assignedTechnician || w.serviceVendor || "—"}</span>,
    },
    {
      key: "scheduled",
      header: "Scheduled",
      render: (w) => <span className="whitespace-nowrap">{w.scheduledDate}</span>,
    },
    {
      key: "cost",
      header: "Total Cost",
      align: "right",
      render: (w) => <span className="font-semibold tabular-nums whitespace-nowrap">{fmtBdt(w.totalCost)}</span>,
    },
    {
      key: "downtime",
      header: "Downtime",
      align: "right",
      render: (w) => <span className="tabular-nums">{w.downtimeHours}h</span>,
    },
    {
      key: "status",
      header: "Status",
      align: "center",
      render: (w) => (
        <select
          value={w.status}
          onChange={(e) => changeStatus(w.id, e.target.value)}
          className="h-7 rounded border border-line-strong dark:border-slate-700 bg-surface dark:bg-slate-800 px-2 text-[11px] font-semibold text-ink dark:text-slate-100"
        >
          {WORK_ORDER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s.replace(/_/g, " ")}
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
          title="Create Maintenance Work Order"
          onBack={() => setCreateMode(false)}
          onSave={() => handleSave(false)}
          onSaveAndNew={() => handleSave(true)}
          saving={saving}
        />

        <AssetSectionCard title="Basic Information">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <AssetField label="Asset" required className="lg:col-span-2">
              <select
                value={form.assetId}
                onChange={(e) => setForm({ ...form, assetId: e.target.value })}
                className={assetSelectCls}
              >
                <option value="">Select Asset</option>
                {(assets.data ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.assetTag} — {a.assetName}
                  </option>
                ))}
              </select>
            </AssetField>
            <AssetField label="Maintenance Type">
              <select
                value={form.maintenanceType}
                onChange={(e) => setForm({ ...form, maintenanceType: e.target.value })}
                className={assetSelectCls}
              >
                {MAINTENANCE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t.replace(/_/g, " ")}
                  </option>
                ))}
              </select>
            </AssetField>
            <AssetField label="Scheduled Date">
              <input
                type="date"
                value={form.scheduledDate}
                onChange={(e) => setForm({ ...form, scheduledDate: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Assigned Technician">
              <input
                value={form.assignedTechnician}
                onChange={(e) => setForm({ ...form, assignedTechnician: e.target.value })}
                placeholder="Technician Name"
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Service Vendor">
              <input
                value={form.serviceVendor}
                onChange={(e) => setForm({ ...form, serviceVendor: e.target.value })}
                placeholder="External Service Center"
                className={assetInputCls}
              />
            </AssetField>

            <AssetField label="Problem Description" required className="lg:col-span-2">
              <input
                value={form.problemDescription}
                onChange={(e) => setForm({ ...form, problemDescription: e.target.value })}
                placeholder="Describe issue or required service..."
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Spare Parts Used">
              <input
                value={form.spareParts}
                onChange={(e) => setForm({ ...form, spareParts: e.target.value })}
                placeholder="e.g. Air Filter, Belt"
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Labor Cost (৳)">
              <input
                type="number"
                min="0"
                value={form.laborCost}
                onChange={(e) => setForm({ ...form, laborCost: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Parts Cost (৳)">
              <input
                type="number"
                min="0"
                value={form.partsCost}
                onChange={(e) => setForm({ ...form, partsCost: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Downtime (Hours)">
              <input
                type="number"
                min="0"
                step="0.5"
                value={form.downtimeHours}
                onChange={(e) => setForm({ ...form, downtimeHours: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Maintenance Work Orders" collapsible={false}>
          <AssetDataTable
            columns={columns}
            rows={list}
            loading={workOrders.loading}
            emptyText="No maintenance work orders yet."
          />
        </AssetSectionCard>
      </AssetPageShell>
    );
  }

  return (
    <AssetPageShell>
      <AssetListHeader
        title="Maintenance & Repairs"
        subtitle="Track work orders, spare parts, labor cost, and asset downtime"
        count={list.length}
        createLabel="New Work Order"
        onCreate={() => setCreateMode(true)}
        extraActions={
          <span className="h-8 inline-flex items-center rounded border border-line dark:border-slate-700 bg-canvas dark:bg-slate-800 px-3 text-xs font-semibold text-ink-muted">
            Total Cost: <strong className="ml-1 text-blue-700 dark:text-blue-400 tabular-nums">{fmtBdt(totalCost)}</strong>
          </span>
        }
      />

      <AssetSectionCard title="Maintenance Work Orders" collapsible={false}>
        <AssetDataTable
          columns={columns}
          rows={list}
          loading={workOrders.loading}
          emptyText="No maintenance work orders yet."
          footer={
            list.length > 0 ? (
              <tr>
                <td colSpan={7} className="py-2.5 px-3 text-right text-xs uppercase tracking-wide">
                  Total Maintenance Cost
                </td>
                <td className="py-2.5 px-3 text-right tabular-nums text-xs text-blue-700 dark:text-blue-300">
                  {fmtBdt(totalCost)}
                </td>
                <td colSpan={2} />
              </tr>
            ) : undefined
          }
        />
      </AssetSectionCard>
    </AssetPageShell>
  );
}
