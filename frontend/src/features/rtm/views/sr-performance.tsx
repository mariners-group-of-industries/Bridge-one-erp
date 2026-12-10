"use client";

import { ChevronDown, ChevronUp, Download, Printer, SlidersHorizontal } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { TextField } from "@/components/ui/form-field";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { Spinner } from "@/components/ui/spinner";
import { useResource } from "@/hooks/use-resource";
import { money, qty, rtmApi, today, type TerritoryFilters } from "../services/rtm.api";
import { EMPTY_TERRITORY, TerritoryFields, nodeOf, useListExport, type TerritoryValue } from "../components/sales-filters";

/**
 * SR Performance Daily Report (as on Managerium's RTM Sales Reports): National › Region ›
 * Territory › Base Point › Route › Market (all optional) and one Date. Then each sales force
 * member's day: route, check in / out, outlets visited and ordered from, strike rate, LPC,
 * order, delivery and collection.
 */

interface SrPerformanceRow {
  srId: string;
  enrollNo: string;
  name: string;
  designation: string | null;
  basePoint: string | null;
  route: string | null;
  dayType: string | null;
  checkIn: string | null;
  checkOut: string | null;
  totalOutlets: number | null;
  visited: number;
  productive: number;
  noOrder: number;
  strikeRate: number | null;
  lpc: number | null;
  orders: number;
  orderQty: number;
  orderValue: number;
  deliveryValue: number;
  collection: number;
}

const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const pct = (v: number | null) => (v === null ? "—" : `${v.toFixed(2)}%`);
const DAY_TYPE: Record<string, { label: string; variant: "success" | "warning" | "neutral" | "danger" }> = {
  WORKING: { label: "Working", variant: "success" },
  WEEKEND: { label: "Weekend", variant: "neutral" },
  HOLIDAY: { label: "Holiday", variant: "warning" },
  LEAVE: { label: "Leave", variant: "danger" },
};
type Query = { officeId: string; date: string; aboveId: string; basePointId: string; routeId: string; marketId: string };
type Sum = "totalOutlets" | "visited" | "productive" | "noOrder" | "orders" | "orderQty" | "orderValue" | "deliveryValue" | "collection";

