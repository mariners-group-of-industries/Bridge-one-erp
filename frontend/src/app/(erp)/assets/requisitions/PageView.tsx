"use client";

import { useState } from "react";
import Link from "next/link";
import { Boxes, Check, Plus, ShoppingCart, Trash2, UserCheck, XCircle } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetPaths } from "@/features/assets/paths";
import { assetsApi } from "@/features/assets/services/assets.api";
import { fmtBdt, type AssetRequisitionDto } from "@/features/assets/types";
import {
  AssetDataTable,
  AssetField,
  AssetFormHeader,
  AssetPageShell,
  AssetSectionCard,
  AssetStatusPill,
  assetInputCls,
  assetSelectCls,
  useUrlPrefill,
  type AssetTableColumn,
} from "@/features/assets/components/AssetErpUi";

const emptyForm = () => ({
  requestedById: "",
  requestedByName: "",
  officeId: "",
  department: "",
  priority: "NORMAL",
  requiredDate: "",
  purpose: "",
});

interface LineDraft {
  key: string;
  categoryId: string;
  itemName: string;
  specification: string;
  quantity: string;
  estimatedBudget: string;
}

let lineSeq = 0;
const newLine = (): LineDraft => ({ key: `l${++lineSeq}`, categoryId: "", itemName: "", specification: "", quantity: "1", estimatedBudget: "" });

