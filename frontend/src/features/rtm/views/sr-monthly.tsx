"use client";

import { ChevronDown, ChevronUp, Download, Printer, SlidersHorizontal } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { SelectField, TextField } from "@/components/ui/form-field";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { Spinner } from "@/components/ui/spinner";
import { useResource } from "@/hooks/use-resource";
import { money, qty, rtmApi, today, type TerritoryFilters } from "../services/rtm.api";
import { EMPTY_TERRITORY, TerritoryFields, nodeOf, useListExport, type TerritoryValue } from "../components/sales-filters";
import { monthLabel } from "./date-wise-sales";

/**
 * SR Performance Monthly Report (as on Managerium's RTM Sales Reports): National › Region ›
 * Territory › Base Point › Route › Market (all optional), Year / Month (fills From – To),
 * From – To. Then each sales force member's period: working and attended days, outlet
 * calls, strike rate, LPC, order, sales, returns, collection and target achievement.
 */

interface SrMonthlyRow {
  srId: string;
  enrollNo: string;
  name: string;
  designation: string | null;
  basePoint: string | null;
  workingDays: number;
  attendedDays: number;
  totalOutlets: number;
  outletsOrdered: number;
  visited: number;
  productive: number;
  noOrder: number;
  strikeRate: number | null;
  lpc: number | null;
  orders: number;
  orderQty: number;
  orderValue: number;
  deliveryValue: number;
  returns: number;
  netSales: number;
  collection: number;
  target: number;
  achievement: number | null;
}
interface Report { rows: SrMonthlyRow[]; months: string[] }

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n: number) => String(n).padStart(2, "0");
const monthEnd = (y: number, m: number) => `${y}-${pad(m)}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const pct = (v: number | null) => (v === null ? "—" : `${v.toFixed(2)}%`);
const now = new Date();
const YEARS = Array.from({ length: 7 }, (_, i) => String(now.getFullYear() - 5 + i));

interface Draft { area: TerritoryValue; year: string; month: string; from: string; to: string }
type Query = { officeId: string; from: string; to: string; aboveId: string; basePointId: string; routeId: string; marketId: string };
type CountKey = "workingDays" | "attendedDays" | "totalOutlets" | "outletsOrdered" | "visited" | "productive" | "noOrder" | "orders";
type MoneyKey = "orderValue" | "deliveryValue" | "returns" | "netSales" | "collection" | "target";

export function SrMonthlyReport({ officeId, reportType, territory, canExport }: {
  officeId: string;
  reportType: ReactNode;
  territory: { data?: TerritoryFilters; error?: Error; reload: () => void };
  canExport: boolean;
}) {
  const [draft, setDraft] = useState<Draft>(() => ({ area: EMPTY_TERRITORY, year: String(now.getFullYear()), month: String(now.getMonth() + 1), from: `${today().slice(0, 7)}-01`, to: monthEnd(now.getFullYear(), now.getMonth() + 1) }));
  const [applied, setApplied] = useState<Query | null>(null);
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState(true);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const setPeriod = (year: string, month: string) => {
    const y = Number(year);
    const m = Number(month);
    set({ year, month, ...(y && m ? { from: `${y}-${pad(m)}-01`, to: monthEnd(y, m) } : {}) });
  };

  const report = useResource(applied ? `rtm-sr-monthly-${JSON.stringify(applied)}` : null, () => rtmApi.get<Report>("sales-analytics/sr-monthly", applied!));
  const view = () => {
    const bad = !officeId ? "Select the office." : !draft.from || !draft.to ? "Pick the From and To Date." : draft.from > draft.to ? "To Date must be on or after From Date." : undefined;
    setError(bad);
    if (bad) return setOpen(true);
    const a = draft.area;
    const q: Query = { officeId, from: draft.from, to: draft.to, aboveId: a.aboveId ?? "", basePointId: a.basePointId, routeId: a.routeId, marketId: a.marketId };
    if (JSON.stringify(q) === JSON.stringify(applied)) report.reload();
    else setApplied(q);
  };

  const picked = nodeOf(draft.area);
  const node = picked ? territory.data?.layers.flatMap((l) => l.nodes.map((n) => ({ ...n, layer: l.name }))).find((n) => n.id === picked) : undefined;
  const chips = [
    [node?.layer ?? "Area", node?.name],
    ["Year", draft.year],
    ["Month", MONTHS[Number(draft.month) - 1]],
    ["From Date", draft.from && dmy(draft.from)],
    ["To Date", draft.to && dmy(draft.to)],
  ].filter((c): c is [string, string] => !!c[1]);

  const rows = report.data?.rows ?? [];
  const title = applied ? `SR Performance Monthly Report ${dmy(applied.from)} to ${dmy(applied.to)}` : "SR Performance Monthly Report";
  const excel = useListExport<SrMonthlyRow>("sales-analytics", {
    title,
    headers: ["SL", "Enroll No", "Sales Force", "Designation", "Base Point", "Working Days", "Attended Days", "Total Outlets", "Outlets Ordered", "Visited", "Productive", "No Order", "Strike Rate %", "LPC", "Orders", "Order Qty", "Order Value", "Delivery Value", "Returns", "Net Sales", "Collection", "Target", "Achievement %"],
    row: (r, i) => [i + 1, r.enrollNo, r.name, r.designation, r.basePoint, r.workingDays, r.attendedDays, r.totalOutlets, r.outletsOrdered, r.visited, r.productive, r.noOrder, r.strikeRate, r.lpc, r.orders, r.orderQty, r.orderValue, r.deliveryValue, r.returns, r.netSales, r.collection, r.target, r.achievement],
  });

  const num = "text-right tabular-nums whitespace-nowrap";
  const count = (id: CountKey, header: string): Column<SrMonthlyRow> => ({ id, header, cell: (r) => r[id].toLocaleString(), sortValue: (r) => r[id], className: num });
  const amount = (id: MoneyKey, header: string): Column<SrMonthlyRow> => ({ id, header, cell: (r) => money(r[id]), sortValue: (r) => r[id], className: num });
  const columns: Column<SrMonthlyRow>[] = [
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
    count("workingDays", "Working Days"),
    count("attendedDays", "Attended Days"),
    count("totalOutlets", "Total Outlets"),
    count("outletsOrdered", "Outlets Ordered"),
    count("visited", "Visited"),
    count("productive", "Productive"),
    count("noOrder", "No Order"),
    { id: "strikeRate", header: "Strike Rate", cell: (r) => pct(r.strikeRate), sortValue: (r) => r.strikeRate ?? -1, className: num },
    { id: "lpc", header: "LPC", cell: (r) => (r.lpc === null ? "—" : r.lpc.toFixed(2)), sortValue: (r) => r.lpc ?? -1, className: num },
    count("orders", "Orders"),
    { id: "orderQty", header: "Order Qty", cell: (r) => qty(r.orderQty), sortValue: (r) => r.orderQty, className: num },
    amount("orderValue", "Order Value"),
    amount("deliveryValue", "Delivery Value"),
    amount("returns", "Returns"),
    { id: "netSales", header: "Net Sales", cell: (r) => <span className="font-medium text-ink">{money(r.netSales)}</span>, sortValue: (r) => r.netSales, className: num },
    amount("collection", "Collection"),
    amount("target", "Target"),
    {
      id: "achievement",
      header: "Achievement %",
      cell: (r) => <span className={r.achievement !== null && r.achievement >= 100 ? "font-medium text-success" : undefined}>{pct(r.achievement)}</span>,
      sortValue: (r) => r.achievement ?? -1,
      className: num,
    },
  ];
  const sum = (list: readonly SrMonthlyRow[], k: CountKey | MoneyKey | "orderQty") => list.reduce((t, r) => t + r[k], 0);
  const footer = (list: readonly SrMonthlyRow[]) => {
    const visited = sum(list, "visited");
    const orders = sum(list, "orders");
    const target = sum(list, "target");
    // Overall rates from the totals (not an average of the rows' rates).
    const lines = list.reduce((t, r) => t + (r.lpc ?? 0) * r.orders, 0);
    return {
      basePoint: <span className="block text-right font-semibold">Total</span>,
      ...Object.fromEntries((["totalOutlets", "outletsOrdered", "visited", "productive", "noOrder", "orders"] as const).map((k) => [k, sum(list, k).toLocaleString()])),
      strikeRate: pct(visited ? (sum(list, "productive") / visited) * 100 : null),
      lpc: orders ? (lines / orders).toFixed(2) : "—",
      orderQty: qty(sum(list, "orderQty")),
      ...Object.fromEntries((["orderValue", "deliveryValue", "returns", "netSales", "collection", "target"] as const).map((k) => [k, money(sum(list, k))])),
      achievement: pct(target > 0 ? (sum(list, "netSales") / target) * 100 : null),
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
                <TerritoryFields withSr={false} selectClassName={field} value={draft.area} onChange={(area) => set({ area })} territory={territory.data} />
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
              <SelectField label="Year" className={field} value={draft.year} onChange={(e) => setPeriod(e.target.value, draft.month)} options={YEARS.map((y) => ({ value: y, label: y }))} />
              <SelectField label="Month" className={field} value={draft.month} onChange={(e) => setPeriod(draft.year, e.target.value)} options={MONTHS.map((m, i) => ({ value: String(i + 1), label: m }))} />
              <TextField label="From Date" type="date" required className={field} value={draft.from} max={draft.to || undefined} onChange={(e) => set({ from: e.target.value })} />
              <TextField label="To Date" type="date" required className={field} value={draft.to} min={draft.from || undefined} error={error} onChange={(e) => set({ to: e.target.value })} />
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
              Working Days: SR Calendar Setup, else RTM Calendar Setup. Attended Days: days with a check-in, an order or a No Order. Visited / Productive: outlet calls (one per outlet a day) / calls with an order. Net Sales = deliveries − returns. Target: Employee Wise value targets of{" "}
              {report.data.months.map(monthLabel).join(", ")}.
            </p>
            <DataTable sheet rows={rows} columns={columns} getRowId={(r) => r.srId} getRowLabel={(r) => r.name} emptyState={<EmptyState title="No Data Found">No sales force in this area.</EmptyState>} footer={footer} />
          </div>
        </Card>
      )}
    </>
  );
}
