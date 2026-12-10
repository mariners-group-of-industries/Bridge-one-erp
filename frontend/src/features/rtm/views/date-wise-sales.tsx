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
import { money, rtmApi, today, type TerritoryFilters } from "../services/rtm.api";
import { EMPTY_TERRITORY, TerritoryFields, nodeOf, useListExport, type TerritoryValue } from "../components/sales-filters";

/**
 * Date Wise Sales Report (as on Managerium's RTM Sales Reports): National › Region ›
 * Territory › Base Point › Route › Market (all optional), Year / Month (fills From – To),
 * From – To. Then one row per day (orders, sales, returns, net, collection, running net)
 * and the summary: Total Target Value, MTD, TWD, DWD, Achievement % and RADT.
 */

interface DateWiseRow {
  date: string;
  isOffDay: boolean;
  orders: number;
  orderValue: number;
  deliveries: number;
  sales: number;
  returns: number;
  net: number;
  collection: number;
  cumulative: number;
}
interface Summary { target: number; mtd: number; twd: number; dwd: number; achievement: number | null; radt: number; months: string[]; routes: number }
interface Report { rows: DateWiseRow[]; summary: Summary }

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad = (n: number) => String(n).padStart(2, "0");
const monthEnd = (y: number, m: number) => `${y}-${pad(m)}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const weekday = (d: string) => WEEKDAYS[new Date(`${d}T00:00:00Z`).getUTCDay()];
export const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const now = new Date();
const YEARS = Array.from({ length: 7 }, (_, i) => String(now.getFullYear() - 5 + i));

interface Draft { area: TerritoryValue; year: string; month: string; from: string; to: string }
type Query = { officeId: string; from: string; to: string; aboveId: string; basePointId: string; routeId: string; marketId: string };

const EMPTY_SUMMARY: Summary = { target: 0, mtd: 0, twd: 0, dwd: 0, achievement: null, radt: 0, months: [], routes: 0 };

export function DateWiseSalesReport({ officeId, reportType, territory, canExport }: {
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

  const report = useResource(applied ? `rtm-date-wise-sales-${JSON.stringify(applied)}` : null, () => rtmApi.get<Report>("sales-analytics/date-wise", applied!));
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
  const summary = report.data?.summary ?? EMPTY_SUMMARY;
  const title = applied ? `Date Wise Sales Report ${dmy(applied.from)} to ${dmy(applied.to)}` : "Date Wise Sales Report";
  const excel = useListExport<DateWiseRow>("sales-analytics", {
    title,
    headers: ["SL", "Date", "Day", "Orders", "Order Value", "Deliveries", "Sales", "Returns", "Net Sales", "Collection", "Cumulative Net Sales"],
    row: (r, i) => [i + 1, dmy(r.date), r.isOffDay ? `${weekday(r.date)} (Off Day)` : weekday(r.date), r.orders, r.orderValue, r.deliveries, r.sales, r.returns, r.net, r.collection, r.cumulative],
  });

  const num = "text-right tabular-nums whitespace-nowrap";
  const columns: Column<DateWiseRow>[] = [
    { id: "sl", header: "SL", cell: (_r, i) => <span className="tabular-nums">{i + 1}</span>, className: "w-10 text-right" },
    { id: "date", header: "Date", cell: (r) => <span className="font-medium text-ink">{dmy(r.date)}</span>, sortValue: (r) => r.date, className: "whitespace-nowrap tabular-nums" },
    {
      id: "day",
      header: "Day",
      cell: (r) => (
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          {weekday(r.date)}
          {r.isOffDay && <Badge variant="warning">Off Day</Badge>}
        </span>
      ),
    },
    { id: "orders", header: "Orders", cell: (r) => r.orders.toLocaleString(), sortValue: (r) => r.orders, className: num },
    { id: "orderValue", header: "Order Value", cell: (r) => money(r.orderValue), sortValue: (r) => r.orderValue, className: num },
    { id: "deliveries", header: "Deliveries", cell: (r) => r.deliveries.toLocaleString(), sortValue: (r) => r.deliveries, className: num },
    { id: "sales", header: "Sales", cell: (r) => money(r.sales), sortValue: (r) => r.sales, className: num },
    { id: "returns", header: "Returns", cell: (r) => money(r.returns), sortValue: (r) => r.returns, className: num },
    { id: "net", header: "Net Sales", cell: (r) => <span className="font-medium text-ink">{money(r.net)}</span>, sortValue: (r) => r.net, className: num },
    { id: "collection", header: "Collection", cell: (r) => money(r.collection), sortValue: (r) => r.collection, className: num },
    { id: "cumulative", header: "Cumulative Net Sales", cell: (r) => money(r.cumulative), sortValue: (r) => r.cumulative, className: num },
  ];
  const sum = (list: readonly DateWiseRow[], k: "orders" | "orderValue" | "deliveries" | "sales" | "returns" | "net" | "collection") => list.reduce((t, r) => t + r[k], 0);
  const footer = (list: readonly DateWiseRow[]) => ({
    day: <span className="block text-right font-semibold">Total</span>,
    orders: sum(list, "orders").toLocaleString(),
    orderValue: money(sum(list, "orderValue")),
    deliveries: sum(list, "deliveries").toLocaleString(),
    sales: money(sum(list, "sales")),
    returns: money(sum(list, "returns")),
    net: money(sum(list, "net")),
    collection: money(sum(list, "collection")),
  });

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
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
          <Card>
            <div className="flex min-w-0 flex-col gap-2 p-4">
              <h2 className="text-sm font-semibold text-ink">{title}</h2>
              <DataTable sheet rows={rows} columns={columns} getRowId={(r) => r.date} getRowLabel={(r) => dmy(r.date)} emptyState={<EmptyState title="No Data Found">Nothing in this period.</EmptyState>} footer={footer} />
            </div>
          </Card>
          <SummaryPanel summary={summary} targetHint={summary.months.length ? `Route Wise targets of ${summary.months.map(monthLabel).join(", ")} (${summary.routes} route${summary.routes === 1 ? "" : "s"})` : undefined} />
        </div>
      )}
    </>
  );
}

export function SummaryPanel({ summary: s, targetHint }: { summary: Pick<Summary, "target" | "mtd" | "twd" | "dwd" | "achievement" | "radt">; targetHint?: string }) {
  const items: [string, string, string?][] = [
    ["Total Target Value", money(s.target), targetHint],
    ["MTD (Monthly Total)", money(s.mtd), "Net sales: deliveries − returns"],
    ["TWD (Total Working Day)", String(s.twd), "Days of the period that are not Off Days in Calendar Setup"],
    ["DWD (Done Working Day)", String(s.dwd), "Working days up to today"],
    ["Achievement (%)", s.achievement === null ? "—" : `${s.achievement.toFixed(2)}%`, s.achievement === null ? "No target set" : undefined],
    ["RADT (Required Avg Daily Target)", money(s.radt), "Target still to reach ÷ working days left"],
  ];
  return (
    <Card>
      <div className="flex flex-col p-4">
        <h2 className="pb-2 text-sm font-semibold text-ink">Target Summary</h2>
        <dl className="flex flex-col divide-y divide-line">
          {items.map(([label, value, hint]) => (
            <div key={label} className="flex items-baseline justify-between gap-3 py-2" title={hint}>
              <dt className="text-xs font-medium text-ink-muted">{label}</dt>
              <dd className={`text-sm font-semibold tabular-nums ${label.startsWith("Achievement") && s.achievement !== null ? (s.achievement >= 100 ? "text-success" : "text-ink") : "text-ink"}`}>{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Card>
  );
}
