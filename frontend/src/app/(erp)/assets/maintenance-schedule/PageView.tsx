"use client";

import { useState } from "react";
import Link from "next/link";
import { CheckCircle2, Eye, Plus, Trash2, Wrench } from "lucide-react";
import { AssetPrintButton, AssetPrintModal, fmtDate, type AssetPrintSpec } from "@/features/assets/components/AssetDocs";
import { AssetConfirm, AssetDetailModal, AssetIconAction, AssetRowActions, type DetailSpec } from "@/features/assets/components/AssetRowKit";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetPaths } from "@/features/assets/paths";
import { assetsApi } from "@/features/assets/services/assets.api";
import { MAINTENANCE_TYPES, SCHEDULE_FREQUENCIES, fmtBdt, type AssetMaintenanceScheduleDto } from "@/features/assets/types";
import {
  AssetDataTable,
  AssetField,
  AssetFormHeader,
  AssetPageShell,
  AssetSectionCard,
  assetInputCls,
  assetSelectCls,
  useUrlPrefill,
  type AssetTableColumn,
} from "@/features/assets/components/AssetErpUi";

const emptyForm = () => ({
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
  const [viewMode, setViewMode] = useState<"list" | "create">("list");
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [viewSpec, setViewSpec] = useState<DetailSpec | null>(null);
  const [printSpec, setPrintSpec] = useState<AssetPrintSpec | null>(null);
  const [deleting, setDeleting] = useState<AssetMaintenanceScheduleDto | null>(null);

  useUrlPrefill((sp) => {
    if (sp.get("create") === "1") {
      setViewMode("create");
      const assetId = sp.get("assetId") ?? "";
      if (assetId) setForm((f) => ({ ...f, assetId }));
    }
  });

  const assets = useResource("asset-sched-assets", () => assetsApi.listAssets());
  const schedules = useResource("asset-schedules-list", () => assetsApi.listSchedules());

  const activeAssets = (assets.data ?? []).filter((a) => a.lifecycleStatus !== "DISPOSED" && a.lifecycleStatus !== "WRITTEN_OFF");

  const submit = async (keepOpen: boolean) => {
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
      setForm(emptyForm());
      schedules.reload();
      if (!keepOpen) setViewMode("list");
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
      setDeleting(null);
      schedules.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed");
    }
  };

  const viewSchedule = (s: AssetMaintenanceScheduleDto) =>
    setViewSpec({
      title: `Preventive Schedule — ${s.assetTag}`,
      subtitle: `${s.title} · ${s.frequency.replace(/_/g, " ")}`,
      openHref: assetPaths.assetDetail(s.assetId),
      info: [
        ["Asset", `${s.assetTag} — ${s.assetName}`],
        ["Service Task", s.title],
        ["Maintenance Type", s.maintenanceType.replace(/_/g, " ")],
        ["Frequency", `Every ${s.intervalValue} × ${s.frequency.replace(/_/g, " ")}`],
        ["Next Due Date", fmtDate(s.nextDueDate)],
        ["Last Serviced", s.lastServiceDate ? fmtDate(s.lastServiceDate) : "Never"],
        ["Assigned To", s.assignedTo ?? "—"],
        ["Estimated Cost", fmtBdt(s.estimatedCost)],
        ["Status", s.isActive ? "Active" : "Inactive"],
        ["Notes", s.notes ?? "—"],
      ],
    });

  const printSchedule = (s: AssetMaintenanceScheduleDto) =>
    setPrintSpec({
      title: "Preventive Maintenance Schedule Card",
      metaLeft: [
        ["Asset Tag", s.assetTag],
        ["Asset Name", s.assetName],
        ["Service Task", s.title],
        ["Maintenance Type", s.maintenanceType.replace(/_/g, " ")],
      ],
      metaRight: [
        ["Frequency", `Every ${s.intervalValue} × ${s.frequency.replace(/_/g, " ")}`],
        ["Next Due Date", fmtDate(s.nextDueDate)],
        ["Last Serviced", s.lastServiceDate ? fmtDate(s.lastServiceDate) : "Never"],
        ["Assigned To", s.assignedTo ?? "—"],
      ],
      columns: [
        { header: "Service Item" },
        { header: "Interval" },
        { header: "Est. Cost", align: "right" },
        { header: "Notes / Checklist" },
      ],
      rows: [[s.title, `Every ${s.intervalValue} × ${s.frequency.replace(/_/g, " ")}`, fmtBdt(s.estimatedCost), s.notes ?? "—"]],
      signatures: [{ roleLabel: "Assigned Technician", name: s.assignedTo ?? undefined }, { roleLabel: "Maintenance Supervisor" }, { roleLabel: "Asset Officer" }],
    });

  const list = schedules.data ?? [];
  const todayStr = new Date().toISOString().slice(0, 10);

  const embeddedColumns: AssetTableColumn<AssetMaintenanceScheduleDto>[] = [
    { key: "due", header: "Next Due", render: (s) => <span className={`font-semibold ${s.nextDueDate < todayStr ? "text-rose-600" : "text-blue-700 dark:text-blue-400"}`}>{s.nextDueDate}</span> },
    {
      key: "asset",
      header: "Asset",
      render: (s) => (
        <div>
          <Link href={assetPaths.assetDetail(s.assetId)} className="font-mono font-semibold text-blue-700 dark:text-blue-400 hover:underline">{s.assetTag}</Link>
          <div className="text-[11px] text-ink-muted">{s.assetName}</div>
        </div>
      ),
    },
    { key: "title", header: "Service Task", render: (s) => <span className="font-semibold text-ink">{s.title}</span> },
    { key: "freq", header: "Frequency", render: (s) => s.frequency.replace(/_/g, " ") },
    { key: "assigned", header: "Assigned To", render: (s) => s.assignedTo || "—" },
    { key: "last", header: "Last Serviced", render: (s) => s.lastServiceDate || "Never" },
    { key: "cost", header: "Est. Cost", align: "right", render: (s) => <span className="tabular-nums">{fmtBdt(s.estimatedCost)}</span> },
  ];

  if (viewMode === "create") {
    return (
      <AssetPageShell>
        <AssetFormHeader
          title="New Preventive Maintenance Schedule"
          onBack={() => setViewMode("list")}
          onSave={() => submit(false)}
          onSaveAndNew={() => submit(true)}
          saving={saving}
        />

        <AssetSectionCard title="Schedule Configuration">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <AssetField label="Asset" required className="sm:col-span-2">
              <select value={form.assetId} onChange={(e) => setForm({ ...form, assetId: e.target.value })} className={assetSelectCls}>
                <option value="">Select Asset ({activeAssets.length})</option>
                {activeAssets.map((a) => <option key={a.id} value={a.id}>{a.assetTag} — {a.assetName}</option>)}
              </select>
            </AssetField>

            <AssetField label="Service Title" required className="sm:col-span-2">
              <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Generator Oil Change / AC Servicing" className={assetInputCls} />
            </AssetField>

            <AssetField label="Maintenance Type">
              <select value={form.maintenanceType} onChange={(e) => setForm({ ...form, maintenanceType: e.target.value })} className={assetSelectCls}>
                {MAINTENANCE_TYPES.map((t) => <option key={t} value={t}>{t.replace(/_/g, " ")}</option>)}
              </select>
            </AssetField>

            <AssetField label="Frequency">
              <select value={form.frequency} onChange={(e) => setForm({ ...form, frequency: e.target.value })} className={assetSelectCls}>
                {SCHEDULE_FREQUENCIES.map((f) => <option key={f} value={f}>{f.replace(/_/g, " ")}</option>)}
              </select>
            </AssetField>

            <AssetField label="Interval">
              <input type="number" min="1" value={form.intervalValue} onChange={(e) => setForm({ ...form, intervalValue: e.target.value })} className={assetInputCls} />
            </AssetField>

            <AssetField label="Next Due Date" required>
              <input type="date" value={form.nextDueDate} onChange={(e) => setForm({ ...form, nextDueDate: e.target.value })} className={assetInputCls} />
            </AssetField>

            <AssetField label="Assigned Technician / Team">
              <input value={form.assignedTo} onChange={(e) => setForm({ ...form, assignedTo: e.target.value })} placeholder="Maintenance Team or Vendor" className={assetInputCls} />
            </AssetField>

            <AssetField label="Estimated Cost (৳)">
              <input type="number" min="0" step="0.01" value={form.estimatedCost} onChange={(e) => setForm({ ...form, estimatedCost: e.target.value })} className={assetInputCls} />
            </AssetField>

            <AssetField label="Notes" className="sm:col-span-2">
              <input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Checklist or instructions..." className={assetInputCls} />
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Preventive Maintenance Schedules" noPadding>
          <AssetDataTable columns={embeddedColumns} rows={list} loading={schedules.loading} emptyText="No preventive maintenance schedules yet." />
        </AssetSectionCard>
      </AssetPageShell>
    );
  }

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-3 text-ink">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[15px] font-bold text-ink">Preventive Maintenance Schedule</h1>
          <p className="text-[11px] text-ink-muted">Recurring servicing calendar (Daily, Weekly, Monthly, Quarterly, Yearly, Hours/Mileage)</p>
        </div>
        <button
          type="button"
          onClick={() => setViewMode("create")}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700 shadow-2xs"
        >
          <Plus className="size-3.5" /> Add Schedule
        </button>
      </div>

      <div className="overflow-hidden rounded-lg border border-line/80 bg-surface shadow-2xs">
        <div className="overflow-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-left text-[11.5px] font-semibold">
                <th className="px-3 py-2">Next Due</th>
                <th className="px-3 py-2">Asset</th>
                <th className="px-3 py-2">Service Task</th>
                <th className="px-3 py-2">Frequency</th>
                <th className="px-3 py-2">Assigned To</th>
                <th className="px-3 py-2">Last Serviced</th>
                <th className="px-3 py-2 text-right">Est. Cost</th>
                <th className="px-3 py-2 text-center whitespace-nowrap">Action</th>
              </tr>
            </thead>
            <tbody>
              {schedules.loading ? (
                <tr><td colSpan={8} className="py-10 text-center"><Spinner label="Loading schedules..." /></td></tr>
              ) : !list.length ? (
                <tr><td colSpan={8} className="py-10 text-center text-ink-faint">No preventive maintenance schedules yet.</td></tr>
              ) : (
                list.map((s) => {
                  const overdue = s.nextDueDate < todayStr;
                  const woHref = `${assetPaths.maintenance}?create=1&assetId=${encodeURIComponent(s.assetId)}&type=${encodeURIComponent(s.maintenanceType)}&problem=${encodeURIComponent(s.title)}&technician=${encodeURIComponent(s.assignedTo ?? "")}`;
                  return (
                    <tr key={s.id} className="border-b border-line/60 hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${overdue ? "bg-rose-100 text-rose-700" : "bg-blue-50 text-blue-700"}`}>
                          {s.nextDueDate}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <Link href={assetPaths.assetDetail(s.assetId)} className="font-mono font-semibold text-blue-700 dark:text-blue-400 hover:underline">
                          {s.assetTag}
                        </Link>
                        <div className="text-[11px] text-ink-muted">{s.assetName}</div>
                      </td>
                      <td className="px-3 py-2 font-semibold">{s.title}</td>
                      <td className="px-3 py-2">{s.frequency.replace(/_/g, " ")}</td>
                      <td className="px-3 py-2">{s.assignedTo || "—"}</td>
                      <td className="px-3 py-2">{s.lastServiceDate || "Never"}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtBdt(s.estimatedCost)}</td>
                      <td className="px-2 py-2 text-center whitespace-nowrap">
                        <AssetRowActions>
                          <AssetIconAction icon={<Eye />} label={`View schedule for ${s.assetTag}`} tone="primary" onClick={() => viewSchedule(s)} />
                          <AssetIconAction icon={<Wrench />} label="Create Maintenance Work Order" tone="primary" href={woHref} />
                          <AssetIconAction icon={<CheckCircle2 />} label="Mark Serviced & Roll Next Due" tone="success" onClick={() => markServiced(s.id)} />
                          <AssetPrintButton label={`Print schedule for ${s.assetTag}`} onClick={() => printSchedule(s)} />
                          <AssetIconAction icon={<Trash2 />} label={`Delete schedule ${s.title}`} tone="danger" onClick={() => setDeleting(s)} />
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

      <AssetDetailModal spec={viewSpec} onClose={() => setViewSpec(null)} />
      <AssetPrintModal spec={printSpec} onClose={() => setPrintSpec(null)} />
      <AssetConfirm
        open={!!deleting}
        question={`Delete maintenance schedule "${deleting?.title ?? ""}"?`}
        detail={`This removes the recurring servicing schedule for ${deleting?.assetTag ?? "this asset"}. Existing maintenance work orders are not affected.`}
        onNo={() => setDeleting(null)}
        onYes={() => {
          if (deleting) void remove(deleting.id);
        }}
      />
    </div>
  );
}
