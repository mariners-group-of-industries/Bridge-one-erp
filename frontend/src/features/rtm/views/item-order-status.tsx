"use client";

import { useState, type ReactNode } from "react";
import { DataTable, type Column } from "@/components/ui/data-table";
import { SelectField, TextField } from "@/components/ui/form-field";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { useResource } from "@/hooks/use-resource";
import { money, qty, rtmApi, today } from "../services/rtm.api";
import { EMPTY_TERRITORY, useListExport, type TerritoryValue } from "../components/sales-filters";
import { AreaFields, MONTHS, ReportFilters, THIS_MONTH, THIS_YEAR, YEARS, areaChip, dmy, monthEnd, monthStart, type TerritoryState } from "../components/report-shell";

/**
 * Item Wise Order Status Report (as on Managerium's RTM Sales Reports): Year / Month (fills
 * From – To), From – To and National › … › Market. Per item, the period's retail order
 * quantity by status, delivered and undelivered.
 */

interface Row { itemId: string; itemCode: string; itemName: string; uom: string; orders: number; orderQty: number; pending: number; approved: number; completed: number; rejected: number; cancelled: number; delivered: number; undelivered: number; orderValue: number }
interface Draft { area: TerritoryValue; year: string; month: string; from: string; to: string }
type Query = { officeId: string; from: string; to: string; aboveId: string; basePointId: string; routeId: string; marketId: string };
type QtyKey = "orderQty" | "pending" | "approved" | "completed" | "rejected" | "cancelled" | "delivered" | "undelivered";

const num = "text-right tabular-nums whitespace-nowrap";
const QTY: [QtyKey, string][] = [
  ["orderQty", "Order Qty"],
  ["pending", "Pending"],
  ["approved", "Approved"],
  ["completed", "Completed"],
  ["rejected", "Rejected"],
  ["cancelled", "Cancelled"],
  ["delivered", "Delivered Qty"],
  ["undelivered", "Undelivered Qty"],
];

