"use client";

import { useState } from "react";
import Link from "next/link";
import { Ban, Check, Eye, PackageCheck, Pencil, Plus, Trash2, XCircle } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetPaths } from "@/features/assets/paths";
import { assetsApi } from "@/features/assets/services/assets.api";
import { fmtBdt, type AssetPurchaseOrderDto } from "@/features/assets/types";
import { AssetAttachmentsButton } from "@/features/assets/components/AssetAttachments";
import { AssetPrintButton, AssetPrintModal, AssetReasonPrompt, fmtDate, type AssetPrintSpec } from "@/features/assets/components/AssetDocs";
import { AssetDetailModal, AssetIconAction, AssetRowActions, type DetailSpec } from "@/features/assets/components/AssetRowKit";
import {
  AssetDataTable,
  AssetField,
  AssetFormHeader,
  AssetPageShell,
  AssetSectionCard,
  AssetStatusPill,
  assetInputCls,
  assetReadonlyCls,
  assetSelectCls,
  useUrlPrefill,
  type AssetTableColumn,
} from "@/features/assets/components/AssetErpUi";

interface LineDraft {
  key: string;
  categoryId: string;
  itemName: string;
  brand: string;
  model: string;
  specification: string;
  quantity: string;
  unitPrice: string;
  vatPercent: string;
}

const newLine = (overrides?: Partial<LineDraft>): LineDraft => ({
  key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  categoryId: "",
  itemName: "",
  brand: "",
  model: "",
  specification: "",
  quantity: "1",
  unitPrice: "0",
  vatPercent: "0",
  ...overrides,
});

const emptyHeader = () => ({
  requisitionId: "",
  supplierId: "",
  supplierName: "",
  officeId: "",
  locationId: "",
  department: "",
  orderDate: new Date().toISOString().slice(0, 10),
  expectedDeliveryDate: "",
  paymentTerms: "30 Days Credit",
  discountAmount: "0",
  remarks: "",
});

const r2 = (n: number) => Math.round(n * 100) / 100;

