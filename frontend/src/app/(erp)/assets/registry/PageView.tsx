"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Eye, FileSpreadsheet, Plus, QrCode, Search } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { useRouter } from "next/navigation";
import { ArchiveX, ArrowLeftRight, Calculator, Pencil, ShieldCheck, Trash2, UserCheck, Wrench } from "lucide-react";
import { AssetAttachmentsButton } from "@/features/assets/components/AssetAttachments";
import { AssetConfirm, AssetEditModal, AssetIconAction, AssetRowActions } from "@/features/assets/components/AssetRowKit";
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
  AssetPageShell,
  AssetSectionCard,
  assetInputCls,
  assetSelectCls,
  useUrlPrefill,
  type AssetTableColumn,
} from "@/features/assets/components/AssetErpUi";
import { FilterMultiSelect } from "@/components/ui/filter-multi-select";

const field = "h-8 w-full rounded-md border border-line bg-surface px-2.5 text-xs text-ink focus:outline-none focus:ring-1 focus:ring-blue-500";

const emptyForm = () => ({
  requisitionId: "",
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
  depreciationRate: "20",
  warrantyProvider: "",
  warrantyExpiryDate: "",
  physicalCondition: "NEW",
  remarks: "",
});

export default function AssetRegistryPage() {
  const [search, setSearch] = useState("");
  const [officeIds, setOfficeIds] = useState<string[]>([]);
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [locationIds, setLocationIds] = useState<string[]>([]);
  const [allocationStatuses, setAllocationStatuses] = useState<string[]>([]);
  const [physicalConditions, setPhysicalConditions] = useState<string[]>([]);
  const [viewMode, setViewMode] = useState<"list" | "create">("list");
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(emptyForm);

  useUrlPrefill((sp) => {
    if (sp.get("create") === "1") {
      setViewMode("create");
      const reqId = sp.get("requisitionId") ?? "";
      const itemName = sp.get("itemName") ?? "";
      const catId = sp.get("categoryId") ?? "";
      const dept = sp.get("department") ?? "";
      const cost = sp.get("cost") ?? "";
      if (reqId || itemName || catId || dept || cost) {
        setForm((f) => ({
          ...f,
          requisitionId: reqId,
          assetName: itemName || f.assetName,
          categoryId: catId || f.categoryId,
          department: dept || f.department,
          purchaseCost: cost || f.purchaseCost,
        }));
      }
    }
  });

  const masters = useResource("asset-masters", () => assetsApi.masters());
  // The table loads one page of 50 from the server; a filter change goes back to page 1.
  const PAGE_SIZE = 50;
  const filters = {
    search: search || undefined,
    officeId: officeIds.length === 1 ? officeIds[0] : undefined,
    categoryId: categoryIds.length === 1 ? categoryIds[0] : undefined,
    locationId: locationIds.length === 1 ? locationIds[0] : undefined,
    allocationStatus: allocationStatuses.length === 1 ? allocationStatuses[0] : undefined,
    physicalCondition: physicalConditions.length === 1 ? physicalConditions[0] : undefined,
  };
  const filterKey = `${search}-${officeIds.join(",")}-${categoryIds.join(",")}-${locationIds.join(",")}-${allocationStatuses.join(",")}-${physicalConditions.join(",")}`;
  const [page, setPage] = useState(1);
  const [pageFilterKey, setPageFilterKey] = useState(filterKey);
  if (pageFilterKey !== filterKey) {
    setPageFilterKey(filterKey);
    setPage(1);
  }
  const assets = useResource(`assets-registry-${filterKey}-${page}`, () => assetsApi.listAssetsPage(filters, page, PAGE_SIZE));

  const list = useMemo(
    () =>
      (assets.data?.rows ?? []).filter(
        (a) =>
          (!officeIds.length || officeIds.includes(a.officeId ?? "")) &&
          (!categoryIds.length || categoryIds.includes(a.categoryId)) &&
          (!locationIds.length || locationIds.includes(a.locationId ?? "")) &&
          (!allocationStatuses.length || allocationStatuses.includes(a.allocationStatus)) &&
          (!physicalConditions.length || physicalConditions.includes(a.physicalCondition))
      ),
    [assets.data?.rows, officeIds, categoryIds, locationIds, allocationStatuses, physicalConditions]
  );
  const router = useRouter();
  const [editing, setEditing] = useState<AssetDto | null>(null);
  const [deleting, setDeleting] = useState<AssetDto | null>(null);
  const retired = (a: AssetDto) => a.lifecycleStatus === "DISPOSED" || a.lifecycleStatus === "WRITTEN_OFF";
  const editingInitial = useMemo<Record<string, string | boolean>>(
    () =>
      editing
        ? {
            assetName: editing.assetName,
            department: editing.department ?? "",
            physicalCondition: editing.physicalCondition,
            lifecycleStatus: ["DRAFT", "REGISTERED", "ACTIVE"].includes(editing.lifecycleStatus) ? editing.lifecycleStatus : "ACTIVE",
            remarks: editing.remarks ?? "",
          }
        : ({} as Record<string, string | boolean>),
    [editing],
  );
  const go = (path: string, a: AssetDto) => router.push(`${path}?create=1&assetId=${encodeURIComponent(a.id)}`);
  const total = assets.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const [exporting, setExporting] = useState(false);
  const formLocations = form.officeId
    ? (masters.data?.locations ?? []).filter((l) => !l.officeId || l.officeId === form.officeId)
    : masters.data?.locations ?? [];

  const submit = async (keepOpen: boolean) => {
    if (!form.assetName.trim() || !form.categoryId) {
      toast.error("Asset Name and Asset Category are required.");
      return;
    }
    setSaving(true);
    try {
      await assetsApi.createAsset({
        ...form,
        requisitionId: form.requisitionId || undefined,
        purchaseCost: Number(form.purchaseCost || 0),
        capitalizedCost: Number(form.purchaseCost || 0),
        salvageValue: Number(form.salvageValue || 0),
        usefulLifeYears: Number(form.usefulLifeYears || 5),
        depreciationRate: Number(form.depreciationRate || 0),
      });
      toast.success(form.requisitionId ? "Asset registered & requisition fulfilled!" : "Asset registered successfully!");
      setForm(emptyForm());
      assets.reload();
      if (!keepOpen) setViewMode("list");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to register asset");
    } finally {
      setSaving(false);
    }
  };

  const exportCsv = async () => {
    // Every asset matching the filters, not only the page on screen.
    setExporting(true);
    let all: AssetDto[];
    try {
      all = (await assetsApi.listAssets(filters)).filter(
        (a) =>
          (!officeIds.length || officeIds.includes(a.officeId ?? "")) &&
          (!categoryIds.length || categoryIds.includes(a.categoryId)) &&
          (!locationIds.length || locationIds.includes(a.locationId ?? "")) &&
          (!allocationStatuses.length || allocationStatuses.includes(a.allocationStatus)) &&
          (!physicalConditions.length || physicalConditions.includes(a.physicalCondition))
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Export failed");
      setExporting(false);
      return;
    }
    setExporting(false);
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const headers = ["Asset Tag", "Asset Name", "Category", "Brand", "Model", "Serial No", "Office", "Location", "Custodian", "Purchase Cost", "Net Book Value", "Allocation", "Condition"];
    const lines = [
      headers.map(esc).join(","),
      ...all.map((a) =>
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

  const embeddedColumns: AssetTableColumn<AssetDto>[] = [
    {
      key: "tag",
      header: "Asset Tag",
      render: (a) => (
        <Link href={assetPaths.assetDetail(a.id)} className="font-mono font-semibold text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap">
          {a.assetTag}
        </Link>
      ),
    },
    {
      key: "name",
      header: "Asset Name & Spec",
      render: (a) => (
        <div>
          <div className="font-semibold text-ink">{a.assetName}</div>
          {(a.brand || a.model || a.serialNumber) && (
            <div className="text-[11px] text-ink-muted">
              {[a.brand, a.model, a.serialNumber ? `SN: ${a.serialNumber}` : null].filter(Boolean).join(" · ")}
            </div>
          )}
        </div>
      ),
    },
    { key: "cat", header: "Category", render: (a) => a.categoryName },
    { key: "custodian", header: "Assigned To / Dept", render: (a) => a.custodianName || a.department || "Unassigned" },
    { key: "loc", header: "Location", render: (a) => a.locationName || a.officeName || "—" },
    { key: "cost", header: "Purchase Cost", align: "right", render: (a) => <span className="tabular-nums">{fmtBdt(a.purchaseCost)}</span> },
    { key: "nbv", header: "Net Book Value", align: "right", render: (a) => <span className="font-semibold tabular-nums">{fmtBdt(a.netBookValue)}</span> },
    { key: "alloc", header: "Allocation", render: (a) => <AllocationBadge status={a.allocationStatus} /> },
    { key: "cond", header: "Condition", render: (a) => <ConditionBadge condition={a.physicalCondition} /> },
    {
      key: "action",
      header: "Action",
      align: "center",
      render: (a) => (
        <Link href={assetPaths.assetDetail(a.id)} className="inline-flex items-center gap-1 rounded border border-line bg-surface px-2 py-1 text-[11px] font-semibold text-blue-600 hover:bg-blue-50">
          <Eye className="size-3" /> Profile
        </Link>
      ),
    },
  ];

  if (viewMode === "create") {
    return (
      <AssetPageShell>
        <AssetFormHeader
          title="Register New Asset"
          badge={form.requisitionId ? "Linked to Requisition" : undefined}
          onBack={() => setViewMode("list")}
          onSave={() => submit(false)}
          onSaveAndNew={() => submit(true)}
          saving={saving}
        />

        <AssetSectionCard title="Basic Information">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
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
                onChange={(e) => {
                  const cat = (masters.data?.categories ?? []).find((c) => c.id === e.target.value);
                  const cost = Number(form.purchaseCost || 0);
                  const computedSalvage = cat && cost > 0 ? String(Math.round((cost * cat.salvagePercent) / 100)) : form.salvageValue;
                  setForm({
                    ...form,
                    categoryId: e.target.value,
                    usefulLifeYears: cat ? String(cat.usefulLifeYears) : form.usefulLifeYears,
                    depreciationMethod: cat ? cat.depreciationMethod : form.depreciationMethod,
                    depreciationRate: cat ? String(cat.depreciationRate) : form.depreciationRate,
                    salvageValue: computedSalvage,
                  });
                }}
                className={assetSelectCls}
              >
                <option value="">Select Category</option>
                {(masters.data?.categories ?? []).map((c) => (
                  <option key={c.id} value={c.id}>{c.name} ({c.code})</option>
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
                onChange={(e) => setForm({ ...form, officeId: e.target.value, locationId: "" })}
                className={assetSelectCls}
              >
                <option value="">Select Office</option>
                {(masters.data?.offices ?? []).map((o) => (
                  <option key={o.id} value={o.id}>{o.name}</option>
                ))}
              </select>
            </AssetField>

            <AssetField label="Location">
              <select value={form.locationId} onChange={(e) => setForm({ ...form, locationId: e.target.value })} className={assetSelectCls}>
                <option value="">Select Location</option>
                {formLocations.map((l) => (
                  <option key={l.id} value={l.id}>{l.name}</option>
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
              <select value={form.physicalCondition} onChange={(e) => setForm({ ...form, physicalCondition: e.target.value })} className={assetSelectCls}>
                {PHYSICAL_CONDITIONS.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </AssetField>

            <AssetField label="Acquisition Type">
              <select value={form.acquisitionType} onChange={(e) => setForm({ ...form, acquisitionType: e.target.value })} className={assetSelectCls}>
                {ACQUISITION_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Purchase, Financials & Warranty">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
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
                step="0.01"
                value={form.purchaseCost}
                onChange={(e) => {
                  const costStr = e.target.value;
                  const cat = (masters.data?.categories ?? []).find((c) => c.id === form.categoryId);
                  const computedSalvage = cat && Number(costStr) > 0 ? String(Math.round((Number(costStr) * cat.salvagePercent) / 100)) : form.salvageValue;
                  setForm({ ...form, purchaseCost: costStr, salvageValue: computedSalvage });
                }}
                placeholder="0.00"
                className={assetInputCls}
              />
            </AssetField>

            <AssetField label="Salvage Value (৳)">
              <input
                type="number"
                min="0"
                step="0.01"
                value={form.salvageValue}
                onChange={(e) => setForm({ ...form, salvageValue: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>

            <AssetField label="Useful Life (Years)">
              <input
                type="number"
                min="0"
                value={form.usefulLifeYears}
                onChange={(e) => setForm({ ...form, usefulLifeYears: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>

            <AssetField label="Depreciation Method" className="lg:col-span-2">
              <select value={form.depreciationMethod} onChange={(e) => setForm({ ...form, depreciationMethod: e.target.value })} className={assetSelectCls}>
                {DEPRECIATION_METHODS.map((m) => (
                  <option key={m.value} value={m.value}>{m.label}</option>
                ))}
              </select>
            </AssetField>

            <AssetField label="Supplier / Vendor">
              <input
                list="asset-suppliers-list"
                value={form.supplierName}
                onChange={(e) => setForm({ ...form, supplierName: e.target.value })}
                placeholder="Vendor Name"
                className={assetInputCls}
              />
              <datalist id="asset-suppliers-list">
                {(masters.data?.suppliers ?? []).map((s) => (
                  <option key={s.id} value={s.name} />
                ))}
              </datalist>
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

        <AssetSectionCard title="Registered Assets" noPadding>
          <AssetDataTable columns={embeddedColumns} rows={list} loading={assets.loading} emptyText="No registered assets yet." />
        </AssetSectionCard>
      </AssetPageShell>
    );
  }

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
            disabled={!total || exporting}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink shadow-2xs hover:bg-control disabled:opacity-50"
          >
            {exporting ? <Spinner className="size-3.5" /> : <FileSpreadsheet className="size-3.5 text-emerald-600" />} Excel
          </button>
          <Link
            href={assetPaths.labels}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink shadow-2xs hover:bg-control"
          >
            <QrCode className="size-3.5 text-blue-600" /> QR Labels
          </Link>
          <button
            type="button"
            onClick={() => setViewMode("create")}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700 shadow-2xs"
          >
            <Plus className="size-3.5" /> Add Asset
          </button>
        </div>
      </div>

      {/* Filters Card */}
      <div className="rounded-lg border border-line/80 bg-surface p-3 shadow-2xs shrink-0">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          <FilterMultiSelect
            options={(masters.data?.offices ?? []).map((o) => ({ value: o.id, label: o.name }))}
            value={officeIds}
            onChange={setOfficeIds}
            placeholder="All Branches / Offices"
          />
          <FilterMultiSelect
            options={(masters.data?.categories ?? []).map((c) => ({ value: c.id, label: c.name }))}
            value={categoryIds}
            onChange={setCategoryIds}
            placeholder="All Categories"
          />
          <FilterMultiSelect
            options={(masters.data?.locations ?? []).map((l) => ({ value: l.id, label: l.name }))}
            value={locationIds}
            onChange={setLocationIds}
            placeholder="All Locations"
          />
          <FilterMultiSelect
            options={ALLOCATION_STATUSES.map((s) => ({ value: s, label: s.replace(/_/g, " ") }))}
            value={allocationStatuses}
            onChange={setAllocationStatuses}
            placeholder="All Allocation Status"
          />
          <FilterMultiSelect
            options={PHYSICAL_CONDITIONS.map((c) => ({ value: c, label: c }))}
            value={physicalConditions}
            onChange={setPhysicalConditions}
            placeholder="All Conditions"
          />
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
                    <td className="px-2 py-2 text-center whitespace-nowrap">
                      <AssetRowActions>
                        <AssetIconAction icon={<Eye />} label={`View ${a.assetTag}`} tone="primary" onClick={() => router.push(assetPaths.assetDetail(a.id))} />
                        <AssetIconAction icon={<Pencil />} label={`Edit ${a.assetTag}`} disabled={retired(a)} onClick={() => setEditing(a)} />
                        <AssetIconAction
                          icon={<UserCheck />}
                          label={a.allocationStatus === "AVAILABLE" ? `Allocate ${a.assetTag}` : "Only an available asset can be allocated"}
                          disabled={retired(a) || a.allocationStatus !== "AVAILABLE"}
                          onClick={() => go(assetPaths.allocations, a)}
                        />
                        <AssetIconAction icon={<ArrowLeftRight />} label={`Transfer ${a.assetTag}`} disabled={retired(a) || a.allocationStatus === "IN_TRANSIT"} onClick={() => go(assetPaths.transfers, a)} />
                        <AssetIconAction icon={<Wrench />} label={`Maintenance for ${a.assetTag}`} disabled={retired(a)} onClick={() => go(assetPaths.maintenance, a)} />
                        <AssetIconAction icon={<ShieldCheck />} label={`Warranty / insurance for ${a.assetTag}`} disabled={retired(a)} onClick={() => go(assetPaths.warrantyInsurance, a)} />
                        <AssetIconAction icon={<Calculator />} label={`Capitalize ${a.assetTag}`} disabled={retired(a)} onClick={() => go(assetPaths.capitalization, a)} />
                        <AssetAttachmentsButton entityType="ASSET" entityId={a.id} label={a.assetTag} />
                        <AssetIconAction icon={<ArchiveX />} label={`Dispose ${a.assetTag}`} tone="danger" disabled={retired(a) || a.lifecycleStatus === "PENDING_DISPOSAL" || a.allocationStatus === "IN_TRANSIT"} onClick={() => go(assetPaths.disposal, a)} />
                        <AssetIconAction icon={<Trash2 />} label={`Delete ${a.assetTag} (only without history)`} tone="danger" onClick={() => setDeleting(a)} />
                      </AssetRowActions>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-2 text-xs text-ink-muted shrink-0">
          <span>
            Total Registered Assets: <strong className="text-ink">{total}</strong>
            {total > 0 && (
              <span className="ml-2">
                (showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)})
              </span>
            )}
          </span>
          <span className="inline-flex items-center gap-1">
            <button type="button" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1 || assets.loading} className="h-7 rounded border border-line px-2.5 font-medium text-ink hover:bg-control disabled:opacity-40">
              Prev
            </button>
            <span className="px-1 tabular-nums">
              Page {page} / {pages}
            </span>
            <button type="button" onClick={() => setPage((p) => Math.min(pages, p + 1))} disabled={page >= pages || assets.loading} className="h-7 rounded border border-line px-2.5 font-medium text-ink hover:bg-control disabled:opacity-40">
              Next
            </button>
          </span>
        </div>
      </div>
      <AssetEditModal
        open={!!editing}
        title={`Edit ${editing?.assetTag ?? "asset"}`}
        initial={editingInitial}
        fields={[
          { name: "assetName", label: "Asset Name", required: true, wide: true },
          { name: "department", label: "Department" },
          { name: "physicalCondition", label: "Condition", type: "select", options: PHYSICAL_CONDITIONS.map((c) => ({ value: c, label: c })) },
          {
            name: "lifecycleStatus",
            label: "Status",
            type: "select",
            options: ["DRAFT", "REGISTERED", "ACTIVE"].map((c) => ({ value: c, label: c })),
          },
          { name: "remarks", label: "Remarks", type: "textarea" },
        ]}
        onClose={() => setEditing(null)}
        onSave={async (v) => {
          if (!editing) return;
          try {
            await assetsApi.updateAsset(editing.id, v);
            toast.success(`${editing.assetTag} updated`);
            setEditing(null);
            assets.reload();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Update failed");
          }
        }}
      />
      <AssetConfirm
        open={!!deleting}
        question={`Delete ${deleting?.assetTag ?? "asset"}?`}
        detail="Only an asset registered by mistake, with no allocation, transfer, maintenance or posting, can be deleted. Otherwise use Disposal."
        onNo={() => setDeleting(null)}
        onYes={async () => {
          if (!deleting) return;
          try {
            await assetsApi.deleteAsset(deleting.id);
            toast.success(`${deleting.assetTag} deleted`);
            setDeleting(null);
            assets.reload();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Delete failed");
          }
        }}
      />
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
