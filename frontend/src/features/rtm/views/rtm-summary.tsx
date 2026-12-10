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
import { options } from "../components/kit";
import { EMPTY_TERRITORY, OutletPicker, TerritoryFields, nodeOf, useListExport, type TerritoryValue } from "../components/sales-filters";

/**
 * RTM Summary Report (as on Managerium's RTM Sales Reports): National › Region › Territory ›
 * Base Point › Route › Market, Item and Distributor (all optional), Year / Month (fills
 * From – To), From – To. Then the period's totals and, per distributor, outlets, orders,
 * deliveries, returns, net sales and collection.
 */

interface RtmSummaryRow {
  distributorId: string;
  code: string;
  name: string;
  customerGroup: string | null;
  outlets: number;
  orderedOutlets: number;
  orders: number;
  orderQty: number;
  orderValue: number;
  deliveries: number;
  deliveryQty: number;
  deliveryValue: number;
  returnQty: number;
  returnValue: number;
  netSales: number;
  collection: number;
}
interface Report { rows: RtmSummaryRow[]; withCollection: boolean }
interface ReportOptions {
  distributors: { id: string; code: string; name: string; customerGroupId: string | null }[];
  items: { id: string; code: string; name: string; uom: string }[];
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n: number) => String(n).padStart(2, "0");
const monthEnd = (y: number, m: number) => `${y}-${pad(m)}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const now = new Date();
const YEARS = Array.from({ length: 7 }, (_, i) => String(now.getFullYear() - 5 + i));

interface Draft { area: TerritoryValue; itemId: string; distributorId: string; year: string; month: string; from: string; to: string }
type Query = { officeId: string; from: string; to: string; itemId: string; distributorId: string; aboveId: string; basePointId: string; routeId: string; marketId: string };
type CountKey = "outlets" | "orderedOutlets" | "orders" | "deliveries";
type QtyKey = "orderQty" | "deliveryQty" | "returnQty";
type MoneyKey = "orderValue" | "deliveryValue" | "returnValue" | "netSales" | "collection";

export function RtmSummaryReport({ officeId, reportType, territory, canExport }: {
  officeId: string;
  reportType: ReactNode;
  territory: { data?: TerritoryFilters; error?: Error; reload: () => void };
  canExport: boolean;
}) {
  const [draft, setDraft] = useState<Draft>(() => ({ area: EMPTY_TERRITORY, itemId: "", distributorId: "", year: String(now.getFullYear()), month: String(now.getMonth() + 1), from: `${today().slice(0, 7)}-01`, to: today() }));
  const [applied, setApplied] = useState<Query | null>(null);
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState(true);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const setPeriod = (year: string, month: string) => {
    const y = Number(year);
    const m = Number(month);
    set({ year, month, ...(y && m ? { from: `${y}-${pad(m)}-01`, to: monthEnd(y, m) } : {}) });
  };

  const lists = useResource(officeId ? `rtm-sales-report-options-${officeId}` : null, () => rtmApi.get<ReportOptions>("sales-analytics/options", { officeId }));
  const report = useResource(applied ? `rtm-summary-${JSON.stringify(applied)}` : null, () => rtmApi.get<Report>("sales-analytics/summary", applied!));
  const view = () => {
    const bad = !officeId ? "Select the office." : !draft.from || !draft.to ? "Pick the From and To Date." : draft.from > draft.to ? "To Date must be on or after From Date." : undefined;
    setError(bad);
    if (bad) return setOpen(true);
    const a = draft.area;
    const q: Query = { officeId, from: draft.from, to: draft.to, itemId: draft.itemId, distributorId: draft.distributorId, aboveId: a.aboveId ?? "", basePointId: a.basePointId, routeId: a.routeId, marketId: a.marketId };
    if (JSON.stringify(q) === JSON.stringify(applied)) report.reload();
    else setApplied(q);
  };

  const picked = nodeOf(draft.area);
  const node = picked ? territory.data?.layers.flatMap((l) => l.nodes.map((n) => ({ ...n, layer: l.name }))).find((n) => n.id === picked) : undefined;
  const chips = [
    [node?.layer ?? "Area", node?.name],
    ["Item", lists.data?.items.find((i) => i.id === draft.itemId)?.name],
    ["Distributor", lists.data?.distributors.find((d) => d.id === draft.distributorId)?.name],
    ["Year", draft.year],
    ["Month", MONTHS[Number(draft.month) - 1]],
    ["From Date", draft.from && dmy(draft.from)],
    ["To Date", draft.to && dmy(draft.to)],
  ].filter((c): c is [string, string] => !!c[1]);

  const rows = report.data?.rows ?? [];
  const withCollection = report.data?.withCollection ?? true;
  const title = applied ? `RTM Summary Report ${dmy(applied.from)} to ${dmy(applied.to)}` : "RTM Summary Report";
  const excel = useListExport<RtmSummaryRow>("sales-analytics", {
    title,
    headers: ["SL", "Distributor Code", "Distributor", "Customer Group", "Outlets", "Ordered Outlets", "Orders", "Order Qty", "Order Value", "Deliveries", "Delivery Qty", "Delivery Value", "Return Qty", "Return Value", "Net Sales", ...(withCollection ? ["Collection"] : [])],
    row: (r, i) => [i + 1, r.code, r.name, r.customerGroup, r.outlets, r.orderedOutlets, r.orders, r.orderQty, r.orderValue, r.deliveries, r.deliveryQty, r.deliveryValue, r.returnQty, r.returnValue, r.netSales, ...(withCollection ? [r.collection] : [])],
  });

  const num = "text-right tabular-nums whitespace-nowrap";
  const count = (id: CountKey, header: string): Column<RtmSummaryRow> => ({ id, header, cell: (r) => r[id].toLocaleString(), sortValue: (r) => r[id], className: num });
  const quantity = (id: QtyKey, header: string): Column<RtmSummaryRow> => ({ id, header, cell: (r) => qty(r[id]), sortValue: (r) => r[id], className: num });
  const amount = (id: MoneyKey, header: string): Column<RtmSummaryRow> => ({ id, header, cell: (r) => money(r[id]), sortValue: (r) => r[id], className: num });
  const columns: Column<RtmSummaryRow>[] = [
    { id: "sl", header: "SL", cell: (_r, i) => <span className="tabular-nums">{i + 1}</span>, className: "w-10 text-right" },
    { id: "code", header: "Code", cell: (r) => <span className="font-mono text-xs">{r.code}</span>, sortValue: (r) => r.code },
    {
      id: "name",
      header: "Distributor",
      cell: (r) => (
        <span className="flex flex-col">
          <span className="font-medium text-ink">{r.name}</span>
          {r.customerGroup && <span className="text-xs text-ink-muted">{r.customerGroup}</span>}
        </span>
      ),
      sortValue: (r) => r.name,
    },
    count("outlets", "Outlets"),
    count("orderedOutlets", "Ordered Outlets"),
    count("orders", "Orders"),
    quantity("orderQty", "Order Qty"),
    amount("orderValue", "Order Value"),
    count("deliveries", "Deliveries"),
    quantity("deliveryQty", "Delivery Qty"),
    amount("deliveryValue", "Delivery Value"),
    quantity("returnQty", "Return Qty"),
    amount("returnValue", "Return Value"),
    { id: "netSales", header: "Net Sales", cell: (r) => <span className="font-medium text-ink">{money(r.netSales)}</span>, sortValue: (r) => r.netSales, className: num },
    ...(withCollection ? [amount("collection", "Collection")] : []),
  ];
  const sum = (list: readonly RtmSummaryRow[], k: CountKey | QtyKey | MoneyKey) => list.reduce((t, r) => t + r[k], 0);
  const footer = (list: readonly RtmSummaryRow[]) => ({
    name: <span className="block text-right font-semibold">Total</span>,
    ...Object.fromEntries((["outlets", "orderedOutlets", "orders", "deliveries"] as const).map((k) => [k, sum(list, k).toLocaleString()])),
    ...Object.fromEntries((["orderQty", "deliveryQty", "returnQty"] as const).map((k) => [k, qty(sum(list, k))])),
    ...Object.fromEntries((["orderValue", "deliveryValue", "returnValue", "netSales", "collection"] as const).map((k) => [k, money(sum(list, k))])),
  });
  const totals: [string, string][] = [
    ["Outlets", sum(rows, "outlets").toLocaleString()],
    ["Ordered Outlets", sum(rows, "orderedOutlets").toLocaleString()],
    ["Order Value", money(sum(rows, "orderValue"))],
    ["Delivery Value", money(sum(rows, "deliveryValue"))],
    ["Return Value", money(sum(rows, "returnValue"))],
    ["Net Sales", money(sum(rows, "netSales"))],
    ...(withCollection ? [["Collection", money(sum(rows, "collection"))] as [string, string]] : []),
  ];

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
              <OutletPicker
                label="Item"
                className={field}
                noun="item"
                minChars={2}
                allLabel="Select/Search Item (min 2 letters)"
                searchPlaceholder="Search item name or code…"
                value={draft.itemId}
                onChange={(itemId) => set({ itemId })}
                outlets={lists.data?.items}
                loading={lists.loading && !lists.data}
              />
              <SelectField
                label="Distributor"
                className={field}
                value={draft.distributorId}
                disabled={!lists.data}
                onChange={(e) => set({ distributorId: e.target.value })}
                options={options(lists.data?.distributors, (d) => `${d.name} (${d.code})`, (d) => d.id, "Select Distributor")}
              />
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
        <EmptyState title="Pick a period">Narrow it by area, item or distributor if you like, then View.</EmptyState>
      ) : report.error ? (
        <ErrorState message={report.error.message} onRetry={report.reload} />
      ) : !report.data ? (
        <LoadingState />
      ) : (
        <Card>
          <div className="flex flex-col gap-3 p-4">
            <h2 className="text-sm font-semibold text-ink">{title}</h2>
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
              {totals.map(([label, value]) => (
                <div key={label} className="rounded-md border border-line bg-canvas px-3 py-2">
                  <dt className="text-xs font-medium text-ink-muted">{label}</dt>
                  <dd className="text-sm font-semibold text-ink tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
            <p className="text-xs text-ink-muted">
              Values after discounts; quantities are paid quantities (free goods left out). Net Sales = Delivery − Return.
              {!withCollection && " Sales and returns of the picked item only; collection is not per item, so it is left out."}
            </p>
            <DataTable sheet rows={rows} columns={columns} getRowId={(r) => r.distributorId} getRowLabel={(r) => r.name} emptyState={<EmptyState title="No Data Found">Nothing matches these filters.</EmptyState>} footer={footer} />
          </div>
        </Card>
      )}
    </>
  );
}