export function SrPerformanceReport({ officeId, reportType, territory, canExport }: {
  officeId: string;
  reportType: ReactNode;
  territory: { data?: TerritoryFilters; error?: Error; reload: () => void };
  canExport: boolean;
}) {
  const [area, setArea] = useState<TerritoryValue>(EMPTY_TERRITORY);
  const [date, setDate] = useState(today());
  const [applied, setApplied] = useState<Query | null>(null);
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState(true);

  const report = useResource(applied ? `rtm-sr-performance-${JSON.stringify(applied)}` : null, () => rtmApi.get<SrPerformanceRow[]>("sales-analytics/sr-performance", applied!));
  const view = () => {
    const bad = !officeId ? "Select the office." : !date ? "Pick the date." : undefined;
    setError(bad);
    if (bad) return setOpen(true);
    const q: Query = { officeId, date, aboveId: area.aboveId ?? "", basePointId: area.basePointId, routeId: area.routeId, marketId: area.marketId };
    if (JSON.stringify(q) === JSON.stringify(applied)) report.reload();
    else setApplied(q);
  };

  const picked = nodeOf(area);
  const node = picked ? territory.data?.layers.flatMap((l) => l.nodes.map((n) => ({ ...n, layer: l.name }))).find((n) => n.id === picked) : undefined;
  const chips = [
    [node?.layer ?? "Area", node?.name],
    ["Date", date && dmy(date)],
  ].filter((c): c is [string, string] => !!c[1]);

  const rows = report.data ?? [];
  const title = applied ? `SR Performance Daily Report ${dmy(applied.date)}` : "SR Performance Daily Report";
  const excel = useListExport<SrPerformanceRow>("sales-analytics", {
    title,
    headers: ["SL", "Enroll No", "Sales Force", "Designation", "Base Point", "Route", "Day Type", "Check In", "Check Out", "Total Outlets", "Visited", "Productive", "No Order", "Strike Rate %", "LPC", "Orders", "Order Qty", "Order Value", "Delivery Value", "Collection"],
    row: (r, i) => [i + 1, r.enrollNo, r.name, r.designation, r.basePoint, r.route, r.dayType ? DAY_TYPE[r.dayType]?.label ?? r.dayType : null, r.checkIn, r.checkOut, r.totalOutlets, r.visited, r.productive, r.noOrder, r.strikeRate, r.lpc, r.orders, r.orderQty, r.orderValue, r.deliveryValue, r.collection],
  });

  const num = "text-right tabular-nums whitespace-nowrap";
  const count = (id: Sum, header: string): Column<SrPerformanceRow> => ({ id, header, cell: (r) => (r[id] === null ? "—" : Number(r[id]).toLocaleString()), sortValue: (r) => r[id] ?? -1, className: num });
  const columns: Column<SrPerformanceRow>[] = [
    { id: "sl", header: "SL", cell: (_r, i) => <span className="tabular-nums">{i + 1}</span>, className: "w-10 text-right" },
    { id: "enroll", header: "Enroll No", cell: (r) => <span className="font-mono text-xs">{r.enrollNo}</span>, sortValue: (r) => r.enrollNo },
    {
      id: "name",
      header: "Sales Force",
      cell: (r) => (
        <span className="flex flex-col">
          <span className="font-medium text-ink">{r.name}</span>
          {r.designation && <span className="text-xs text-ink-muted">{r.designation}</span>}
        </span>
      ),
      sortValue: (r) => r.name,
    },
    { id: "basePoint", header: "Base Point", cell: (r) => r.basePoint ?? "—", sortValue: (r) => r.basePoint ?? "" },
    { id: "route", header: "Route", cell: (r) => r.route ?? "—", sortValue: (r) => r.route ?? "" },
    {
      id: "dayType",
      header: "Day Type",
      cell: (r) => (r.dayType ? <Badge variant={DAY_TYPE[r.dayType]?.variant ?? "neutral"}>{DAY_TYPE[r.dayType]?.label ?? r.dayType}</Badge> : "—"),
      sortValue: (r) => r.dayType ?? "",
    },
    { id: "checkIn", header: "Check In", cell: (r) => r.checkIn ?? "—", sortValue: (r) => r.checkIn ?? "", className: "tabular-nums whitespace-nowrap" },
    { id: "checkOut", header: "Check Out", cell: (r) => r.checkOut ?? "—", sortValue: (r) => r.checkOut ?? "", className: "tabular-nums whitespace-nowrap" },
    count("totalOutlets", "Total Outlets"),
    count("visited", "Visited"),
    count("productive", "Productive"),
    count("noOrder", "No Order"),
    { id: "strikeRate", header: "Strike Rate", cell: (r) => pct(r.strikeRate), sortValue: (r) => r.strikeRate ?? -1, className: num },
    { id: "lpc", header: "LPC", cell: (r) => (r.lpc === null ? "—" : r.lpc.toFixed(2)), sortValue: (r) => r.lpc ?? -1, className: num },
    count("orders", "Orders"),
    { id: "orderQty", header: "Order Qty", cell: (r) => qty(r.orderQty), sortValue: (r) => r.orderQty, className: num },
    { id: "orderValue", header: "Order Value", cell: (r) => <span className="font-medium text-ink">{money(r.orderValue)}</span>, sortValue: (r) => r.orderValue, className: num },
    { id: "deliveryValue", header: "Delivery Value", cell: (r) => money(r.deliveryValue), sortValue: (r) => r.deliveryValue, className: num },
    { id: "collection", header: "Collection", cell: (r) => money(r.collection), sortValue: (r) => r.collection, className: num },
  ];
  const sum = (list: readonly SrPerformanceRow[], k: Sum) => list.reduce((t, r) => t + Number(r[k] ?? 0), 0);
  const footer = (list: readonly SrPerformanceRow[]) => {
    const visited = sum(list, "visited");
    const orders = sum(list, "orders");
    // Overall rates from the totals (not an average of the rows' rates).
    const lines = list.reduce((t, r) => t + (r.lpc ?? 0) * r.orders, 0);
    return {
      checkOut: <span className="block text-right font-semibold">Total</span>,
      totalOutlets: sum(list, "totalOutlets").toLocaleString(),
      visited: visited.toLocaleString(),
      productive: sum(list, "productive").toLocaleString(),
      noOrder: sum(list, "noOrder").toLocaleString(),
      strikeRate: pct(visited ? (sum(list, "productive") / visited) * 100 : null),
      lpc: orders ? (lines / orders).toFixed(2) : "—",
      orders: orders.toLocaleString(),
      orderQty: qty(sum(list, "orderQty")),
      orderValue: money(sum(list, "orderValue")),
      deliveryValue: money(sum(list, "deliveryValue")),
      collection: money(sum(list, "collection")),
    };
  };

  const field = "w-full";
  return (
    <>
      <Card>
        <div className="flex flex-col gap-3 p-4">
          {reportType}

          <div className="flex items-center gap-2 border-y border-line py-1.5">
            <SlidersHorizontal aria-hidden="true" className="size-3.5 shrink-0 text-ink-muted" />
            <span className="text-xs font-medium text-ink-muted">Filter By</span>
            <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
              {chips.map(([label, value]) => (
                <Badge key={label} variant="neutral">
                  {label}: {value}
                </Badge>
              ))}
            </div>
            <Button variant="ghost" size="icon" className="size-7 shrink-0" aria-expanded={open} aria-label={open ? "Hide filters" : "Show filters"} title={open ? "Hide filters" : "Show filters"} onClick={() => setOpen((o) => !o)}>
              {open ? <ChevronUp /> : <ChevronDown />}
            </Button>
          </div>

          {open && (
            <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6">
              {territory.data ? (
                <TerritoryFields withSr={false} selectClassName={field} value={area} onChange={setArea} territory={territory.data} />
              ) : (
                <p className="flex items-center gap-2 self-end pb-2 text-xs text-ink-muted">
                  {territory.error ? (
                    <>
                      Sales Setup did not load.
                      <Button variant="ghost" size="sm" onClick={territory.reload}>
                        Retry
                      </Button>
                    </>
                  ) : (
                    <>
                      <Spinner className="size-3.5" /> {officeId ? "Loading Sales Setup…" : "Loading offices…"}
                    </>
                  )}
                </p>
              )}
              <TextField label="Date" type="date" required className={field} value={date} error={error} onChange={(e) => setDate(e.target.value)} />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button variant="primary" loading={report.loading && !!applied} onClick={view}>
              View
            </Button>
            {canExport && (
              <Button loading={excel.exporting} disabled={!rows.length} onClick={() => excel.download(rows)} title={rows.length ? "Download as Excel" : "View a report first"}>
                {!excel.exporting && <Download />} Excel
              </Button>
            )}
            <Button disabled={!rows.length} onClick={() => window.print()} title="Print, or save as PDF from the print dialog">
              <Printer /> Print/PDF
            </Button>
          </div>
        </div>
      </Card>

      {!applied ? (
        <EmptyState title="Pick a date">Narrow it by area if you like, then View.</EmptyState>
      ) : report.error ? (
        <ErrorState message={report.error.message} onRetry={report.reload} />
      ) : !report.data ? (
        <LoadingState />
      ) : (
        <Card>
          <div className="flex flex-col gap-2 p-4">
            <h2 className="text-sm font-semibold text-ink">{title}</h2>
            <p className="text-xs text-ink-muted">
              Route and Day Type: SR Calendar Setup. Total Outlets: active outlets of that route. Visited: outlets with an order, a No Order or a visit; Productive: outlets ordered from; Strike Rate = Productive ÷ Visited; LPC = paid order lines ÷ orders.
            </p>
            <DataTable sheet rows={rows} columns={columns} getRowId={(r) => r.srId} getRowLabel={(r) => r.name} emptyState={<EmptyState title="No Data Found">No sales force in this area.</EmptyState>} footer={footer} />
          </div>
        </Card>
      )}
    </>
  );
}
