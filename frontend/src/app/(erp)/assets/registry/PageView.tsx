"use client";

import { useState } from "react";
import Link from "next/link";
import { Eye, FileSpreadsheet, QrCode } from "lucide-react";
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
import {
  AssetDataTable,
  AssetField,
  AssetFormHeader,
  AssetListHeader,
  AssetPageShell,
  AssetSearchInput,
  AssetSectionCard,
  AssetStatusPill,
  assetInputCls,
  assetSelectCls,
  type AssetTableColumn,
} from "@/features/assets/components/AssetErpUi";

const initialForm = () => ({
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

export function AllocationBadge({ status }: { status?: string | null }) {
  return <AssetStatusPill status={status} />;
}

export function ConditionBadge({ condition }: { condition?: string | null }) {
  return <AssetStatusPill status={condition} />;
}

export default function AssetRegistryPage() {
  const [search, setSearch] = useState("");
  const [officeId, setOfficeId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [allocationStatus, setAllocationStatus] = useState("");
  const [physicalCondition, setPhysicalCondition] = useState("");
  const [createMode, setCreateMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(initialForm);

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

  const handleSave = async (keepOpen: boolean) => {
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
      setForm((f) => ({
        ...initialForm(),
        categoryId: keepOpen ? f.categoryId : "",
        officeId: keepOpen ? f.officeId : "",
        locationId: keepOpen ? f.locationId : "",
      }));
      assets.reload();
      if (!keepOpen) setCreateMode(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to register asset");
    } finally {
      setSaving(false);
    }
  };

  const exportCsv = () => {
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const headers = [
      "Asset Tag",
      "Asset Name",
      "Category",
      "Brand",
      "Model",
      "Serial No",
      "Office",
      "Location",
      "Custodian",
      "Purchase Cost",
      "Net Book Value",
      "Allocation",
      "Condition",
    ];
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
    const a = Object.assign(document.createElement("a"), {
      href: url,
      download: `asset_registry_${new Date().toISOString().slice(0, 10)}.csv`,
    });
    a.click();
    URL.revokeObjectURL(url);
  };

  const columns: AssetTableColumn<AssetDto>[] = [
    {
      key: "tag",
      header: "Asset Tag",
      render: (a) => (
        <Link
          href={assetPaths.assetDetail(a.id)}
          className="font-mono text-[11.5px] font-semibold text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
        >
          {a.assetTag}
        </Link>
      ),
    },
    {
      key: "name",
      header: "Asset Name & Spec",
      render: (a) => (
        <div className="min-w-[180px]">
          <div className="font-semibold text-ink dark:text-slate-100">{a.assetName}</div>
          {(a.brand || a.model || a.serialNumber) && (
            <div className="text-[11px] text-ink-muted dark:text-slate-400">
              {[a.brand, a.model, a.serialNumber ? `SN: ${a.serialNumber}` : null].filter(Boolean).join(" · ")}
            </div>
          )}
        </div>
      ),
    },
    {
      key: "category",
      header: "Category",
      render: (a) => <span className="whitespace-nowrap">{a.categoryName}</span>,
    },
    {
      key: "assigned",
      header: "Assigned To / Dept",
      render: (a) =>
        a.custodianName ? (
          <div className="whitespace-nowrap">
            <div className="font-medium text-ink dark:text-slate-100">{a.custodianName}</div>
            {a.department && <div className="text-[11px] text-ink-muted">{a.department}</div>}
          </div>
        ) : (
          <span className="text-ink-faint">{a.department || "Unassigned"}</span>
        ),
    },
    {
      key: "location",
      header: "Location",
      render: (a) => <span className="whitespace-nowrap">{a.locationName || a.officeName || "—"}</span>,
    },
    {
      key: "cost",
      header: "Purchase Cost",
      align: "right",
      render: (a) => <span className="tabular-nums whitespace-nowrap">{fmtBdt(a.purchaseCost)}</span>,
    },
    {
      key: "nbv",
      header: "Net Book Value",
      align: "right",
      render: (a) => (
        <span className="font-semibold text-ink dark:text-slate-100 tabular-nums whitespace-nowrap">
          {fmtBdt(a.netBookValue)}
        </span>
      ),
    },
    {
      key: "allocation",
      header: "Allocation",
      align: "center",
      render: (a) => <AssetStatusPill status={a.allocationStatus} />,
    },
    {
      key: "condition",
      header: "Condition",
      align: "center",
      render: (a) => <AssetStatusPill status={a.physicalCondition} />,
    },
    {
      key: "action",
      header: "Action",
      align: "center",
      render: (a) => (
        <Link
          href={assetPaths.assetDetail(a.id)}
          className="inline-flex items-center gap-1 rounded border border-line-strong dark:border-slate-700 bg-surface dark:bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 transition whitespace-nowrap"
        >
          <Eye className="w-3 h-3" /> Profile
        </Link>
      ),
    },
  ];

  const totalCost = list.reduce((s, a) => s + Number(a.purchaseCost || 0), 0);
  const totalNbv = list.reduce((s, a) => s + Number(a.netBookValue || 0), 0);

  if (createMode) {
    return (
      <AssetPageShell>
        <AssetFormHeader
          title="Register New Asset"
          onBack={() => setCreateMode(false)}
          onSave={() => handleSave(false)}
          onSaveAndNew={() => handleSave(true)}
          saving={saving}
        />

        <AssetSectionCard title="Basic Information">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <AssetField label="Asset Name" required className="lg:col-span-2">
              <input
                value={form.assetName}
                onChange={(e) => setForm({ ...form, assetName: e.target.value })}
                placeholder="e.g. Dell Latitude 5440"
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Asset Category" required>
              <select
                value={form.categoryId}
                onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
                className={assetSelectCls}
              >
                <option value="">Select Category</option>
                {(masters.data?.categories ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
            </AssetField>
            <AssetField label="Sub Category">
              <input
                value={form.subCategory}
                onChange={(e) => setForm({ ...form, subCategory: e.target.value })}
                placeholder="e.g. Laptop"
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Office / Branch">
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

            <AssetField label="Department">
              <input
                value={form.department}
                onChange={(e) => setForm({ ...form, department: e.target.value })}
                placeholder="e.g. IT Department"
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Brand">
              <input
                value={form.brand}
                onChange={(e) => setForm({ ...form, brand: e.target.value })}
                placeholder="e.g. Dell"
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Model">
              <input
                value={form.model}
                onChange={(e) => setForm({ ...form, model: e.target.value })}
                placeholder="e.g. Latitude 5440"
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Serial Number">
              <input
                value={form.serialNumber}
                onChange={(e) => setForm({ ...form, serialNumber: e.target.value })}
                placeholder="Unique Serial No"
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Condition">
              <select
                value={form.physicalCondition}
                onChange={(e) => setForm({ ...form, physicalCondition: e.target.value })}
                className={assetSelectCls}
              >
                {PHYSICAL_CONDITIONS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </AssetField>
            <AssetField label="Acquisition Type">
              <select
                value={form.acquisitionType}
                onChange={(e) => setForm({ ...form, acquisitionType: e.target.value })}
                className={assetSelectCls}
              >
                {ACQUISITION_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Purchase, Financials & Warranty">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <AssetField label="Purchase Date">
              <input
                type="date"
                value={form.purchaseDate}
                onChange={(e) => setForm({ ...form, purchaseDate: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Purchase Cost (৳)" required>
              <input
                type="number"
                min="0"
                value={form.purchaseCost}
                onChange={(e) => setForm({ ...form, purchaseCost: e.target.value })}
                placeholder="0.00"
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Salvage Value (৳)">
              <input
                type="number"
                min="0"
                value={form.salvageValue}
                onChange={(e) => setForm({ ...form, salvageValue: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Useful Life (Years)">
              <input
                type="number"
                min="1"
                value={form.usefulLifeYears}
                onChange={(e) => setForm({ ...form, usefulLifeYears: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Depreciation Method" className="lg:col-span-2">
              <select
                value={form.depreciationMethod}
                onChange={(e) => setForm({ ...form, depreciationMethod: e.target.value })}
                className={assetSelectCls}
              >
                {DEPRECIATION_METHODS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </AssetField>

            <AssetField label="Supplier / Vendor">
              <input
                value={form.supplierName}
                onChange={(e) => setForm({ ...form, supplierName: e.target.value })}
                placeholder="Vendor Name"
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="PO Number">
              <input
                value={form.poNumber}
                onChange={(e) => setForm({ ...form, poNumber: e.target.value })}
                placeholder="PO-..."
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="GRN / Invoice No">
              <input
                value={form.invoiceNumber}
                onChange={(e) => setForm({ ...form, invoiceNumber: e.target.value })}
                placeholder="INV-..."
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Warranty Provider">
              <input
                value={form.warrantyProvider}
                onChange={(e) => setForm({ ...form, warrantyProvider: e.target.value })}
                placeholder="Provider Name"
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Warranty Expiry">
              <input
                type="date"
                value={form.warrantyExpiryDate}
                onChange={(e) => setForm({ ...form, warrantyExpiryDate: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Remarks">
              <input
                value={form.remarks}
                onChange={(e) => setForm({ ...form, remarks: e.target.value })}
                placeholder="Optional notes..."
                className={assetInputCls}
              />
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Registered Assets" collapsible={false}>
          <AssetDataTable
            columns={columns}
            rows={list}
            loading={assets.loading}
            emptyText="No assets registered yet."
          />
        </AssetSectionCard>
      </AssetPageShell>
    );
  }

  return (
    <AssetPageShell>
      <AssetListHeader
        title="Asset Registry"
        subtitle="Central Master Database of all company fixed assets"
        count={list.length}
        createLabel="Add Asset"
        onCreate={() => setCreateMode(true)}
        extraActions={
          <>
            <AssetSearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search tag, name, serial..."
              className="w-56"
            />
            <button
              type="button"
              onClick={exportCsv}
              disabled={!list.length}
              className="inline-flex h-8 items-center gap-1.5 rounded border border-line-strong dark:border-slate-700 bg-surface dark:bg-slate-800 px-3 text-xs font-medium text-ink dark:text-slate-200 hover:bg-control dark:hover:bg-slate-700 disabled:opacity-50 transition"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" /> Excel
            </button>
            <Link
              href={assetPaths.labels}
              className="inline-flex h-8 items-center gap-1.5 rounded border border-line-strong dark:border-slate-700 bg-surface dark:bg-slate-800 px-3 text-xs font-medium text-ink dark:text-slate-200 hover:bg-control dark:hover:bg-slate-700 transition"
            >
              <QrCode className="w-3.5 h-3.5 text-blue-600" /> QR Labels
            </Link>
          </>
        }
      />

      <AssetSectionCard title="Filter By">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <AssetField label="Office / Branch">
            <select value={officeId} onChange={(e) => setOfficeId(e.target.value)} className={assetSelectCls}>
              <option value="">All Branches / Offices</option>
              {(masters.data?.offices ?? []).map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </AssetField>
          <AssetField label="Category">
            <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={assetSelectCls}>
              <option value="">All Categories</option>
              {(masters.data?.categories ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </AssetField>
          <AssetField label="Location">
            <select value={locationId} onChange={(e) => setLocationId(e.target.value)} className={assetSelectCls}>
              <option value="">All Locations</option>
              {(masters.data?.locations ?? []).map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </AssetField>
          <AssetField label="Allocation Status">
            <select
              value={allocationStatus}
              onChange={(e) => setAllocationStatus(e.target.value)}
              className={assetSelectCls}
            >
              <option value="">All Statuses</option>
              {ALLOCATION_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </AssetField>
          <AssetField label="Physical Condition">
            <select
              value={physicalCondition}
              onChange={(e) => setPhysicalCondition(e.target.value)}
              className={assetSelectCls}
            >
              <option value="">All Conditions</option>
              {PHYSICAL_CONDITIONS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </AssetField>
        </div>
      </AssetSectionCard>

      <AssetSectionCard title="Asset Registry List" collapsible={false}>
        <AssetDataTable
          columns={columns}
          rows={list}
          loading={assets.loading}
          emptyText='No assets found. Click "Add Asset" to register your first asset.'
          footer={
            list.length > 0 ? (
              <tr>
                <td colSpan={6} className="py-2.5 px-3 text-right text-xs uppercase tracking-wide">
                  Grand Total ({list.length} Assets)
                </td>
                <td className="py-2.5 px-3 text-right tabular-nums text-xs">{fmtBdt(totalCost)}</td>
                <td className="py-2.5 px-3 text-right tabular-nums text-xs text-blue-700 dark:text-blue-300">
                  {fmtBdt(totalNbv)}
                </td>
                <td colSpan={3} />
              </tr>
            ) : undefined
          }
        />
      </AssetSectionCard>
    </AssetPageShell>
  );
}
