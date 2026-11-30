"use client";

import { useState } from "react";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetPaths } from "@/features/assets/paths";
import { assetsApi } from "@/features/assets/services/assets.api";
import { TRANSFER_TYPES, type AssetTransferDto } from "@/features/assets/types";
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
  assetId: "",
  transferType: "LOCATION_TO_LOCATION",
  toOfficeId: "",
  toLocationId: "",
  toEmployeeId: "",
  toEmployeeName: "",
  toDepartment: "",
  transferDate: new Date().toISOString().slice(0, 10),
  status: "IN_TRANSIT",
  reason: "",
});

export default function AssetTransfersPage() {
  const [createMode, setCreateMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(initialForm);

  const masters = useResource("asset-masters", () => assetsApi.masters());
  const assets = useResource("asset-transfer-assets", () => assetsApi.listAssets());
  const transfers = useResource("asset-transfers-list", () => assetsApi.listTransfers());

  const handleSave = async (keepOpen: boolean) => {
    if (!form.assetId) {
      toast.error("Select an asset to transfer.");
      return;
    }
    setSaving(true);
    try {
      const loc = (masters.data?.locations ?? []).find((l) => l.id === form.toLocationId);
      await assetsApi.createTransfer({
        ...form,
        toLocationName: loc?.name ?? null,
      });
      toast.success("Asset transfer created!");
      setForm(initialForm());
      transfers.reload();
      assets.reload();
      if (!keepOpen) setCreateMode(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Transfer failed");
    } finally {
      setSaving(false);
    }
  };

  const completeTransfer = async (id: string) => {
    try {
      await assetsApi.updateTransferStatus({ id, status: "COMPLETED" });
      toast.success("Transfer marked as Completed!");
      transfers.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to complete transfer");
    }
  };

  const list = transfers.data ?? [];

  const columns: AssetTableColumn<AssetTransferDto>[] = [
    {
      key: "no",
      header: "Transfer No",
      render: (t) => <span className="font-mono font-semibold text-ink dark:text-slate-100">{t.transferNo}</span>,
    },
    {
      key: "asset",
      header: "Asset",
      render: (t) => (
        <div>
          <Link
            href={assetPaths.assetDetail(t.assetId)}
            className="font-mono font-semibold text-blue-700 dark:text-blue-400 hover:underline"
          >
            {t.assetTag}
          </Link>
          <div className="text-[11px] text-ink-muted">{t.assetName}</div>
        </div>
      ),
    },
    {
      key: "type",
      header: "Transfer Type",
      render: (t) => <span className="whitespace-nowrap">{t.transferType.replace(/_/g, " ")}</span>,
    },
    {
      key: "from",
      header: "From",
      render: (t) => <span>{t.fromEmployeeName || t.fromLocationName || t.fromDepartment || "—"}</span>,
    },
    {
      key: "to",
      header: "To",
      render: (t) => (
        <span className="font-medium text-ink dark:text-slate-100">
          {t.toEmployeeName || t.toLocationName || t.toDepartment || "—"}
        </span>
      ),
    },
    {
      key: "date",
      header: "Transfer Date",
      render: (t) => <span className="whitespace-nowrap">{t.transferDate}</span>,
    },
    {
      key: "status",
      header: "Status",
      align: "center",
      render: (t) => <AssetStatusPill status={t.status} />,
    },
    {
      key: "action",
      header: "Action",
      align: "center",
      render: (t) =>
        t.status !== "COMPLETED" && t.status !== "REJECTED" ? (
          <button
            type="button"
            onClick={() => completeTransfer(t.id)}
            className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 transition"
          >
            <CheckCircle2 className="w-3 h-3" /> Receive
          </button>
        ) : (
          <span className="text-[11px] text-ink-faint">{t.receivedDate || "Done"}</span>
        ),
    },
  ];

  if (createMode) {
    return (
      <AssetPageShell>
        <AssetFormHeader
          title="Create Asset Transfer"
          onBack={() => setCreateMode(false)}
          onSave={() => handleSave(false)}
          onSaveAndNew={() => handleSave(true)}
          saving={saving}
        />

        <AssetSectionCard title="Basic Information">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <AssetField label="Asset" required className="lg:col-span-2">
              <select
                value={form.assetId}
                onChange={(e) => setForm({ ...form, assetId: e.target.value })}
                className={assetSelectCls}
              >
                <option value="">Select Asset</option>
                {(assets.data ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.assetTag} — {a.assetName}
                  </option>
                ))}
              </select>
            </AssetField>
            <AssetField label="Transfer Type" required>
              <select
                value={form.transferType}
                onChange={(e) => setForm({ ...form, transferType: e.target.value })}
                className={assetSelectCls}
              >
                {TRANSFER_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </AssetField>
            <AssetField label="Transfer Date" required>
              <input
                type="date"
                value={form.transferDate}
                onChange={(e) => setForm({ ...form, transferDate: e.target.value })}
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Destination Office">
              <select
                value={form.toOfficeId}
                onChange={(e) => setForm({ ...form, toOfficeId: e.target.value })}
                className={assetSelectCls}
              >
                <option value="">Same / Select Office</option>
                {(masters.data?.offices ?? []).map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </AssetField>
            <AssetField label="Destination Location">
              <select
                value={form.toLocationId}
                onChange={(e) => setForm({ ...form, toLocationId: e.target.value })}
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

            <AssetField label="Destination Custodian" className="lg:col-span-2">
              <select
                value={form.toEmployeeId}
                onChange={(e) => {
                  const emp = (masters.data?.employees ?? []).find((x) => x.id === e.target.value);
                  setForm({ ...form, toEmployeeId: e.target.value, toEmployeeName: emp?.name ?? "" });
                }}
                className={assetSelectCls}
              >
                <option value="">Optional — Select Employee</option>
                {(masters.data?.employees ?? []).map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.name}
                  </option>
                ))}
              </select>
            </AssetField>
            <AssetField label="Destination Department">
              <input
                value={form.toDepartment}
                onChange={(e) => setForm({ ...form, toDepartment: e.target.value })}
                placeholder="e.g. Logistics, Production"
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Reason / Remarks" className="lg:col-span-3">
              <input
                value={form.reason}
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
                placeholder="Transfer reason..."
                className={assetInputCls}
              />
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Transfer Records" collapsible={false}>
          <AssetDataTable
            columns={columns}
            rows={list}
            loading={transfers.loading}
            emptyText="No asset transfers recorded yet."
          />
        </AssetSectionCard>
      </AssetPageShell>
    );
  }

  return (
    <AssetPageShell>
      <AssetListHeader
        title="Asset Transfers"
        subtitle="Track inter-employee, department, branch, and location asset movements"
        count={list.length}
        createLabel="New Transfer"
        onCreate={() => setCreateMode(true)}
      />

      <AssetSectionCard title="Transfer Records" collapsible={false}>
        <AssetDataTable
          columns={columns}
          rows={list}
          loading={transfers.loading}
          emptyText="No asset transfers recorded yet."
        />
      </AssetSectionCard>
    </AssetPageShell>
  );
}