export function ItemOrderStatusReport({ officeId, reportType, territory, canExport }: { officeId: string; reportType: ReactNode; territory: TerritoryState; canExport: boolean }) {
  const [draft, setDraft] = useState<Draft>(() => ({ area: EMPTY_TERRITORY, year: THIS_YEAR, month: THIS_MONTH, from: `${today().slice(0, 7)}-01`, to: today() }));
  const [applied, setApplied] = useState<Query | null>(null);
  const [error, setError] = useState<string>();
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const setPeriod = (year: string, month: string) => set({ year, month, from: monthStart(Number(year), Number(month)), to: monthEnd(Number(year), Number(month)) });

  const report = useResource(applied ? `rtm-item-order-status-${JSON.stringify(applied)}` : null, () => rtmApi.get<Row[]>("sales-analytics/item-order-status", applied!));
  const view = () => {
    const bad = !officeId ? "Select the office." : !draft.from || !draft.to ? "Pick the From and To Date." : draft.from > draft.to ? "To Date must be on or after From Date." : undefined;
    setError(bad);
    if (bad) return;
    const a = draft.area;
    const q: Query = { officeId, from: draft.from, to: draft.to, aboveId: a.aboveId ?? "", basePointId: a.basePointId, routeId: a.routeId, marketId: a.marketId };
    if (JSON.stringify(q) === JSON.stringify(applied)) report.reload();
    else setApplied(q);
  };

  const rows = report.data ?? [];
  const title = applied ? `Item Wise Order Status Report ${dmy(applied.from)} to ${dmy(applied.to)}` : "Item Wise Order Status Report";
  const columns: Column<Row>[] = [
    { id: "sl", header: "SL", cell: (_r, i) => <span className="tabular-nums">{i + 1}</span>, className: "w-10 text-right" },
    { id: "itemCode", header: "Item Code", cell: (r) => <span className="font-mono text-xs">{r.itemCode}</span>, sortValue: (r) => r.itemCode },
    { id: "itemName", header: "Item Name", cell: (r) => <span className="font-medium text-ink">{r.itemName}</span>, sortValue: (r) => r.itemName },
    { id: "uom", header: "UoM", cell: (r) => r.uom },
    { id: "orders", header: "Orders", cell: (r) => r.orders.toLocaleString("en-IN"), sortValue: (r) => r.orders, className: num },
    ...QTY.map(([id, header]): Column<Row> => ({
      id,
      header,
      cell: (r) => <span className={id === "undelivered" && r[id] > 0 ? "text-warning" : undefined}>{qty(r[id])}</span>,
      sortValue: (r) => r[id],
      className: num,
    })),
    { id: "orderValue", header: "Order Value", cell: (r) => <span className="font-medium text-ink">{money(r.orderValue)}</span>, sortValue: (r) => r.orderValue, className: num },
  ];
  // Quantities of different items do not add up; only the value is totalled.
  const footer = (list: readonly Row[]) => ({ undelivered: <span className="block text-right font-semibold">Total</span>, orderValue: money(list.reduce((t, r) => t + r.orderValue, 0)) });
  const excel = useListExport<Row>("sales-analytics", {
    title,
    headers: ["SL", "Item Code", "Item Name", "UoM", "Orders", ...QTY.map(([, h]) => h), "Order Value"],
    row: (r, i) => [i + 1, r.itemCode, r.itemName, r.uom, r.orders, ...QTY.map(([k]) => r[k]), r.orderValue],
  });

  return (
    <>
      <ReportFilters
        reportType={reportType}
        chips={[["Year", draft.year], ["Month", MONTHS[Number(draft.month) - 1]], ["From Date", draft.from && dmy(draft.from)], ["To Date", draft.to && dmy(draft.to)], areaChip(territory, draft.area)]}
        onView={view}
        viewing={report.loading && !!applied}
        excel={canExport ? { exporting: excel.exporting, disabled: !rows.length, onClick: () => excel.download(rows) } : undefined}
        printable={!!rows.length}
      >
        <SelectField label="Year" className="w-full" value={draft.year} onChange={(e) => setPeriod(e.target.value, draft.month)} options={YEARS.map((y) => ({ value: y, label: y }))} />
        <SelectField label="Month" className="w-full" value={draft.month} onChange={(e) => setPeriod(draft.year, e.target.value)} options={MONTHS.map((m, i) => ({ value: String(i + 1), label: m }))} />
        <TextField label="From Date" type="date" required className="w-full" value={draft.from} max={draft.to || undefined} onChange={(e) => set({ from: e.target.value })} />
        <TextField label="To Date" type="date" required className="w-full" value={draft.to} min={draft.from || undefined} error={error} onChange={(e) => set({ to: e.target.value })} />
        <AreaFields territory={territory} officeId={officeId} value={draft.area} onChange={(area) => set({ area })} />
      </ReportFilters>

      {!applied ? (
        <EmptyState title="Pick a period">Narrow it by area if you like, then View.</EmptyState>
      ) : report.error ? (
        <ErrorState message={report.error.message} onRetry={report.reload} />
      ) : !report.data ? (
        <LoadingState />
      ) : (
        <Card>
          <div className="flex flex-col gap-2 p-4">
            <h2 className="text-sm font-semibold text-ink">{title}</h2>
            <p className="text-xs text-ink-muted">
              Paid quantity on the period&apos;s retail orders by order status (free goods left out). Undelivered = Pending + Approved + Completed less delivered. Order Value leaves out Rejected and Cancelled orders.
            </p>
            <DataTable sheet rows={rows} columns={columns} getRowId={(r) => r.itemId} getRowLabel={(r) => r.itemName} emptyState={<EmptyState title="No Data Found">No retail order in this period.</EmptyState>} footer={footer} />
          </div>
        </Card>
      )}
    </>
  );
}