export default function AssetRequisitionsPage() {
  const [viewMode, setViewMode] = useState<"list" | "create">("list");
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(emptyForm);

  useUrlPrefill((sp) => {
    if (sp.get("create") === "1") setViewMode("create");
  });

  const masters = useResource("asset-masters", () => assetsApi.masters());
  const reqs = useResource("asset-requisitions-list", () => assetsApi.listRequisitions());

  const [lines, setLines] = useState<LineDraft[]>(() => [newLine()]);
  const updateLine = (key: string, patch: Partial<LineDraft>) => setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const removeLine = (key: string) => setLines((prev) => (prev.length > 1 ? prev.filter((l) => l.key !== key) : prev));
  const totalQty = lines.reduce((sum, l) => sum + (Number(l.quantity) || 0), 0);
  const totalBudget = lines.reduce((sum, l) => sum + (Number(l.estimatedBudget) || 0), 0);

  const submit = async (keepOpen: boolean) => {
    if (!form.requestedByName.trim()) {
      toast.error("Requested By is required.");
      return;
    }
    const filled = lines.filter((l) => l.itemName.trim());
    if (!filled.length) {
      toast.error("Add at least one requested asset / item.");
      return;
    }
    const badQty = filled.findIndex((l) => !Number.isInteger(Number(l.quantity)) || Number(l.quantity) < 1);
    if (badQty >= 0) {
      toast.error(`Item ${badQty + 1}: quantity must be a whole number of at least 1.`);
      return;
    }
    if (filled.some((l) => Number(l.estimatedBudget || 0) < 0)) {
      toast.error("Estimated budget cannot be negative.");
      return;
    }
    setSaving(true);
    try {
      await assetsApi.createRequisition({
        ...form,
        lines: filled.map((l) => ({
          categoryId: l.categoryId || null,
          itemName: l.itemName.trim(),
          specification: l.specification.trim() || null,
          quantity: Number(l.quantity),
          estimatedBudget: Number(l.estimatedBudget || 0),
        })),
      });
      toast.success(filled.length > 1 ? `Asset requisition with ${filled.length} items submitted!` : "Asset requisition submitted!");
      setForm(emptyForm());
      setLines([newLine()]);
      reqs.reload();
      if (!keepOpen) setViewMode("list");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to submit requisition");
    } finally {
      setSaving(false);
    }
  };

  const handleApprove = async (r: AssetRequisitionDto) => {
    try {
      const res = await assetsApi.approveRequisition(r.id);
      toast.success(res.approvalNote || `Requisition ${r.requisitionNo} approved!`);
      reqs.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Approval failed");
    }
  };

  const handleReject = async (r: AssetRequisitionDto) => {
    try {
      await assetsApi.rejectRequisition(r.id);
      toast.success(`Requisition ${r.requisitionNo} rejected`);
      reqs.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Rejection failed");
    }
  };

  const updateStatus = async (id: string, status: string) => {
    try {
      await assetsApi.updateRequisition({ id, status });
      toast.success(`Requisition marked as ${status.replace(/_/g, " ")}`);
      reqs.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Action failed");
    }
  };

  const list = reqs.data ?? [];

  const embeddedColumns: AssetTableColumn<AssetRequisitionDto>[] = [
    {
      key: "no",
      header: "Req No",
      render: (r) => <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">{r.requisitionNo}</span>,
    },
    {
      key: "item",
      header: "Requested Item",
      render: (r) => (
        <RequestedItems r={r} />
      ),
    },
    {
      key: "requester",
      header: "Requested By / Dept",
      render: (r) => (
        <div>
          <div className="font-medium text-ink">{r.requestedByName}</div>
          <div className="text-[11px] text-ink-muted">{r.department || "—"}</div>
        </div>
      ),
    },
    { key: "qty", header: "Qty", align: "right", render: (r) => <span className="font-semibold tabular-nums">{r.quantity}</span> },
    { key: "budget", header: "Est. Budget", align: "right", render: (r) => <span className="tabular-nums">{fmtBdt(r.estimatedBudget)}</span> },
    { key: "priority", header: "Priority", render: (r) => <AssetStatusPill status={r.priority} /> },
    {
      key: "stock",
      header: "Stock Check",
      render: (r) => <AssetStatusPill status={r.stockAvailable ? "AVAILABLE" : "PENDING"} />,
    },
    { key: "status", header: "Status", render: (r) => <AssetStatusPill status={r.status} /> },
  ];

  if (viewMode === "create") {
    return (
      <AssetPageShell>
        <AssetFormHeader
          title="Submit Asset Requisition"
          onBack={() => setViewMode("list")}
          onSave={() => submit(false)}
          onSaveAndNew={() => submit(true)}
          saving={saving}
        />

        <AssetSectionCard title="Requester Information">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <AssetField label="Select Employee">
              <select
                value={form.requestedById}
                onChange={(e) => {
                  const emp = (masters.data?.employees ?? []).find((x) => x.id === e.target.value);
                  setForm({
                    ...form,
                    requestedById: e.target.value,
                    requestedByName: emp?.name ?? form.requestedByName,
                    department: emp?.department ?? form.department,
                    officeId: emp?.officeId ?? form.officeId,
                  });
                }}
                className={assetSelectCls}
              >
                <option value="">Pick Employee (or type name)</option>
                {(masters.data?.employees ?? []).map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.name} ({emp.code})
                  </option>
                ))}
              </select>
            </AssetField>

            <AssetField label="Requested By" required>
              <input
                value={form.requestedByName}
                onChange={(e) => setForm({ ...form, requestedByName: e.target.value })}
                placeholder="Employee Name"
                className={assetInputCls}
              />
            </AssetField>

            <AssetField label="Office / Branch">
              <select value={form.officeId} onChange={(e) => setForm({ ...form, officeId: e.target.value })} className={assetSelectCls}>
                <option value="">Select Office</option>
                {(masters.data?.offices ?? []).map((o) => (
                  <option key={o.id} value={o.id}>{o.name}</option>
                ))}
              </select>
            </AssetField>

            <AssetField label="Department">
              <input
                value={form.department}
                onChange={(e) => setForm({ ...form, department: e.target.value })}
                placeholder="e.g. IT, Operations"
                className={assetInputCls}
              />
            </AssetField>

            <AssetField label="Priority">
              <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} className={assetSelectCls}>
                <option value="LOW">Low</option>
                <option value="NORMAL">Normal</option>
                <option value="HIGH">High</option>
                <option value="URGENT">Urgent</option>
              </select>
            </AssetField>

            <AssetField label="Required By Date">
              <input
                type="date"
                value={form.requiredDate}
                onChange={(e) => setForm({ ...form, requiredDate: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>

            <AssetField label="Purpose & Justification" className="sm:col-span-2">
              <input
                value={form.purpose}
                onChange={(e) => setForm({ ...form, purpose: e.target.value })}
                placeholder="Why are these assets needed?"
                className={assetInputCls}
              />
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard
          title={`Requested Assets / Items (${lines.length})`}
          headerRight={
            <button
              type="button"
              onClick={() => setLines((prev) => [...prev, newLine()])}
              className="inline-flex h-7 items-center gap-1 rounded bg-blue-600 px-2.5 text-[11px] font-semibold text-white hover:bg-blue-700"
            >
              <Plus className="size-3.5" /> Add Item
            </button>
          }
          noPadding
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-xs">
              <thead>
                <tr className="border-b border-line bg-[#edf3fb] text-left text-[11.5px] font-semibold dark:bg-blue-950/40">
                  <th className="w-10 px-3 py-2 text-center">#</th>
                  <th className="w-52 px-2 py-2">Asset Category</th>
                  <th className="px-2 py-2">
                    Requested Asset / Item <span className="text-rose-600">*</span>
                  </th>
                  <th className="w-56 px-2 py-2">Specification</th>
                  <th className="w-24 px-2 py-2 text-right">Quantity</th>
                  <th className="w-36 px-2 py-2 text-right">Est. Budget (৳)</th>
                  <th className="w-12 px-2 py-2 text-center">
                    <span className="sr-only">Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, index) => (
                  <tr key={l.key} className="border-b border-line/60 align-top">
                    <td className="px-3 py-2 pt-3.5 text-center text-ink-faint">{index + 1}</td>
                    <td className="px-2 py-1.5">
                      <select aria-label={`Category of item ${index + 1}`} value={l.categoryId} onChange={(e) => updateLine(l.key, { categoryId: e.target.value })} className={assetSelectCls}>
                        <option value="">Select Category</option>
                        {(masters.data?.categories ?? []).map((c) => (
                          <option key={c.id} value={c.id}>{c.name} ({c.code})</option>
                        ))}
                      </select>
                    </td>
                    <td className="px-2 py-1.5">
                      <input
                        aria-label={`Requested item ${index + 1}`}
                        value={l.itemName}
                        onChange={(e) => updateLine(l.key, { itemName: e.target.value })}
                        placeholder="e.g. Dell Latitude 5440 Core i7"
                        className={assetInputCls}
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <input
                        aria-label={`Specification of item ${index + 1}`}
                        value={l.specification}
                        onChange={(e) => updateLine(l.key, { specification: e.target.value })}
                        placeholder="RAM, model, specs..."
                        className={assetInputCls}
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <input
                        aria-label={`Quantity of item ${index + 1}`}
                        type="number"
                        min="1"
                        step="1"
                        value={l.quantity}
                        onChange={(e) => updateLine(l.key, { quantity: e.target.value })}
                        className={`${assetInputCls} text-right tabular-nums`}
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <input
                        aria-label={`Estimated budget of item ${index + 1}`}
                        type="number"
                        min="0"
                        step="0.01"
                        value={l.estimatedBudget}
                        onChange={(e) => updateLine(l.key, { estimatedBudget: e.target.value })}
                        placeholder="0.00"
                        className={`${assetInputCls} text-right tabular-nums`}
                      />
                    </td>
                    <td className="px-2 py-1.5 text-center">
                      <button
                        type="button"
                        onClick={() => removeLine(l.key)}
                        disabled={lines.length === 1}
                        aria-label={`Remove item ${index + 1}`}
                        title={lines.length === 1 ? "At least one item is required" : "Remove item"}
                        className="inline-flex size-8 items-center justify-center rounded text-ink-faint hover:bg-rose-50 hover:text-rose-600 disabled:pointer-events-none disabled:opacity-30 dark:hover:bg-rose-500/10"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-canvas/60 font-semibold">
                  <td colSpan={4} className="px-3 py-2 text-right text-ink-muted">Total</td>
                  <td className="px-2 py-2 text-right tabular-nums">{totalQty}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{fmtBdt(totalBudget)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Asset Requisitions" noPadding>
          <AssetDataTable columns={embeddedColumns} rows={list} loading={reqs.loading} emptyText="No asset requisitions submitted yet." />
        </AssetSectionCard>
      </AssetPageShell>
    );
  }

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-3 text-ink">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[15px] font-bold text-ink">Asset Requisitions</h1>
          <p className="text-[11px] text-ink-muted">Employee &amp; department asset requests with stock availability check and approval workflow</p>
        </div>
        <button
          type="button"
          onClick={() => setViewMode("create")}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700 shadow-2xs"
        >
          <Plus className="size-3.5" /> New Requisition
        </button>
      </div>

      <div className="overflow-hidden rounded-lg border border-line/80 bg-surface shadow-2xs">
        <div className="overflow-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-left text-[11.5px] font-semibold">
                <th className="px-3 py-2">Req No</th>
                <th className="px-3 py-2">Requested Item</th>
                <th className="px-3 py-2">Requested By / Dept</th>
                <th className="px-3 py-2 text-right">Qty</th>
                <th className="px-3 py-2 text-right">Est. Budget</th>
                <th className="px-3 py-2">Priority</th>
                <th className="px-3 py-2">Stock Check</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2 text-center">Actions</th>
              </tr>
            </thead>
            <tbody>
              {reqs.loading ? (
                <tr><td colSpan={9} className="py-10 text-center"><Spinner label="Loading requisitions..." /></td></tr>
              ) : !list.length ? (
                <tr><td colSpan={9} className="py-10 text-center text-ink-faint">No asset requisitions submitted yet.</td></tr>
              ) : (
                list.map((r) => {
                  const allocHref = `${assetPaths.allocations}?create=1&requisitionId=${encodeURIComponent(r.id)}&employeeName=${encodeURIComponent(r.requestedByName)}&department=${encodeURIComponent(r.department ?? "")}&categoryId=${encodeURIComponent(r.categoryId ?? "")}`;
                  const poHref = `${assetPaths.purchaseOrders}?create=1&requisitionId=${encodeURIComponent(r.id)}&department=${encodeURIComponent(r.department ?? "")}`;
                  const regHref = `${assetPaths.registry}?create=1&requisitionId=${encodeURIComponent(r.id)}&itemName=${encodeURIComponent(r.itemName)}&categoryId=${encodeURIComponent(r.categoryId ?? "")}&department=${encodeURIComponent(r.department ?? "")}&cost=${encodeURIComponent(String(r.estimatedBudget || ""))}`;
                  return (
                    <tr key={r.id} className="border-b border-line/60 hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                      <td className="px-3 py-2 font-mono font-semibold text-blue-700 dark:text-blue-400">{r.requisitionNo}</td>
                      <td className="px-3 py-2">
                        <RequestedItems r={r} />
                        {r.purpose && <div className="text-[11px] text-ink-muted">{r.purpose}</div>}
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-medium">{r.requestedByName}</div>
                        <div className="text-[11px] text-ink-muted">{r.department || "—"}</div>
                      </td>
                      <td className="px-3 py-2 text-right font-semibold">{r.quantity}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtBdt(r.estimatedBudget)}</td>
                      <td className="px-3 py-2">
                        <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                          r.priority === "URGENT" ? "bg-rose-100 text-rose-700" :
                          r.priority === "HIGH" ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-700"
                        }`}>
                          {r.priority}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                          r.stockAvailable ? "bg-emerald-100 text-emerald-700" : "bg-orange-100 text-orange-700"
                        }`}>
                          {r.stockAvailable ? "In Stock" : "Needs Purchase"}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <AssetStatusPill status={r.status} />
                        {r.status === "PENDING" && r.currentStage && (
                          <div className="mt-0.5 text-[10.5px] font-medium text-amber-700 dark:text-amber-300">
                            Stage {r.currentStage.stageNo}/{r.currentStage.stages}: {r.currentStage.name}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-center">
                        {r.status === "PENDING" ? (
                          <div className="inline-flex items-center gap-1">
                            <button type="button" onClick={() => handleApprove(r)} title="Approve (Multilayer)" className="rounded bg-emerald-600 p-1 text-white hover:bg-emerald-700">
                              <Check className="size-3.5" />
                            </button>
                            <button type="button" onClick={() => updateStatus(r.id, "PROCUREMENT_REQUESTED")} title="Mark Procurement Requested" className="rounded bg-blue-600 p-1 text-white hover:bg-blue-700">
                              <ShoppingCart className="size-3.5" />
                            </button>
                            <button type="button" onClick={() => handleReject(r)} title="Reject" className="rounded bg-rose-600 p-1 text-white hover:bg-rose-700">
                              <XCircle className="size-3.5" />
                            </button>
                          </div>
                        ) : r.status === "APPROVED" || r.status === "PROCUREMENT_REQUESTED" ? (
                          <div className="inline-flex flex-wrap items-center justify-center gap-1">
                            <Link
                              href={poHref}
                              className="inline-flex items-center gap-1 rounded bg-indigo-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700"
                              title="Create Asset Purchase Order from this requisition"
                            >
                              <ShoppingCart className="size-3" /> Create PO
                            </Link>
                            {r.stockAvailable && (
                              <Link
                                href={allocHref}
                                className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                                title="Allocate an available asset to fulfill this requisition"
                              >
                                <UserCheck className="size-3" /> Allocate
                              </Link>
                            )}
                            <Link
                              href={regHref}
                              className="inline-flex items-center gap-1 rounded bg-blue-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-blue-700"
                              title="Register newly procured asset directly"
                            >
                              <Boxes className="size-3" /> Register
                            </Link>
                          </div>
                        ) : (
                          <span className="text-[11px] text-ink-faint">{r.approvedBy || "Processed"}</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/** The requisition's items, one per line (older single-item requisitions show their header). */
function RequestedItems({ r }: { r: AssetRequisitionDto }) {
  const lines = r.lines?.length ? r.lines : [{ id: r.id, itemName: r.itemName, categoryName: r.categoryName, quantity: r.quantity }];
  return (
    <ul className="space-y-0.5">
      {lines.map((l) => (
        <li key={l.id}>
          <span className="font-semibold text-ink">{l.itemName}</span>
          {lines.length > 1 && <span className="ml-1 tabular-nums text-ink-muted">× {l.quantity}</span>}
          <span className="ml-1 text-[11px] text-ink-muted">· {l.categoryName || "General"}</span>
        </li>
      ))}
    </ul>
  );
}
