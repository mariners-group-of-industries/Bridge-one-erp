"use client";

import { useState } from "react";
import { CheckCircle2, Trash2 } from "lucide-react";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetsApi } from "@/features/assets/services/assets.api";
import {
  MAINTENANCE_TYPES,
  SCHEDULE_FREQUENCIES,
  fmtBdt,
  type AssetMaintenanceScheduleDto,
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
  title: "",
  maintenanceType: "PREVENTIVE",
  frequency: "MONTHLY",
  intervalValue: "1",
  nextDueDate: new Date().toISOString().slice(0, 10),
  assignedTo: "",
  estimatedCost: "0",
  notes: "",
});

export default function MaintenanceSchedulePage() {
  const [createMode, setCreateMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(initialForm);

  const assets = useResource("asset-sched-assets", () => assetsApi.listAssets());
  const schedules = useResource("asset-schedules-list", () => assetsApi.listSchedules());

  const handleSave = async (keepOpen: boolean) => {
    if (!form.assetId || !form.title.trim()) {
      toast.error("Asset and Service Title are required.");
      return;
    }
    setSaving(true);
    try {
      await assetsApi.createSchedule({
        ...form,
        intervalValue: Number(form.intervalValue || 1),
        estimatedCost: Number(form.estimatedCost || 0),
      });
      toast.success("Maintenance schedule created!");
      setForm(initialForm());
      schedules.reload();
      if (!keepOpen) setCreateMode(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create schedule");
    } finally {
      setSaving(false);
    }
  };

  const markServiced = async (id: string) => {
    try {
      await assetsApi.markScheduleServiced(id);
      toast.success("Service logged & next due date automatically updated!");
      schedules.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update schedule");
    }
  };

  const remove = async (id: string) => {
    try {
      await assetsApi.deleteSchedule(id);
      toast.success("Schedule removed");
      schedules.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed");
    }
  };

  const list = schedules.data ?? [];
  const todayStr = new Date().toISOString().slice(0, 10);

  const columns: AssetTableColumn<AssetMaintenanceScheduleDto>[] = [
    {
      key: "due",
      header: "Next Due",
      render: (s) => {
        const overdue = s.nextDueDate < todayStr;
        return (
          <span
            className={`inline-flex items-center px-2 py-0.5 rounded border text-[10.5px] font-bold whitespace-nowrap ${
              overdue
                ? "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800"
                : "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800"
            }`}
          >
            {s.nextDueDate}
          </span>
        );
      },
    },
    {
      key: "asset",
      header: "Asset",
      render: (s) => (
        <div>
          <div className="font-mono font-semibold text-blue-700 dark:text-blue-400">{s.assetTag}</div>
          <div className="text-[11px] text-ink-muted">{s.assetName}</div>
        </div>
      ),
    },
    {
      key: "task",
      header: "Service Task",
      render: (s) => <span className="font-semibold text-ink dark:text-slate-100">{s.title}</span>,
    },
    {
      key: "freq",
      header: "Frequency",
      render: (s) => <span className="whitespace-nowrap">{s.frequency.replace(/_/g, " ")}</span>,
    },
    {
      key: "assigned",
      header: "Assigned To",
      render: (s) => <span>{s.assignedTo || "—"}</span>,
    },
    {
      key: "last",
      header: "Last Serviced",
      render: (s) => <span className="whitespace-nowrap">{s.lastServiceDate || "Never"}</span>,
    },
    {
      key: "cost",
      header: "Est. Cost",
      align: "right",
      render: (s) => <span className="tabular-nums whitespace-nowrap">{fmtBdt(s.estimatedCost)}</span>,
    },
    {
      key: "action",
      header: "Action",
      align: "center",
      render: (s) => (
        <div className="inline-flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => markServiced(s.id)}
            className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 transition"
          >
            <CheckCircle2 className="w-3 h-3" /> Serviced
          </button>
          <button
            type="button"
            onClick={() => remove(s.id)}
            className="rounded p-1 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition"
            title="Delete Schedule"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ),
    },
  ];

  if (createMode) {
    return (
      <AssetPageShell>
        <AssetFormHeader
          title="Create Preventive Maintenance Schedule"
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
            <AssetField label="Service Title" required className="lg:col-span-2">
              <input
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="e.g. Generator Oil Change / AC Servicing"
                className={assetInputCls}
              />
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
            <AssetField label="Frequency">
              <select
                value={form.frequency}
                onChange={(e) => setForm({ ...form, frequency: e.target.value })}
                className={assetSelectCls}
              >
                {SCHEDULE_FREQUENCIES.map((f) => (
                  <option key={f} value={f}>
                    {f.replace(/_/g, " ")}
                  </option>
                ))}
              </select>
            </AssetField>

            <AssetField label="Next Due Date" required>
              <input
                type="date"
                value={form.nextDueDate}
                onChange={(e) => setForm({ ...form, nextDueDate: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Estimated Cost (৳)">
              <input
                type="number"
                min="0"
                value={form.estimatedCost}
                onChange={(e) => setForm({ ...form, estimatedCost: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Assigned Technician / Team" className="lg:col-span-2">
              <input
                value={form.assignedTo}
                onChange={(e) => setForm({ ...form, assignedTo: e.target.value })}
                placeholder="Maintenance Team or Vendor"
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Notes" className="lg:col-span-2">
              <input
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                placeholder="Optional instructions"
                className={assetInputCls}
              />
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Scheduled Maintenance Plans" collapsible={false}>
          <AssetDataTable
            columns={columns}
            rows={list}
            loading={schedules.loading}
            emptyText="No preventive maintenance schedules yet."
          />
        </AssetSectionCard>
      </AssetPageShell>
    );
  }

  return (
    <AssetPageShell>
      <AssetListHeader
        title="Preventive Maintenance Schedule"
        subtitle="Recurring servicing calendar (Daily, Weekly, Monthly, Quarterly, Yearly, Hours/Mileage)"
        count={list.length}
        createLabel="Add Schedule"
        onCreate={() => setCreateMode(true)}
      />

      <AssetSectionCard title="Scheduled Maintenance Plans" collapsible={false}>
        <AssetDataTable
          columns={columns}
          rows={list}
          loading={schedules.loading}
          emptyText="No preventive maintenance schedules yet."
        />
      </AssetSectionCard>
    </AssetPageShell>
  );
}
