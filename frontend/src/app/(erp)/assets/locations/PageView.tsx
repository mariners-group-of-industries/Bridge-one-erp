"use client";

import { useState } from "react";
import { MapPin, Trash2 } from "lucide-react";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetsApi } from "@/features/assets/services/assets.api";
import type { AssetLocationDto } from "@/features/assets/types";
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
  code: "",
  name: "",
  officeId: "",
  building: "",
  floor: "",
  room: "",
});

export default function AssetLocationsPage() {
  const [createMode, setCreateMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(initialForm);

  const masters = useResource("asset-masters", () => assetsApi.masters());
  const locations = useResource("asset-locations-list", () => assetsApi.listLocations());

  const handleSave = async (keepOpen: boolean) => {
    if (!form.code.trim() || !form.name.trim()) {
      toast.error("Location Code and Name are required.");
      return;
    }
    setSaving(true);
    try {
      await assetsApi.createLocation(form);
      toast.success("Asset location created!");
      setForm(initialForm());
      locations.reload();
      if (!keepOpen) setCreateMode(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create location");
    } finally {
      setSaving(false);
    }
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

  const columns: AssetTableColumn<AssetLocationDto>[] = [
    {
      key: "code",
      header: "Code",
      render: (l) => <span className="font-mono font-bold text-blue-700 dark:text-blue-400">{l.code}</span>,
    },
    {
      key: "name",
      header: "Location Name",
      render: (l) => (
        <span className="font-semibold text-ink dark:text-slate-100 inline-flex items-center gap-1.5">
          <MapPin className="w-3.5 h-3.5 text-ink-muted" /> {l.name}
        </span>
      ),
    },
    {
      key: "office",
      header: "Branch / Office",
      render: (l) => <span>{l.officeName || "—"}</span>,
    },
    {
      key: "building",
      header: "Building",
      render: (l) => <span>{l.building || "—"}</span>,
    },
    {
      key: "floor",
      header: "Floor",
      render: (l) => <span>{l.floor || "—"}</span>,
    },
    {
      key: "room",
      header: "Room",
      render: (l) => <span>{l.room || "—"}</span>,
    },
    {
      key: "assets",
      header: "Assets",
      align: "right",
      render: (l) => <span className="font-semibold tabular-nums">{l.assetCount ?? 0}</span>,
    },
    {
      key: "action",
      header: "Action",
      align: "center",
      render: (l) => (
        <button
          type="button"
          onClick={() => handleDelete(l.id)}
          className="rounded p-1 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition"
          title="Delete Location"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      ),
    },
  ];

  if (createMode) {
    return (
      <AssetPageShell>
        <AssetFormHeader
          title="Create Asset Location"
          onBack={() => setCreateMode(false)}
          onSave={() => handleSave(false)}
          onSaveAndNew={() => handleSave(true)}
          saving={saving}
        />

        <AssetSectionCard title="Basic Information">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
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
            <AssetField label="Branch / Office">
              <select
                value={form.officeId}
                onChange={(e) => setForm({ ...form, officeId: e.target.value })}
                className={assetSelectCls}
              >
                <option value="">Select Office</option>
                {(masters.data?.offices ?? []).map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </AssetField>
            <AssetField label="Building">
              <input
                value={form.building}
                onChange={(e) => setForm({ ...form, building: e.target.value })}
                placeholder="Main Tower"
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Floor">
              <input
                value={form.floor}
                onChange={(e) => setForm({ ...form, floor: e.target.value })}
                placeholder="3rd Floor"
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Room">
              <input
                value={form.room}
                onChange={(e) => setForm({ ...form, room: e.target.value })}
                placeholder="Room 302"
                className={assetInputCls}
              />
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Asset Locations" collapsible={false}>
          <AssetDataTable
            columns={columns}
            rows={list}
            loading={locations.loading}
            emptyText="No asset locations added yet."
          />
        </AssetSectionCard>
      </AssetPageShell>
    );
  }

  return (
    <AssetPageShell>
      <AssetListHeader
        title="Asset Locations"
        subtitle="Manage offices, buildings, floors, rooms, factory lines, and project sites"
        count={list.length}
        createLabel="Add Location"
        onCreate={() => setCreateMode(true)}
      />

      <AssetSectionCard title="Asset Locations" collapsible={false}>
        <AssetDataTable
          columns={columns}
          rows={list}
          loading={locations.loading}
          emptyText="No asset locations added yet."
        />
      </AssetSectionCard>
    </AssetPageShell>
  );
}
