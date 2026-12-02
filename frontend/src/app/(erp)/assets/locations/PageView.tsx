"use client";

import { useState } from "react";
import { MapPin, Pencil, Plus, Trash2 } from "lucide-react";
import { AssetConfirm, AssetEditModal, AssetIconAction, AssetRowActions } from "@/features/assets/components/AssetRowKit";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetsApi } from "@/features/assets/services/assets.api";
import type { AssetLocationDto } from "@/features/assets/types";
import {
  AssetDataTable,
  AssetField,
  AssetFormHeader,
  AssetPageShell,
  AssetSectionCard,
  assetInputCls,
  assetSelectCls,
  type AssetTableColumn,
} from "@/features/assets/components/AssetErpUi";

const emptyForm = () => ({
  code: "",
  name: "",
  officeId: "",
  building: "",
  floor: "",
  room: "",
});

export default function AssetLocationsPage() {
  const [viewMode, setViewMode] = useState<"list" | "create">("list");
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(emptyForm);

  const masters = useResource("asset-masters", () => assetsApi.masters());
  const locations = useResource("asset-locations-list", () => assetsApi.listLocations());

  const submit = async (keepOpen: boolean) => {
    if (!form.code.trim() || !form.name.trim()) {
      toast.error("Location Code and Name are required.");
      return;
    }
    setSaving(true);
    try {
      await assetsApi.createLocation(form);
      toast.success("Asset location created!");
      setForm(emptyForm());
      locations.reload();
      if (!keepOpen) setViewMode("list");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create location");
    } finally {
      setSaving(false);
    }
  };

  const [editing, setEditing] = useState<AssetLocationDto | null>(null);
  const [editingInitial, setEditingInitial] = useState<Record<string, string | boolean>>({});
  const [deleting, setDeleting] = useState<AssetLocationDto | null>(null);
  const startEdit = (l: AssetLocationDto) => {
    setEditingInitial({ name: l.name, building: l.building ?? "", floor: l.floor ?? "", room: l.room ?? "", isActive: l.isActive !== false });
    setEditing(l);
  };

  const handleDelete = async (id: string) => {
    try {
      await assetsApi.deleteLocation(id);
      toast.success("Location deleted");
      locations.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed");
    }
  };

  const list = locations.data ?? [];

  const embeddedColumns: AssetTableColumn<AssetLocationDto>[] = [
    { key: "code", header: "Code", render: (l) => <span className="font-mono font-bold text-blue-700 dark:text-blue-400">{l.code}</span> },
    { key: "name", header: "Location Name", render: (l) => <span className="font-semibold text-ink">{l.name}</span> },
    { key: "office", header: "Branch / Office", render: (l) => l.officeName || "—" },
    { key: "building", header: "Building", render: (l) => l.building || "—" },
    { key: "floor", header: "Floor", render: (l) => l.floor || "—" },
    { key: "room", header: "Room", render: (l) => l.room || "—" },
    { key: "assets", header: "Assets", align: "right", render: (l) => <span className="font-semibold">{l.assetCount ?? 0}</span> },
  ];

  if (viewMode === "create") {
    return (
      <AssetPageShell>
        <AssetFormHeader
          title="Add Asset Location"
          onBack={() => setViewMode("list")}
          onSave={() => submit(false)}
          onSaveAndNew={() => submit(true)}
          saving={saving}
        />

        <AssetSectionCard title="Location & Branch Details">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <AssetField label="Location Code" required>
              <input
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                placeholder="e.g. HQ-F3"
                className={assetInputCls}
              />
            </AssetField>

            <AssetField label="Location Name" required className="lg:col-span-2">
              <input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g. Head Office IT Room"
                className={assetInputCls}
              />
            </AssetField>

            <AssetField label="Branch / Office" className="lg:col-span-3">
              <select value={form.officeId} onChange={(e) => setForm({ ...form, officeId: e.target.value })} className={assetSelectCls}>
                <option value="">Select Office</option>
                {(masters.data?.offices ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            </AssetField>

            <AssetField label="Building" className="lg:col-span-2">
              <input value={form.building} onChange={(e) => setForm({ ...form, building: e.target.value })} placeholder="Main Tower" className={assetInputCls} />
            </AssetField>

            <AssetField label="Floor" className="lg:col-span-2">
              <input value={form.floor} onChange={(e) => setForm({ ...form, floor: e.target.value })} placeholder="3rd Floor" className={assetInputCls} />
            </AssetField>

            <AssetField label="Room / Bay" className="lg:col-span-2">
              <input value={form.room} onChange={(e) => setForm({ ...form, room: e.target.value })} placeholder="Room 302" className={assetInputCls} />
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Asset Locations" noPadding>
          <AssetDataTable columns={embeddedColumns} rows={list} loading={locations.loading} emptyText="No asset locations added yet." />
        </AssetSectionCard>
      </AssetPageShell>
    );
  }

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-3 text-ink">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-[15px] font-bold text-ink">Asset Locations</h1>
          <p className="text-[11px] text-ink-muted">Manage offices, buildings, floors, rooms, factory lines, and project sites</p>
        </div>
        <button
          type="button"
          onClick={() => setViewMode("create")}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700 shadow-2xs"
        >
          <Plus className="size-3.5" /> Add Location
        </button>
      </div>

      <div className="overflow-hidden rounded-lg border border-line/80 bg-surface shadow-2xs">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-left">
              <th className="px-3 py-2">Code</th>
              <th className="px-3 py-2">Location Name</th>
              <th className="px-3 py-2">Branch / Office</th>
              <th className="px-3 py-2">Building</th>
              <th className="px-3 py-2">Floor</th>
              <th className="px-3 py-2">Room</th>
              <th className="px-3 py-2 text-right">Assets</th>
              <th className="px-3 py-2 text-center">Action</th>
            </tr>
          </thead>
          <tbody>
            {locations.loading ? (
              <tr><td colSpan={8} className="py-10 text-center"><Spinner label="Loading locations..." /></td></tr>
            ) : !list.length ? (
              <tr><td colSpan={8} className="py-10 text-center text-ink-faint">No asset locations added yet.</td></tr>
            ) : (
              list.map((l) => (
                <tr key={l.id} className="border-b border-line/60 hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                  <td className="px-3 py-2 font-mono font-bold text-blue-700 dark:text-blue-400">{l.code}</td>
                  <td className="px-3 py-2 font-semibold flex items-center gap-1.5">
                    <MapPin className="size-3.5 text-ink-muted" /> {l.name}
                  </td>
                  <td className="px-3 py-2">{l.officeName || "—"}</td>
                  <td className="px-3 py-2">{l.building || "—"}</td>
                  <td className="px-3 py-2">{l.floor || "—"}</td>
                  <td className="px-3 py-2">{l.room || "—"}</td>
                  <td className="px-3 py-2 text-right font-semibold">{l.assetCount ?? 0}</td>
                  <td className="px-3 py-2 text-center">
                    <AssetRowActions>
                      <AssetIconAction icon={<Pencil />} label={`Edit ${l.name}`} onClick={() => startEdit(l)} />
                      <AssetIconAction
                        icon={<Trash2 />}
                        label={(l.assetCount ?? 0) > 0 ? "Move the assets out before deleting this location" : `Delete ${l.name}`}
                        tone="danger"
                        disabled={(l.assetCount ?? 0) > 0}
                        onClick={() => setDeleting(l)}
                      />
                    </AssetRowActions>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <AssetEditModal
        open={!!editing}
        title={`Edit location ${editing?.code ?? ""}`}
        initial={editingInitial}
        fields={[
          { name: "name", label: "Location Name", required: true, wide: true },
          { name: "building", label: "Building" },
          { name: "floor", label: "Floor" },
          { name: "room", label: "Room" },
          { name: "isActive", label: "Active", type: "checkbox" },
        ]}
        onClose={() => setEditing(null)}
        onSave={async (v) => {
          if (!editing) return;
          try {
            await assetsApi.updateLocation({ id: editing.id, ...v });
            toast.success("Location updated");
            setEditing(null);
            locations.reload();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Update failed");
          }
        }}
      />
      <AssetConfirm
        open={!!deleting}
        question={`Delete location ${deleting?.name ?? ""}?`}
        onNo={() => setDeleting(null)}
        onYes={async () => {
          if (!deleting) return;
          await handleDelete(deleting.id);
          setDeleting(null);
        }}
      />
    </div>
  );
}
