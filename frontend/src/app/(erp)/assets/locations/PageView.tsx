"use client";

import { useState } from "react";
import { MapPin, Plus, Trash2, X } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetsApi } from "@/features/assets/services/assets.api";

const field = "h-8 w-full rounded-md border border-line bg-surface px-2.5 text-xs text-ink focus:outline-none focus:ring-1 focus:ring-blue-500";
const labelCls = "mb-1 block text-[11px] font-semibold text-ink-muted";

export default function AssetLocationsPage() {
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    code: "",
    name: "",
    officeId: "",
    building: "",
    floor: "",
    room: "",
  });

  const masters = useResource("asset-masters", () => assetsApi.masters());
  const locations = useResource("asset-locations-list", () => assetsApi.listLocations());

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await assetsApi.createLocation(form);
      toast.success("Asset location created!");
      setModalOpen(false);
      setForm({ code: "", name: "", officeId: "", building: "", floor: "", room: "" });
      locations.reload();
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

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-3 text-ink">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-[15px] font-bold text-ink">Asset Locations</h1>
          <p className="text-[11px] text-ink-muted">Manage offices, buildings, floors, rooms, factory lines, and project sites</p>
        </div>
        <button type="button" onClick={() => setModalOpen(true)} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700">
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
            ) : !(locations.data ?? []).length ? (
              <tr><td colSpan={8} className="py-10 text-center text-ink-faint">No asset locations added yet.</td></tr>
            ) : (
              (locations.data ?? []).map((l) => (
                <tr key={l.id} className="border-b border-line/60">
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
                    <button type="button" onClick={() => handleDelete(l.id)} className="rounded p-1 text-rose-600 hover:bg-rose-50" title="Delete Location">
                      <Trash2 className="size-3.5" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-line bg-surface p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between border-b border-line pb-2">
              <h2 className="text-sm font-bold">New Asset Location</h2>
              <button type="button" onClick={() => setModalOpen(false)}><X className="size-4" /></button>
            </div>
            <form onSubmit={handleCreate} className="space-y-3">
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className={labelCls}>Code *</label>
                  <input required value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} placeholder="HQ-F3" className={field} />
                </div>
                <div className="col-span-2">
                  <label className={labelCls}>Location Name *</label>
                  <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Head Office IT Room" className={field} />
                </div>
              </div>
              <div>
                <label className={labelCls}>Branch / Office</label>
                <select value={form.officeId} onChange={(e) => setForm({ ...form, officeId: e.target.value })} className={field}>
                  <option value="">Select Office</option>
                  {(masters.data?.offices ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className={labelCls}>Building</label>
                  <input value={form.building} onChange={(e) => setForm({ ...form, building: e.target.value })} placeholder="Main Tower" className={field} />
                </div>
                <div>
                  <label className={labelCls}>Floor</label>
                  <input value={form.floor} onChange={(e) => setForm({ ...form, floor: e.target.value })} placeholder="3rd Floor" className={field} />
                </div>
                <div>
                  <label className={labelCls}>Room</label>
                  <input value={form.room} onChange={(e) => setForm({ ...form, room: e.target.value })} placeholder="Room 302" className={field} />
                </div>
              </div>
              <div className="flex justify-end gap-2 border-t border-line pt-3">
                <button type="button" onClick={() => setModalOpen(false)} className="h-8 rounded-md border border-line px-4 text-xs">Cancel</button>
                <button type="submit" disabled={saving} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
                  {saving && <Spinner className="size-3.5" />} Save Location
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
