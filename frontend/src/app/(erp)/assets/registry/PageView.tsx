"use client";

import { useState } from "react";
import Link from "next/link";
import { Eye, FileSpreadsheet, Plus, QrCode, Search, X } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetPaths } from "@/features/assets/paths";
import { assetsApi } from "@/features/assets/services/assets.api";
import {
  ACQUISITION_TYPES,
  ALLOCATION_STATUSES,
  DEPRECIATION_METHODS,
  PHYSICAL_CONDITIONS,
  fmtBdt,
  type AssetDto,
} from "@/features/assets/types";

const field = "h-8 w-full rounded-md border border-line bg-surface px-2.5 text-xs text-ink focus:outline-none focus:ring-1 focus:ring-blue-500";
const labelCls = "mb-1 block text-[11px] font-semibold text-ink-muted";

export default function AssetRegistryPage() {
  const [search, setSearch] = useState("");
  const [officeId, setOfficeId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [allocationStatus, setAllocationStatus] = useState("");
  const [physicalCondition, setPhysicalCondition] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    assetName: "",
    categoryId: "",
    subCategory: "",
    officeId: "",
    department: "",
    locationId: "",
    brand: "",
    model: "",
    serialNumber: "",
    acquisitionType: "DIRECT_PURCHASE",
    supplierName: "",
    poNumber: "",
    grnNumber: "",
    invoiceNumber: "",
    purchaseDate: new Date().toISOString().slice(0, 10),
    purchaseCost: "",
    salvageValue: "0",
    usefulLifeYears: "5",
    depreciationMethod: "STRAIGHT_LINE",
    warrantyProvider: "",
    warrantyExpiryDate: "",
    physicalCondition: "NEW",
    remarks: "",
  });

  const masters = useResource("asset-masters", () => assetsApi.masters());
  const assets = useResource(
    `assets-registry-${search}-${officeId}-${categoryId}-${locationId}-${allocationStatus}-${physicalCondition}`,
    () =>
      assetsApi.listAssets({
        search: search || undefined,
        officeId: officeId || undefined,
        categoryId: categoryId || undefined,
        locationId: locationId || undefined,
        allocationStatus: allocationStatus || undefined,
        physicalCondition: physicalCondition || undefined,
      })
  );

  const list = assets.data ?? [];

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.assetName.trim() || !form.categoryId) {
      toast.error("Asset Name and Category are required.");
      return;
    }
    setSaving(true);
    try {
      await assetsApi.createAsset({
        ...form,
        purchaseCost: Number(form.purchaseCost || 0),
        capitalizedCost: Number(form.purchaseCost || 0),
        salvageValue: Number(form.salvageValue || 0),
        usefulLifeYears: Number(form.usefulLifeYears || 5),
      });
      toast.success("Asset registered successfully!");
      setModalOpen(false);
      setForm((f) => ({
        ...f,
        assetName: "",
        brand: "",
        model: "",
        serialNumber: "",
        purchaseCost: "",
        remarks: "",
      }));
      assets.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to register asset");
    } finally {
      setSaving(false);
    }
  };

  const exportCsv = () => {
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const headers = ["Asset Tag", "Asset Name", "Category", "Brand", "Model", "Serial No", "Office", "Location", "Custodian", "Purchase Cost", "Net Book Value", "Allocation", "Condition"];
    const lines = [
      headers.map(esc).join(","),
      ...list.map((a) =>
        [
          a.assetTag,
          a.assetName,
          a.categoryName,
          a.brand,
          a.model,
          a.serialNumber,
          a.officeName,
          a.locationName,
          a.custodianName,
          a.purchaseCost,
          a.netBookValue,
          a.allocationStatus,
          a.physicalCondition,
        ]
          .map(esc)
          .join(",")
      ),
    ];
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `asset_registry_${new Date().toISOString().slice(0, 10)}.csv` });
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas space-y-3 p-4 text-ink flex flex-col md:h-[calc(100dvh-3.5rem)] md:overflow-hidden">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between shrink-0">
        <div>
          <h1 className="text-[15px] font-bold text-ink">Asset Registry</h1>
          <p className="text-[11px] text-ink-muted">Central Master Database of all company fixed assets</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-muted" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search tag, name, serial..."
              className="h-8 w-52 rounded-md border border-line bg-surface pl-8 pr-2.5 text-xs text-ink shadow-2xs"
            />
          </label>
          <button
            type="button"
            onClick={exportCsv}
            disabled={!list.length}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink shadow-2xs hover:bg-control disabled:opacity-50"
          >
            <FileSpreadsheet className="size-3.5 text-emerald-600" /> Excel
          </button>
          <Link
            href={assetPaths.labels}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink shadow-2xs hover:bg-control"
          >
            <QrCode className="size-3.5 text-blue-600" /> QR Labels
          </Link>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700 shadow-2xs"
          >
            <Plus className="size-3.5" /> Add Asset
          </button>
        </div>
      </div>

      {/* Filters Card */}
      <div className="rounded-lg border border-line/80 bg-surface p-3 shadow-2xs shrink-0">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          <select value={officeId} onChange={(e) => setOfficeId(e.target.value)} className={field}>
            <option value="">All Branches / Offices</option>
            {(masters.data?.offices ?? []).map((o) => (
              <option key={o.id} value={o.id}>{o.name}</option>
            ))}
          </select>
          <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={field}>
            <option value="">All Categories</option>
            {(masters.data?.categories ?? []).map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
          <select value={locationId} onChange={(e) => setLocationId(e.target.value)} className={field}>
            <option value="">All Locations</option>
            {(masters.data?.locations ?? []).map((l) => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
          </select>
          <select value={allocationStatus} onChange={(e) => setAllocationStatus(e.target.value)} className={field}>
            <option value="">All Allocation Status</option>
            {ALLOCATION_STATUSES.map((s) => (
              <option key={s} value={s}>{s.replace(/_/g, " ")}</option>
            ))}
          </select>
          <select value={physicalCondition} onChange={(e) => setPhysicalCondition(e.target.value)} className={field}>
            <option value="">All Conditions</option>
            {PHYSICAL_CONDITIONS.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Table Card */}
      <div className="overflow-hidden rounded-lg border border-line/80 bg-surface shadow-2xs flex-1 min-h-0 flex flex-col">
        <div className="flex-1 min-h-0 overflow-auto [&_thead]:sticky [&_thead]:top-0 [&_thead]:z-10">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-[#edf3fb] dark:bg-blue-950/40 text-left text-[11.5px] font-semibold text-slate-700 dark:text-blue-100 border-b border-line">
                <th className="px-3 py-2 border-r border-line/50 whitespace-nowrap">Asset Tag</th>
                <th className="px-3 py-2 border-r border-line/50 whitespace-nowrap">Asset Name</th>
                <th className="px-3 py-2 border-r border-line/50 whitespace-nowrap">Category</th>
                <th className="px-3 py-2 border-r border-line/50 whitespace-nowrap">Assigned To / Dept</th>
                <th className="px-3 py-2 border-r border-line/50 whitespace-nowrap">Location</th>
                <th className="px-3 py-2 border-r border-line/50 text-right whitespace-nowrap">Purchase Cost</th>
                <th className="px-3 py-2 border-r border-line/50 text-right whitespace-nowrap">Net Book Value</th>
                <th className="px-3 py-2 border-r border-line/50 whitespace-nowrap">Allocation</th>
                <th className="px-3 py-2 border-r border-line/50 whitespace-nowrap">Condition</th>
                <th className="px-3 py-2 text-center whitespace-nowrap">Action</th>
              </tr>
            </thead>
            <tbody>
              {assets.loading ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center">
                    <Spinner label="Loading asset registry..." />
                  </td>
                </tr>
              ) : !list.length ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-ink-faint">
                    No assets found. Click &ldquo;Add Asset&rdquo; to register your first asset.
                  </td>
                </tr>
              ) : (
                list.map((a) => (
                  <tr key={a.id} className="border-b border-line/60 hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                    <td className="px-3 py-2 border-r border-line/40 font-mono text-[11.5px] font-semibold text-blue-700 dark:text-blue-400 whitespace-nowrap">
                      <Link href={assetPaths.assetDetail(a.id)} className="hover:underline">
                        {a.assetTag}
                      </Link>
                    </td>
                    <td className="px-3 py-2 border-r border-line/40 whitespace-nowrap">
                      <div className="font-semibold text-ink">{a.assetName}</div>
                      {(a.brand || a.model || a.serialNumber) && (
                        <div className="text-[11px] text-ink-muted">
                          {[a.brand, a.model, a.serialNumber ? `SN: ${a.serialNumber}` : null].filter(Boolean).join(" · ")}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 border-r border-line/40 whitespace-nowrap">{a.categoryName}</td>
                    <td className="px-3 py-2 border-r border-line/40 whitespace-nowrap">
                      {a.custodianName ? (
                        <div>
                          <div className="font-medium text-ink">{a.custodianName}</div>
                          {a.department && <div className="text-[11px] text-ink-muted">{a.department}</div>}
                        </div>
                      ) : (
                        <span className="text-ink-faint">{a.department || "Unassigned"}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 border-r border-line/40 whitespace-nowrap">
                      {a.locationName || a.officeName || "—"}
                    </td>
                    <td className="px-3 py-2 border-r border-line/40 text-right tabular-nums whitespace-nowrap">
                      {fmtBdt(a.purchaseCost)}
                    </td>
                    <td className="px-3 py-2 border-r border-line/40 text-right font-semibold tabular-nums whitespace-nowrap">
                      {fmtBdt(a.netBookValue)}
                    </td>
                    <td className="px-3 py-2 border-r border-line/40 whitespace-nowrap">
                      <AllocationBadge status={a.allocationStatus} />
                    </td>
                    <td className="px-3 py-2 border-r border-line/40 whitespace-nowrap">
                      <ConditionBadge condition={a.physicalCondition} />
                    </td>
                    <td className="px-3 py-2 text-center whitespace-nowrap">
                      <Link
                        href={assetPaths.assetDetail(a.id)}
                        className="inline-flex items-center gap-1 rounded border border-line bg-surface px-2 py-1 text-[11px] font-semibold text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-500/10"
                      >
                        <Eye className="size-3" /> Profile
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="border-t border-line px-3 py-2 text-xs text-ink-muted shrink-0">
          Total Registered Assets: <strong className="text-ink">{list.length}</strong>
        </div>
      </div>

      {/* Register Asset Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-xl border border-line bg-surface p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between border-b border-line pb-3">
              <div>
                <h2 className="text-base font-bold text-ink">Register New Fixed Asset</h2>
                <p className="text-xs text-ink-muted">Permanent Asset ID (MG-CAT-YEAR-SEQ) will be auto-generated</p>
              </div>
              <button type="button" onClick={() => setModalOpen(false)} className="rounded p-1 text-ink-muted hover:bg-control">
                <X className="size-4" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className={labelCls}>Asset Name *</label>
                  <input required value={form.assetName} onChange={(e) => setForm({ ...form, assetName: e.target.value })} placeholder="e.g. Dell Latitude 5440" className={field} />
                </div>
                <div>
                  <label className={labelCls}>Asset Category *</label>
                  <select
                    required
                    value={form.categoryId}
                    onChange={(e) => {
                      const cat = (masters.data?.categories ?? []).find((c) => c.id === e.target.value);
                      setForm({
                        ...form,
                        categoryId: e.target.value,
                        usefulLifeYears: cat ? String(cat.usefulLifeYears) : form.usefulLifeYears,
                        depreciationMethod: cat ? cat.depreciationMethod : form.depreciationMethod,
                      });
                    }}
                    className={field}
                  >
                    <option value="">Select Category</option>
                    {(masters.data?.categories ?? []).map((c) => (
                      <option key={c.id} value={c.id}>{c.name} ({c.code})</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className={labelCls}>Brand</label>
                  <input value={form.brand} onChange={(e) => setForm({ ...form, brand: e.target.value })} placeholder="e.g. Dell, Toyota" className={field} />
                </div>
                <div>
                  <label className={labelCls}>Model</label>
                  <input value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} placeholder="e.g. Latitude 5440" className={field} />
                </div>
                <div>
                  <label className={labelCls}>Serial Number</label>
                  <input value={form.serialNumber} onChange={(e) => setForm({ ...form, serialNumber: e.target.value })} placeholder="Unique Serial No" className={field} />
                </div>

                <div>
                  <label className={labelCls}>Branch / Office</label>
                  <select value={form.officeId} onChange={(e) => setForm({ ...form, officeId: e.target.value })} className={field}>
                    <option value="">Select Office</option>
                    {(masters.data?.offices ?? []).map((o) => (
                      <option key={o.id} value={o.id}>{o.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Physical Location</label>
                  <select value={form.locationId} onChange={(e) => setForm({ ...form, locationId: e.target.value })} className={field}>
                    <option value="">Select Location</option>
                    {(masters.data?.locations ?? []).map((l) => (
                      <option key={l.id} value={l.id}>{l.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Department</label>
                  <input value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} placeholder="e.g. IT, Production, Accounts" className={field} />
                </div>

                <div>
                  <label className={labelCls}>Acquisition Type</label>
                  <select value={form.acquisitionType} onChange={(e) => setForm({ ...form, acquisitionType: e.target.value })} className={field}>
                    {ACQUISITION_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>{t.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Purchase Date</label>
                  <input type="date" value={form.purchaseDate} onChange={(e) => setForm({ ...form, purchaseDate: e.target.value })} className={field} />
                </div>
                <div>
                  <label className={labelCls}>Purchase Cost (৳) *</label>
                  <input type="number" min="0" step="0.01" required value={form.purchaseCost} onChange={(e) => setForm({ ...form, purchaseCost: e.target.value })} placeholder="e.g. 85000" className={field} />
                </div>

                <div>
                  <label className={labelCls}>Depreciation Method</label>
                  <select value={form.depreciationMethod} onChange={(e) => setForm({ ...form, depreciationMethod: e.target.value })} className={field}>
                    {DEPRECIATION_METHODS.map((m) => (
                      <option key={m.value} value={m.value}>{m.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Useful Life (Years)</label>
                  <input type="number" min="0" value={form.usefulLifeYears} onChange={(e) => setForm({ ...form, usefulLifeYears: e.target.value })} className={field} />
                </div>
                <div>
                  <label className={labelCls}>Salvage Value (৳)</label>
                  <input type="number" min="0" value={form.salvageValue} onChange={(e) => setForm({ ...form, salvageValue: e.target.value })} className={field} />
                </div>

                <div>
                  <label className={labelCls}>PO / GRN / Invoice No</label>
                  <input value={form.invoiceNumber} onChange={(e) => setForm({ ...form, invoiceNumber: e.target.value })} placeholder="Invoice or GRN Ref" className={field} />
                </div>
                <div>
                  <label className={labelCls}>Warranty Expiry Date</label>
                  <input type="date" value={form.warrantyExpiryDate} onChange={(e) => setForm({ ...form, warrantyExpiryDate: e.target.value })} className={field} />
                </div>
                <div>
                  <label className={labelCls}>Physical Condition</label>
                  <select value={form.physicalCondition} onChange={(e) => setForm({ ...form, physicalCondition: e.target.value })} className={field}>
                    {PHYSICAL_CONDITIONS.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className={labelCls}>Remarks</label>
                <textarea rows={2} value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} className="w-full rounded-md border border-line bg-surface p-2 text-xs text-ink" placeholder="Additional specifications or notes..." />
              </div>

              <div className="flex justify-end gap-2 border-t border-line pt-3">
                <button type="button" onClick={() => setModalOpen(false)} className="h-8 rounded-md border border-line px-4 text-xs font-medium text-ink hover:bg-control">
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
                  {saving && <Spinner className="size-3.5" />} Register Asset
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export function AllocationBadge({ status }: { status: AssetDto["allocationStatus"] }) {
  const styles: Record<string, string> = {
    ALLOCATED: "bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300",
    AVAILABLE: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300",
    UNASSIGNED: "bg-slate-100 text-slate-700 dark:bg-slate-500/20 dark:text-slate-300",
    IN_TRANSIT: "bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300",
    RETURNED: "bg-violet-100 text-violet-700 dark:bg-violet-500/20 dark:text-violet-300",
  };
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${styles[status] ?? styles.UNASSIGNED}`}>
      {status.replace(/_/g, " ")}
    </span>
  );
}

export function ConditionBadge({ condition }: { condition: AssetDto["physicalCondition"] }) {
  const styles: Record<string, string> = {
    NEW: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300",
    GOOD: "bg-teal-100 text-teal-700 dark:bg-teal-500/20 dark:text-teal-300",
    FAIR: "bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300",
    POOR: "bg-orange-100 text-orange-700 dark:bg-orange-500/20 dark:text-orange-300",
    DAMAGED: "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300",
    UNSERVICEABLE: "bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-300",
  };
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${styles[condition] ?? styles.GOOD}`}>
      {condition}
    </span>
  );
}