export default function AssetPurchaseOrdersPage() {
  const [viewMode, setViewMode] = useState<"list" | "create">("list");
  const [saving, setSaving] = useState(false);
  const [receivingId, setReceivingId] = useState<string | null>(null);
  const [header, setHeader] = useState(emptyHeader);
  const [lines, setLines] = useState<LineDraft[]>([newLine()]);
  const [pendingReqId, setPendingReqId] = useState("");
  // Editing an order still waiting for approval (null = a new one).
  const [editingId, setEditingId] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<AssetPurchaseOrderDto | null>(null);
  const [printSpec, setPrintSpec] = useState<AssetPrintSpec | null>(null);
  const [viewSpec, setViewSpec] = useState<DetailSpec | null>(null);

  const masters = useResource("asset-masters", () => assetsApi.masters());
  const orders = useResource("asset-purchase-orders-list", () => assetsApi.listPurchaseOrders());
  const approvedReqs = useResource("asset-reqs-for-po", () => assetsApi.listRequisitions());

  useUrlPrefill((sp) => {
    if (sp.get("create") === "1") {
      setViewMode("create");
      const reqId = sp.get("requisitionId") ?? "";
      const itemName = sp.get("itemName") ?? "";
      const categoryId = sp.get("categoryId") ?? "";
      const department = sp.get("department") ?? "";
      const qty = sp.get("quantity") ?? "1";
      const budget = sp.get("budget") ?? "";
      if (reqId || department) {
        setHeader((h) => ({ ...h, requisitionId: reqId || h.requisitionId, department: department || h.department }));
      }
      // A linked requisition fills every one of its lines once the list has loaded (below).
      if (reqId) setPendingReqId(reqId);
      else if (itemName) {
        const qNum = Math.max(1, Number(qty) || 1);
        const unitPrice = budget ? String(r2(Number(budget) / qNum)) : "0";
        setLines([newLine({ categoryId, itemName, quantity: String(qNum), unitPrice })]);
      }
    }
  });

  const eligibleReqs = (approvedReqs.data ?? []).filter(
    (r) => r.status === "APPROVED" || r.status === "PROCUREMENT_REQUESTED"
  );
  const formLocations = header.officeId
    ? (masters.data?.locations ?? []).filter((l) => !l.officeId || l.officeId === header.officeId)
    : masters.data?.locations ?? [];

  const totals = lines.reduce(
    (acc, l) => {
      const q = Math.max(0, Number(l.quantity) || 0);
      const p = Math.max(0, Number(l.unitPrice) || 0);
      const v = Math.max(0, Number(l.vatPercent) || 0);
      const base = r2(q * p);
      const vat = r2((base * v) / 100);
      return { subtotal: r2(acc.subtotal + base), vat: r2(acc.vat + vat) };
    },
    { subtotal: 0, vat: 0 }
  );
  const discount = Math.max(0, Number(header.discountAmount) || 0);
  const grandTotal = Math.max(0, r2(totals.subtotal + totals.vat - discount));

  const updateLine = (key: string, patch: Partial<LineDraft>) => {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  };

  const applyRequisition = (reqId: string) => {
    const req = eligibleReqs.find((r) => r.id === reqId);
    if (!req) {
      setHeader((h) => ({ ...h, requisitionId: "" }));
      return;
    }
    setHeader((h) => ({
      ...h,
      requisitionId: req.id,
      department: req.department ?? h.department,
      remarks: req.purpose ?? h.remarks,
    }));
    // One PO line per requisition line; unit price starts from the line's budget per unit.
    const source = req.lines?.length
      ? req.lines
      : [{ categoryId: req.categoryId, itemName: req.itemName, specification: req.specification, quantity: req.quantity, estimatedBudget: req.estimatedBudget }];
    setLines(
      source.map((l) =>
        newLine({
          categoryId: l.categoryId ?? "",
          itemName: l.itemName,
          specification: l.specification ?? "",
          quantity: String(l.quantity || 1),
          unitPrice: String(l.quantity > 0 ? r2(l.estimatedBudget / l.quantity) : l.estimatedBudget || 0),
        }),
      ),
    );
  };

  // A link with ?requisitionId= fills all its lines once the requisition list has loaded.
  if (pendingReqId && approvedReqs.data) {
    setPendingReqId("");
    if (eligibleReqs.some((r) => r.id === pendingReqId)) applyRequisition(pendingReqId);
  }

  const startNew = () => {
    setEditingId(null);
    setHeader(emptyHeader());
    setLines([newLine()]);
    setViewMode("create");
  };

  const startEdit = (po: AssetPurchaseOrderDto) => {
    setEditingId(po.id);
    setHeader({
      requisitionId: po.requisitionId ?? "",
      supplierId: po.supplierId ?? "",
      supplierName: po.supplierName,
      officeId: po.officeId ?? "",
      locationId: po.locationId ?? "",
      department: po.department ?? "",
      orderDate: po.orderDate,
      expectedDeliveryDate: po.expectedDeliveryDate ?? "",
      paymentTerms: po.paymentTerms ?? "",
      discountAmount: String(po.discountAmount ?? 0),
      remarks: po.remarks ?? "",
    });
    setLines(
      po.lines.map((l) =>
        newLine({
          categoryId: l.categoryId ?? "",
          itemName: l.itemName,
          brand: l.brand ?? "",
          model: l.model ?? "",
          specification: l.specification ?? "",
          quantity: String(l.quantity),
          unitPrice: String(l.unitPrice),
          vatPercent: String(l.vatPercent),
        }),
      ),
    );
    setViewMode("create");
  };

  const cancelOrder = async (reason: string) => {
    if (!cancelTarget) return;
    try {
      const res = await assetsApi.cancelPurchaseOrder(cancelTarget.id, reason);
      toast.success(res.status === "CLOSED" ? `${cancelTarget.poNumber} closed; the rest will not be received.` : `${cancelTarget.poNumber} cancelled`);
      setCancelTarget(null);
      orders.reload();
      approvedReqs.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Cancel failed");
    }
  };

  const printOrder = (po: AssetPurchaseOrderDto) => {
    setPrintSpec({
      title: "Asset Purchase Order",
      officeName: po.officeName,
      metaLeft: [
        ["PO Number", po.poNumber],
        ["Order Date", fmtDate(po.orderDate)],
        ["Supplier", po.supplierName],
        ["Requisition", po.requisitionNo ?? ""],
      ],
      metaRight: [
        ["Office", po.officeName ?? ""],
        ["Delivery Location", po.locationName ?? ""],
        ["Expected Delivery", fmtDate(po.expectedDeliveryDate)],
        ["Payment Terms", po.paymentTerms ?? ""],
      ],
      columns: [
        { header: "SL", align: "center", widthClass: "w-10" },
        { header: "Item" },
        { header: "Brand / Model" },
        { header: "Qty", align: "right" },
        { header: "Received", align: "right" },
        { header: "Unit Price", align: "right" },
        { header: "VAT %", align: "right" },
        { header: "Line Total", align: "right" },
      ],
      rows: po.lines.map((l, i) => [i + 1, l.itemName, [l.brand, l.model].filter(Boolean).join(" / "), l.quantity, l.receivedQuantity, fmtBdt(l.unitPrice), l.vatPercent, fmtBdt(l.lineTotal)]),
      totalRows: [
        ["", "", "", "", "", "", "Subtotal", fmtBdt(po.subtotal)],
        ["", "", "", "", "", "", "VAT", fmtBdt(po.vatAmount)],
        ["", "", "", "", "", "", "Discount", fmtBdt(po.discountAmount)],
        ["", "", "", "", "", "", "Total", fmtBdt(po.totalAmount)],
      ],
      signatures: [{ roleLabel: "Prepared By", name: po.createdBy ?? "" }, { roleLabel: "Approved By", name: po.approvedBy ?? "" }, { roleLabel: "Supplier Acknowledgement" }],
    });
  };

  const submit = async (keepOpen: boolean) => {
    if (!header.supplierName.trim()) {
      toast.error("Supplier / Vendor is required.");
      return;
    }
    const validLines = lines.filter((l) => l.itemName.trim());
    if (!validLines.length) {
      toast.error("Add at least one asset item line.");
      return;
    }
    setSaving(true);
    try {
      const save = editingId ? (body: Record<string, unknown>) => assetsApi.editPurchaseOrder(editingId, body) : assetsApi.createPurchaseOrder;
      await save({
        ...header,
        discountAmount: discount,
        lines: validLines.map((l) => ({
          categoryId: l.categoryId || null,
          itemName: l.itemName.trim(),
          brand: l.brand.trim() || null,
          model: l.model.trim() || null,
          specification: l.specification.trim() || null,
          quantity: Math.max(1, Number(l.quantity) || 1),
          unitPrice: Math.max(0, Number(l.unitPrice) || 0),
          vatPercent: Math.max(0, Number(l.vatPercent) || 0),
        })),
      });
      toast.success(editingId ? "Asset PO updated; it goes through approval again." : "Asset Purchase Order created & sent for Multilayer Approval!");
      setEditingId(null);
      setHeader(emptyHeader());
      setLines([newLine()]);
      orders.reload();
      approvedReqs.reload();
      if (!keepOpen) setViewMode("list");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create Asset PO");
    } finally {
      setSaving(false);
    }
  };

  const handleApprove = async (po: AssetPurchaseOrderDto) => {
    try {
      const res = await assetsApi.approvePurchaseOrder(po.id);
      toast.success(res.approvalNote || `Asset PO ${po.poNumber} approved!`);
      orders.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Approval failed");
    }
  };

  const handleReject = async (po: AssetPurchaseOrderDto) => {
    try {
      await assetsApi.rejectPurchaseOrder(po.id);
      toast.success(`Asset PO ${po.poNumber} rejected`);
      orders.reload();
      approvedReqs.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Rejection failed");
    }
  };

  const handleReceive = async (po: AssetPurchaseOrderDto) => {
    setReceivingId(po.id);
    try {
      const res = await assetsApi.receivePurchaseOrder(po.id);
      toast.success(`Received! ${res.registeredAssets.length} asset(s) auto-registered in Asset Registry.`);
      orders.reload();
      approvedReqs.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Receive failed");
    } finally {
      setReceivingId(null);
    }
  };

  const list = orders.data ?? [];

  const embeddedColumns: AssetTableColumn<AssetPurchaseOrderDto>[] = [
    { key: "po", header: "PO Number", render: (o) => <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">{o.poNumber}</span> },
    { key: "req", header: "Requisition", render: (o) => o.requisitionNo || "Direct PO" },
    { key: "sup", header: "Supplier / Vendor", render: (o) => <span className="font-semibold text-ink">{o.supplierName}</span> },
    {
      key: "items",
      header: "Assets Ordered",
      render: (o) => o.lines.map((l) => `${l.itemName} (×${l.quantity})`).join(", "),
    },
    { key: "date", header: "Order Date", render: (o) => o.orderDate },
    { key: "total", header: "Total Amount", align: "right", render: (o) => <span className="font-bold tabular-nums">{fmtBdt(o.totalAmount)}</span> },
    { key: "status", header: "Status", render: (o) => <AssetStatusPill status={o.status} /> },
  ];

  if (viewMode === "create") {
    return (
      <AssetPageShell>
        <AssetFormHeader
          title={editingId ? "Edit Asset Purchase Order" : "Create Asset Purchase Order"}
          badge={editingId ? "Approval restarts after saving" : header.requisitionId ? "Linked to Requisition" : undefined}
          onBack={() => setViewMode("list")}
          onSave={() => submit(false)}
          onSaveAndNew={() => submit(true)}
          saving={saving}
        />

        <AssetSectionCard title="Order & Supplier Information">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <AssetField label="From Approved Requisition">
              <select
                value={header.requisitionId}
                onChange={(e) => applyRequisition(e.target.value)}
                className={assetSelectCls}
              >
                <option value="">Direct Asset PO (No Requisition)</option>
                {eligibleReqs.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.requisitionNo} — {r.itemName} (×{r.quantity})
                  </option>
                ))}
              </select>
            </AssetField>

            <AssetField label="Select Supplier">
              <select
                value={header.supplierId}
                onChange={(e) => {
                  const sup = (masters.data?.suppliers ?? []).find((s) => s.id === e.target.value);
                  setHeader({
                    ...header,
                    supplierId: e.target.value,
                    supplierName: sup?.name ?? header.supplierName,
                  });
                }}
                className={assetSelectCls}
              >
                <option value="">Pick Supplier (or type name)</option>
                {(masters.data?.suppliers ?? []).map((s) => (
                  <option key={s.id} value={s.id}>{s.name} ({s.code})</option>
                ))}
              </select>
            </AssetField>

            <AssetField label="Supplier / Vendor Name" required>
              <input
                value={header.supplierName}
                onChange={(e) => setHeader({ ...header, supplierName: e.target.value })}
                placeholder="Vendor Name"
                className={assetInputCls}
              />
            </AssetField>

            <AssetField label="Order Date" required>
              <input
                type="date"
                value={header.orderDate}
                onChange={(e) => setHeader({ ...header, orderDate: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>

            <AssetField label="Delivery Office / Branch">
              <select
                value={header.officeId}
                onChange={(e) => setHeader({ ...header, officeId: e.target.value, locationId: "" })}
                className={assetSelectCls}
              >
                <option value="">Select Office</option>
                {(masters.data?.offices ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            </AssetField>

            <AssetField label="Target Asset Location">
              <select
                value={header.locationId}
                onChange={(e) => setHeader({ ...header, locationId: e.target.value })}
                className={assetSelectCls}
              >
                <option value="">Select Location</option>
                {formLocations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </AssetField>

            <AssetField label="Department">
              <input
                value={header.department}
                onChange={(e) => setHeader({ ...header, department: e.target.value })}
                placeholder="e.g. IT, Production"
                className={assetInputCls}
              />
            </AssetField>

            <AssetField label="Expected Delivery Date">
              <input
                type="date"
                value={header.expectedDeliveryDate}
                onChange={(e) => setHeader({ ...header, expectedDeliveryDate: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>

            <AssetField label="Payment Terms">
              <input
                value={header.paymentTerms}
                onChange={(e) => setHeader({ ...header, paymentTerms: e.target.value })}
                placeholder="e.g. 30 Days Credit / Cash"
                className={assetInputCls}
              />
            </AssetField>

            <AssetField label="Discount (৳)">
              <input
                type="number"
                min="0"
                step="0.01"
                value={header.discountAmount}
                onChange={(e) => setHeader({ ...header, discountAmount: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>

            <AssetField label="Remarks" className="sm:col-span-2">
              <input
                value={header.remarks}
                onChange={(e) => setHeader({ ...header, remarks: e.target.value })}
                placeholder="Delivery instructions or warranty terms..."
                className={assetInputCls}
              />
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard
          title="Asset Line Items"
          headerRight={
            <button
              type="button"
              onClick={() => setLines((prev) => [...prev, newLine()])}
              className="inline-flex h-7 items-center gap-1 rounded bg-blue-600 px-2.5 text-[11px] font-semibold text-white hover:bg-blue-700"
            >
              <Plus className="size-3" /> Add Item Row
            </button>
          }
        >
          <div className="overflow-x-auto rounded border border-line dark:border-slate-800">
            <table className="w-full border-collapse text-xs">
              <thead className="bg-grid-head dark:bg-slate-800 border-b border-line text-[11px] font-semibold uppercase tracking-wider text-ink">
                <tr>
                  <th className="py-2 px-2.5 text-center w-10">SL</th>
                  <th className="py-2 px-2.5 min-w-[140px]">Category</th>
                  <th className="py-2 px-2.5 min-w-[180px]">Asset Name *</th>
                  <th className="py-2 px-2.5 min-w-[110px]">Brand</th>
                  <th className="py-2 px-2.5 min-w-[110px]">Model</th>
                  <th className="py-2 px-2.5 w-20 text-right">Qty *</th>
                  <th className="py-2 px-2.5 w-28 text-right">Unit Price (৳)</th>
                  <th className="py-2 px-2.5 w-20 text-right">VAT %</th>
                  <th className="py-2 px-2.5 w-28 text-right">Line Total</th>
                  <th className="py-2 px-2.5 w-10 text-center">Del</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/80">
                {lines.map((l, idx) => {
                  const base = r2((Number(l.quantity) || 0) * (Number(l.unitPrice) || 0));
                  const lTotal = r2(base + r2((base * (Number(l.vatPercent) || 0)) / 100));
                  return (
                    <tr key={l.key}>
                      <td className="py-2 px-2.5 text-center text-ink-faint">{idx + 1}</td>
                      <td className="py-1.5 px-2">
                        <select value={l.categoryId} onChange={(e) => updateLine(l.key, { categoryId: e.target.value })} className={assetSelectCls}>
                          <option value="">Select Category</option>
                          {(masters.data?.categories ?? []).map((c) => (
                            <option key={c.id} value={c.id}>{c.name} ({c.code})</option>
                          ))}
                        </select>
                      </td>
                      <td className="py-1.5 px-2">
                        <input
                          value={l.itemName}
                          onChange={(e) => updateLine(l.key, { itemName: e.target.value })}
                          placeholder="e.g. Dell Latitude 5440"
                          className={assetInputCls}
                        />
                      </td>
                      <td className="py-1.5 px-2">
                        <input value={l.brand} onChange={(e) => updateLine(l.key, { brand: e.target.value })} placeholder="Brand" className={assetInputCls} />
                      </td>
                      <td className="py-1.5 px-2">
                        <input value={l.model} onChange={(e) => updateLine(l.key, { model: e.target.value })} placeholder="Model" className={assetInputCls} />
                      </td>
                      <td className="py-1.5 px-2">
                        <input type="number" min="1" value={l.quantity} onChange={(e) => updateLine(l.key, { quantity: e.target.value })} className={`${assetInputCls} text-right`} />
                      </td>
                      <td className="py-1.5 px-2">
                        <input type="number" min="0" step="0.01" value={l.unitPrice} onChange={(e) => updateLine(l.key, { unitPrice: e.target.value })} className={`${assetInputCls} text-right`} />
                      </td>
                      <td className="py-1.5 px-2">
                        <input type="number" min="0" step="0.5" value={l.vatPercent} onChange={(e) => updateLine(l.key, { vatPercent: e.target.value })} className={`${assetInputCls} text-right`} />
                      </td>
                      <td className="py-1.5 px-2.5 text-right font-semibold tabular-nums text-ink">{fmtBdt(lTotal)}</td>
                      <td className="py-1.5 px-2 text-center">
                        <button
                          type="button"
                          disabled={lines.length <= 1}
                          onClick={() => setLines((prev) => prev.filter((x) => x.key !== l.key))}
                          className="rounded p-1 text-rose-600 hover:bg-rose-50 disabled:opacity-30"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <AssetField label="Subtotal">
              <input readOnly value={fmtBdt(totals.subtotal)} className={assetReadonlyCls} />
            </AssetField>
            <AssetField label="VAT">
              <input readOnly value={fmtBdt(totals.vat)} className={assetReadonlyCls} />
            </AssetField>
            <AssetField label="Discount">
              <input readOnly value={fmtBdt(discount)} className={assetReadonlyCls} />
            </AssetField>
            <AssetField label="Grand Total">
              <input readOnly value={fmtBdt(grandTotal)} className={`${assetReadonlyCls} font-bold text-blue-700 dark:text-blue-300`} />
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Asset Purchase Orders" noPadding>
          <AssetDataTable columns={embeddedColumns} rows={list} loading={orders.loading} emptyText="No asset purchase orders yet." />
        </AssetSectionCard>
      </AssetPageShell>
    );
  }

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-3 text-ink">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[15px] font-bold text-ink">Asset Purchase Orders</h1>
          <p className="text-[11px] text-ink-muted">Vendor purchase orders for fixed assets with Multilayer Approval and direct receive into Asset Registry</p>
        </div>
        <button
          type="button"
          onClick={startNew}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700 shadow-2xs"
        >
          <Plus className="size-3.5" /> New Asset PO
        </button>
      </div>

      <div className="overflow-hidden rounded-lg border border-line/80 bg-surface shadow-2xs">
        <div className="overflow-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-left text-[11.5px] font-semibold">
                <th className="px-3 py-2">PO Number</th>
                <th className="px-3 py-2">Requisition</th>
                <th className="px-3 py-2">Supplier / Vendor</th>
                <th className="px-3 py-2">Assets Ordered</th>
                <th className="px-3 py-2">Order Date</th>
                <th className="px-3 py-2 text-right">Total Amount</th>
                <th className="px-3 py-2">Approval / Status</th>
                <th className="px-3 py-2 text-center">Actions</th>
              </tr>
            </thead>
            <tbody>
              {orders.loading ? (
                <tr><td colSpan={8} className="py-10 text-center"><Spinner label="Loading asset purchase orders..." /></td></tr>
              ) : !list.length ? (
                <tr><td colSpan={8} className="py-10 text-center text-ink-faint">No asset purchase orders yet. Click &ldquo;New Asset PO&rdquo; to create one.</td></tr>
              ) : (
                list.map((po) => {
                  const totalOrdered = po.lines.reduce((s, l) => s + l.quantity, 0);
                  const totalReceived = po.lines.reduce((s, l) => s + l.receivedQuantity, 0);
                  return (
                    <tr key={po.id} className="border-b border-line/60 hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                      <td className="px-3 py-2 font-mono font-semibold text-blue-700 dark:text-blue-400 whitespace-nowrap">{po.poNumber}</td>
                      <td className="px-3 py-2 font-mono text-[11px] text-ink-muted whitespace-nowrap">
                        {po.requisitionNo ? (
                          <Link href={assetPaths.requisitions} className="text-blue-600 hover:underline">{po.requisitionNo}</Link>
                        ) : (
                          "Direct PO"
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-semibold text-ink">{po.supplierName}</div>
                        <div className="text-[11px] text-ink-muted">{po.officeName || po.department || "—"}</div>
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-medium text-ink">
                          {po.lines.map((l) => `${l.itemName} (×${l.quantity})`).join(", ")}
                        </div>
                        <div className="text-[11px] text-ink-muted">
                          Received: {totalReceived} / {totalOrdered} unit(s)
                        </div>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">{po.orderDate}</td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums whitespace-nowrap">{fmtBdt(po.totalAmount)}</td>
                      <td className="px-3 py-2">
                        <AssetStatusPill status={po.status} />
                        {po.status === "PENDING" && po.currentStage && (
                          <div className="mt-0.5 text-[10.5px] font-medium text-amber-700 dark:text-amber-300">
                            Stage {po.currentStage.stageNo}/{po.currentStage.stages}: {po.currentStage.name}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-center whitespace-nowrap">
                        <AssetRowActions>
                          <AssetIconAction
                            icon={<Eye />}
                            label={`View ${po.poNumber}`}
                            tone="primary"
                            onClick={() =>
                              setViewSpec({
                                title: `Asset Purchase Order — ${po.poNumber}`,
                                info: [
                                  ["PO Number", po.poNumber],
                                  ["Status", po.status.replace(/_/g, " ")],
                                  ["Requisition", po.requisitionNo || "Direct PO"],
                                  ["Supplier / Vendor", po.supplierName],
                                  ["Office", po.officeName],
                                  ["Location", po.locationName],
                                  ["Department", po.department],
                                  ["Order Date", fmtDate(po.orderDate)],
                                  ["Expected Delivery", fmtDate(po.expectedDeliveryDate)],
                                  ["Payment Terms", po.paymentTerms],
                                  ["Subtotal", fmtBdt(po.subtotal)],
                                  ["VAT", fmtBdt(po.vatAmount)],
                                  ["Discount", fmtBdt(po.discountAmount)],
                                  ["Grand Total", fmtBdt(po.totalAmount)],
                                  ["Approved By", po.approvedBy],
                                  ["Remarks", po.remarks],
                                ],
                                table: {
                                  columns: ["#", "Asset / Item", "Category", "Brand / Model", "Ordered", "Received", "Unit Price", "VAT %", "Line Total"],
                                  alignRight: [4, 5, 6, 7, 8],
                                  rows: po.lines.map((l, idx) => [
                                    idx + 1,
                                    l.itemName,
                                    l.categoryName || "—",
                                    [l.brand, l.model].filter(Boolean).join(" ") || "—",
                                    l.quantity,
                                    l.receivedQuantity,
                                    fmtBdt(l.unitPrice),
                                    `${l.vatPercent}%`,
                                    fmtBdt(l.lineTotal),
                                  ]),
                                },
                              })
                            }
                          />
                          {po.status === "PENDING" && (
                            <>
                              <AssetIconAction icon={<Check />} label={`Approve ${po.poNumber}`} tone="success" onClick={() => handleApprove(po)} />
                              <AssetIconAction icon={<XCircle />} label={`Reject ${po.poNumber}`} tone="danger" onClick={() => handleReject(po)} />
                              <AssetIconAction icon={<Pencil />} label={`Edit ${po.poNumber} (approval restarts)`} onClick={() => startEdit(po)} />
                            </>
                          )}
                          {(po.status === "APPROVED" || po.status === "PARTIAL_RECEIVED") && (
                            <AssetIconAction
                              icon={<PackageCheck />}
                              label={`Receive ${po.poNumber} into Asset Registry`}
                              tone="primary"
                              busy={receivingId === po.id}
                              onClick={() => handleReceive(po)}
                            />
                          )}
                          <AssetPrintButton onClick={() => printOrder(po)} label={`Print ${po.poNumber}`} />
                          <AssetAttachmentsButton entityType="PURCHASE_ORDER" entityId={po.id} label={po.poNumber} />
                          {["PENDING", "APPROVED", "PARTIAL_RECEIVED"].includes(po.status) && (
                            <AssetIconAction
                              icon={<Ban />}
                              label={po.status === "PARTIAL_RECEIVED" ? `Close ${po.poNumber} (rest not coming)` : `Cancel ${po.poNumber}`}
                              tone="danger"
                              onClick={() => setCancelTarget(po)}
                            />
                          )}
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
      <AssetReasonPrompt
        open={!!cancelTarget}
        title={cancelTarget?.status === "PARTIAL_RECEIVED" ? `Close ${cancelTarget.poNumber}` : `Cancel ${cancelTarget?.poNumber ?? "order"}`}
        detail={
          cancelTarget?.status === "PARTIAL_RECEIVED"
            ? "Assets already received stay registered; the rest of the order will not be received."
            : "The order is cancelled and its requisition can be ordered again."
        }
        confirmLabel={cancelTarget?.status === "PARTIAL_RECEIVED" ? "Close Order" : "Cancel Order"}
        onCancel={() => setCancelTarget(null)}
        onConfirm={cancelOrder}
      />
    </div>
  );
}
