"use client";

import { useState } from "react";
import { Check, ShoppingCart, XCircle } from "lucide-react";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetsApi } from "@/features/assets/services/assets.api";
import { fmtBdt, type AssetRequisitionDto } from "@/features/assets/types";
import {
  AssetDataTable,
  AssetField,
  AssetFormHeader,
  AssetListHeader,
  AssetPageShell,
  AssetSectionCard,
  AssetStatusPill,
  assetInputCls,
  assetSelectCls,
  type AssetTableColumn,
} from "@/features/assets/components/AssetErpUi";

const initialForm = () => ({
  targetType: "Employee" as "Employee" | "Department" | "Project",
  requestedByName: "",
  department: "",
  categoryId: "",
  itemName: "",
  specification: "",
  quantity: "1",
  estimatedBudget: "",
  priority: "NORMAL",
  requiredDate: new Date().toISOString().slice(0, 10),
  purpose: "",
});

export default function AssetRequisitionsPage() {
  const [createMode, setCreateMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(initialForm);

  const masters = useResource("asset-masters", () => assetsApi.masters());
  const reqs = useResource("asset-requisitions-list", () => assetsApi.listRequisitions());

  const handleSave = async (keepOpen: boolean) => {
    if (!form.requestedByName.trim() || !form.itemName.trim()) {
      toast.error("Requested By and Asset / Item Name are required.");
      return;
    }
    setSaving(true);
    try {
      await assetsApi.createRequisition({
        requestedByName: form.requestedByName,
        department: form.department,
        categoryId: form.categoryId,
        itemName: form.itemName,
        specification: form.specification,
        quantity: Number(form.quantity || 1),
        estimatedBudget: Number(form.estimatedBudget || 0),
        priority: form.priority,
        requiredDate: form.requiredDate,
        purpose: form.purpose,
      });
      toast.success("Asset requisition submitted!");
      setForm((f) => ({
        ...initialForm(),
        targetType: f.targetType,
        requestedByName: keepOpen ? f.requestedByName : "",
        department: keepOpen ? f.department : "",
      }));
      reqs.reload();
      if (!keepOpen) setCreateMode(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to submit requisition");
    } finally {
      setSaving(false);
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

  const columns: AssetTableColumn<AssetRequisitionDto>[] = [
    {
      key: "no",
      header: "Req No",
      render: (r) => (
        <span className="font-mono font-semibold text-blue-700 dark:text-blue-400 whitespace-nowrap">
          {r.requisitionNo}
        </span>
      ),
    },
    {
      key: "item",
      header: "Requested Asset / Item",
      render: (r) => (
        <div>
          <div className="font-semibold text-ink dark:text-slate-100">{r.itemName}</div>
          <div className="text-[11px] text-ink-muted dark:text-slate-400">
            {r.categoryName || "General"}
            {r.purpose ? ` · ${r.purpose}` : ""}
          </div>
        </div>
      ),
    },
    {
      key: "by",
      header: "Requested By / Dept",
      render: (r) => (
        <div>
          <div className="font-medium text-ink dark:text-slate-100">{r.requestedByName}</div>
          <div className="text-[11px] text-ink-muted">{r.department || "—"}</div>
        </div>
      ),
    },
    {
      key: "qty",
      header: "Req. Qty",
      align: "right",
      render: (r) => <span className="font-semibold tabular-nums">{r.quantity}</span>,
    },
    {
      key: "budget",
      header: "Est. Budget",
      align: "right",
      render: (r) => <span className="tabular-nums whitespace-nowrap">{fmtBdt(r.estimatedBudget)}</span>,
    },
    {
      key: "priority",
      header: "Priority",
      align: "center",
      render: (r) => <AssetStatusPill status={r.priority} />,
    },
    {
      key: "stock",
      header: "Stock Check",
      align: "center",
      render: (r) => (
        <span
          className={`inline-flex items-center px-2 py-0.5 rounded border text-[10px] font-semibold ${
            r.stockAvailable
              ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800"
              : "bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/50 dark:text-orange-300 dark:border-orange-800"
          }`}
        >
          {r.stockAvailable ? "IN STOCK" : "NEEDS PURCHASE"}
        </span>
      ),
    },
    {
      key: "status",
      header: "Status",
      align: "center",
      render: (r) => <AssetStatusPill status={r.status} />,
    },
    {
      key: "action",
      header: "Action",
      align: "center",
      render: (r) =>
        r.status === "PENDING" ? (
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => updateStatus(r.id, "APPROVED")}
              title="Approve"
              className="rounded bg-emerald-600 p-1 text-white hover:bg-emerald-700 transition"
            >
              <Check className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => updateStatus(r.id, "PROCUREMENT_REQUESTED")}
              title="Send to Procurement"
              className="rounded bg-blue-600 p-1 text-white hover:bg-blue-700 transition"
            >
              <ShoppingCart className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => updateStatus(r.id, "REJECTED")}
              title="Reject"
              className="rounded bg-rose-600 p-1 text-white hover:bg-rose-700 transition"
            >
              <XCircle className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <span className="text-[11px] text-ink-faint">{r.approvedBy || "Processed"}</span>
        ),
    },
  ];

  if (createMode) {
    return (
      <AssetPageShell>
        <AssetFormHeader
          title="Create Asset Requisition"
          onBack={() => setCreateMode(false)}
          onSave={() => handleSave(false)}
          onSaveAndNew={() => handleSave(true)}
          saving={saving}
        />

        <AssetSectionCard title="Basic Information">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-6 py-1 border-b border-line dark:border-slate-800 text-xs">
              {(["Employee", "Department", "Project"] as const).map((t) => (
                <label
                  key={t}
                  className="flex items-center gap-2 cursor-pointer font-medium text-ink dark:text-slate-200"
                >
                  <input
                    type="radio"
                    name="targetType"
                    checked={form.targetType === t}
                    onChange={() => setForm({ ...form, targetType: t })}
                    className="w-4 h-4 text-blue-600 focus:ring-blue-500 border-line-strong"
                  />
                  <span>{t}</span>
                </label>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
              <AssetField label={form.targetType === "Employee" ? "Employee / Requested By" : `${form.targetType} Lead`} required className="lg:col-span-2">
                <input
                  value={form.requestedByName}
                  onChange={(e) => setForm({ ...form, requestedByName: e.target.value })}
                  placeholder="Select / Enter Name"
                  className={assetInputCls}
                />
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
                <select
                  value={form.priority}
                  onChange={(e) => setForm({ ...form, priority: e.target.value })}
                  className={assetSelectCls}
                >
                  <option value="LOW">Low</option>
                  <option value="NORMAL">Normal</option>
                  <option value="HIGH">High</option>
                  <option value="URGENT">Urgent</option>
                </select>
              </AssetField>
              <AssetField label="Required Date">
                <input
                  type="date"
                  value={form.requiredDate}
                  onChange={(e) => setForm({ ...form, requiredDate: e.target.value })}
                  className={assetInputCls}
                />
              </AssetField>
              <AssetField label="Purpose / Remarks">
                <input
                  value={form.purpose}
                  onChange={(e) => setForm({ ...form, purpose: e.target.value })}
                  placeholder="Reason for request"
                  className={assetInputCls}
                />
              </AssetField>
            </div>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Requisition Items">
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
              <AssetField label="Asset Category">
                <select
                  value={form.categoryId}
                  onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
                  className={assetSelectCls}
                >
                  <option value="">Select Category</option>
                  {(masters.data?.categories ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </AssetField>
              <AssetField label="Asset / Item Name" required className="lg:col-span-2">
                <input
                  value={form.itemName}
                  onChange={(e) => setForm({ ...form, itemName: e.target.value })}
                  placeholder="e.g. Dell Latitude Core i7"
                  className={assetInputCls}
                />
              </AssetField>
              <AssetField label="Req. Qty" required>
                <input
                  type="number"
                  min="1"
                  value={form.quantity}
                  onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                  className={assetInputCls}
                />
              </AssetField>
              <AssetField label="Est. Budget (৳)">
                <input
                  type="number"
                  min="0"
                  value={form.estimatedBudget}
                  onChange={(e) => setForm({ ...form, estimatedBudget: e.target.value })}
                  placeholder="e.g. 95000"
                  className={assetInputCls}
                />
              </AssetField>
              <AssetField label="Specification">
                <input
                  value={form.specification}
                  onChange={(e) => setForm({ ...form, specification: e.target.value })}
                  placeholder="Model / Spec"
                  className={assetInputCls}
                />
              </AssetField>
            </div>

            <div className="pt-3 border-t border-line dark:border-slate-800">
              <AssetDataTable
                columns={columns}
                rows={list}
                loading={reqs.loading}
                emptyText="No asset requisitions submitted yet."
              />
            </div>
          </div>
        </AssetSectionCard>
      </AssetPageShell>
    );
  }

  return (
    <AssetPageShell>
      <AssetListHeader
        title="Asset Requisitions"
        subtitle="Employee & department asset requests with stock availability check and approval workflow"
        count={list.length}
        createLabel="Create Requisition"
        onCreate={() => setCreateMode(true)}
      />

      <AssetSectionCard title="Requisition Records" collapsible={false}>
        <AssetDataTable
          columns={columns}
          rows={list}
          loading={reqs.loading}
          emptyText="No asset requisitions submitted yet."
        />
      </AssetSectionCard>
    </AssetPageShell>
  );
}
