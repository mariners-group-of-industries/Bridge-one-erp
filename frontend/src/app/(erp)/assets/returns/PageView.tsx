"use client";

import { useState } from "react";
import Link from "next/link";
import { RotateCcw } from "lucide-react";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetPaths } from "@/features/assets/paths";
import { assetsApi } from "@/features/assets/services/assets.api";
import { PHYSICAL_CONDITIONS, type AssetAssignmentDto } from "@/features/assets/types";
import {
  AssetDataTable,
  AssetField,
  AssetFormHeader,
  AssetListHeader,
  AssetPageShell,
  AssetSectionCard,
  AssetStatusPill,
  assetInputCls,
  assetReadonlyCls,
  assetSelectCls,
  type AssetTableColumn,
} from "@/features/assets/components/AssetErpUi";

export default function AssetReturnsPage() {
  const [returning, setReturning] = useState<AssetAssignmentDto | null>(null);
  const [saving, setSaving] = useState(false);
  const [returnDate, setReturnDate] = useState(new Date().toISOString().slice(0, 10));
  const [returnCondition, setReturnCondition] = useState("GOOD");
  const [damageNotes, setDamageNotes] = useState("");

  const active = useResource("asset-assignments-active", () => assetsApi.listAssignments("ACTIVE"));
  const returned = useResource("asset-assignments-returned", () => assetsApi.listAssignments("RETURNED"));

  const handleSaveReturn = async () => {
    if (!returning) return;
    setSaving(true);
    try {
      await assetsApi.returnAsset({
        assignmentId: returning.id,
        returnedDate: returnDate,
        returnCondition,
        damageNotes,
      });
      toast.success(`Asset ${returning.assetTag} returned & marked Available!`);
      setReturning(null);
      setDamageNotes("");
      active.reload();
      returned.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Return failed");
    } finally {
      setSaving(false);
    }
  };

  const activeRows = active.data ?? [];
  const returnedRows = returned.data ?? [];

  const activeColumns: AssetTableColumn<AssetAssignmentDto>[] = [
    {
      key: "asset",
      header: "Asset",
      render: (a) => (
        <div>
          <Link
            href={assetPaths.assetDetail(a.assetId)}
            className="font-mono font-semibold text-blue-700 dark:text-blue-400 hover:underline"
          >
            {a.assetTag}
          </Link>
          <div className="text-[11px] text-ink-muted">{a.assetName}</div>
        </div>
      ),
    },
    {
      key: "custodian",
      header: "Custodian",
      render: (a) => <span className="font-semibold text-ink dark:text-slate-100">{a.employeeName}</span>,
    },
    {
      key: "dept",
      header: "Department",
      render: (a) => <span>{a.department || "—"}</span>,
    },
    {
      key: "assignedDate",
      header: "Assigned Date",
      render: (a) => <span className="whitespace-nowrap">{a.assignedDate}</span>,
    },
    {
      key: "expected",
      header: "Expected Return",
      render: (a) => <span className="whitespace-nowrap">{a.expectedReturnDate || "—"}</span>,
    },
    {
      key: "action",
      header: "Action",
      align: "center",
      render: (a) => (
        <button
          type="button"
          onClick={() => setReturning(a)}
          className="inline-flex items-center gap-1 rounded bg-[#2563eb] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-700 transition"
        >
          <RotateCcw className="w-3 h-3" /> Process Return
        </button>
      ),
    },
  ];

  const historyColumns: AssetTableColumn<AssetAssignmentDto>[] = [
    {
      key: "asset",
      header: "Asset",
      render: (a) => (
        <span className="font-mono font-semibold text-ink dark:text-slate-100">
          {a.assetTag} · {a.assetName}
        </span>
      ),
    },
    {
      key: "by",
      header: "Returned By",
      render: (a) => <span>{a.employeeName}</span>,
    },
    {
      key: "date",
      header: "Return Date",
      render: (a) => <span className="whitespace-nowrap">{a.returnedDate || "—"}</span>,
    },
    {
      key: "condition",
      header: "Return Condition",
      align: "center",
      render: (a) => <AssetStatusPill status={a.returnCondition} />,
    },
    {
      key: "officer",
      header: "Receiving Officer",
      render: (a) => <span>{a.receivingOfficer || "—"}</span>,
    },
    {
      key: "notes",
      header: "Inspection Notes",
      render: (a) => <span className="text-ink-muted">{a.damageNotes || "No damage reported"}</span>,
    },
  ];

  if (returning) {
    return (
      <AssetPageShell>
        <AssetFormHeader
          title="Process Asset Return"
          badge={returning.assetTag}
          onBack={() => setReturning(null)}
          onSave={handleSaveReturn}
          saving={saving}
          saveLabel="Confirm Return"
        />

        <AssetSectionCard title="Return Inspection Details">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <AssetField label="Asset" className="lg:col-span-2">
              <input
                readOnly
                value={`${returning.assetTag} — ${returning.assetName}`}
                className={assetReadonlyCls}
              />
            </AssetField>
            <AssetField label="Custodian">
              <input readOnly value={returning.employeeName} className={assetReadonlyCls} />
            </AssetField>
            <AssetField label="Return Date" required>
              <input
                type="date"
                value={returnDate}
                onChange={(e) => setReturnDate(e.target.value)}
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Return Condition" required>
              <select
                value={returnCondition}
                onChange={(e) => setReturnCondition(e.target.value)}
                className={assetSelectCls}
              >
                {PHYSICAL_CONDITIONS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </AssetField>
            <AssetField label="Inspection / Damage Notes">
              <input
                value={damageNotes}
                onChange={(e) => setDamageNotes(e.target.value)}
                placeholder="Accessories checked, remarks..."
                className={assetInputCls}
              />
            </AssetField>
          </div>
        </AssetSectionCard>

        <AssetSectionCard title="Return History" collapsible={false}>
          <AssetDataTable
            columns={historyColumns}
            rows={returnedRows}
            loading={returned.loading}
            emptyText="No return records yet."
          />
        </AssetSectionCard>
      </AssetPageShell>
    );
  }

  return (
    <AssetPageShell>
      <AssetListHeader
        title="Asset Returns & Clearance"
        subtitle="Process employee asset check-ins, condition inspection, and exit clearance"
        count={activeRows.length}
      />

      <AssetSectionCard title={`Currently Allocated Assets (${activeRows.length})`}>
        <AssetDataTable
          columns={activeColumns}
          rows={activeRows}
          loading={active.loading}
          emptyText="No active allocations pending return."
        />
      </AssetSectionCard>

      <AssetSectionCard title={`Return History (${returnedRows.length})`}>
        <AssetDataTable
          columns={historyColumns}
          rows={returnedRows}
          loading={returned.loading}
          emptyText="No return records yet."
        />
      </AssetSectionCard>
    </AssetPageShell>
  );
}
