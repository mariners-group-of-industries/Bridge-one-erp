"use client";

import { ChevronDown, ChevronUp, Eye, MapPin, SlidersHorizontal } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Dialog } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { TextField } from "@/components/ui/form-field";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { useResource } from "@/hooks/use-resource";
import { money, qty, rtmApi, today, type TerritoryFilters } from "../services/rtm.api";
import { EMPTY_TERRITORY, OutletPicker, TerritoryFields, type TerritoryValue } from "../components/sales-filters";

/**
 * GEO Sales Report (as on Managerium's RTM Sales Reports): Base Point › Route › Market
 * (required), Outlet and Order Date, then the market's orders of that day in the order
 * they were taken, with the distance and time from the same sales force's previous order.
 */

interface GeoSalesRow {
  orderId: string;
  number: string;
  date: string;
  time: string;
  updatedAt: string;
  distanceKm: number | null;
  fromPrevMinutes: number | null;
  qty: number;
  amount: number;
  distributor: string;
  outletCode: string;
  outletName: string;
  salesForce: string | null;
  status: "PENDING" | "APPROVED" | "COMPLETED" | "REJECTED" | "CANCELLED";
  location: { latitude: number; longitude: number; source: "VISIT" | "OUTLET" } | null;
  lines: { itemCode: string; itemName: string; uom: string; qty: number; rate: number; amount: number; isFree: boolean }[];
}

const STATUS: Record<GeoSalesRow["status"], { label: string; variant: "neutral" | "warning" | "success" | "danger" | "primary" }> = {
  PENDING: { label: "Pending", variant: "warning" },
  APPROVED: { label: "Approved", variant: "primary" },
  COMPLETED: { label: "Delivered", variant: "success" },
  REJECTED: { label: "Rejected", variant: "danger" },
  CANCELLED: { label: "Cancelled", variant: "neutral" },
};

const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Dhaka" });
/** 75 → "1h 15m", 9 → "9m". */
const span = (min: number | null) => (min === null ? "—" : min >= 60 ? `${Math.floor(min / 60)}h ${min % 60}m` : `${min}m`);

interface Draft { area: TerritoryValue; outletId: string; date: string }
type Query = { basePointId: string; routeId: string; marketId: string; outletId: string; date: string; officeId: string };

interface OutletReportRow {
  outletId: string;
  outletCode: string;
  outletName: string;
  ownerName: string | null;
  phone: string | null;
  address: string | null;
  distributor: string;
  salesForce: string | null;
  visitedAt: string | null;
  status: "ORDERED" | "NO_ORDER" | "PENDING";
  orderNumber: string | null;
  qty: number;
  amount: number;
  noOrderReason: string | null;
}

const VISIT_STATUS: Record<OutletReportRow["status"], { label: string; variant: "success" | "danger" | "warning" }> = {
  ORDERED: { label: "Ordered", variant: "success" },
  NO_ORDER: { label: "No Order", variant: "danger" },
  PENDING: { label: "Pending", variant: "warning" },
};

export type MarketReportKind = "GEO_SALES" | "OUTLET_REPORT";

/**
 * The market reports of RTM Sales Reports: GEO Sales Report and Outlet Report share
 * the filters (Base Point*, Route*, Market*, Outlet, Order Date) and differ in the table.
 */
export function GeoSalesReport({ kind, officeId, reportType, territory }: {
  kind: MarketReportKind;
  officeId: string;
  /** The Report Type select, kept on top as on the other reports. */
  reportType: ReactNode;
  /** The office's Sales Setup tree, loaded once by the page. */
  territory: { data?: TerritoryFilters; error?: Error; reload: () => void };
}) {
  const [draft, setDraft] = useState<Draft>({ area: EMPTY_TERRITORY, outletId: "", date: today() });
  const [applied, setApplied] = useState<Query | null>(null);
  const [errors, setErrors] = useState<{ area?: string; date?: string }>({});
  const [open, setOpen] = useState(true);

  const office = officeId ? { officeId } : {};
  const { basePointId, routeId, marketId } = draft.area;
  const outlets = useResource(marketId ? `rtm-geo-sales-outlets-${officeId}-${marketId}` : null, () =>
    rtmApi.get<{ id: string; code: string; name: string; phone: string | null }[]>("sales-analytics/geo-sales/outlets", { ...office, basePointId, routeId, marketId }),
  );
  const path = kind === "GEO_SALES" ? "sales-analytics/geo-sales" : "sales-analytics/outlet-report";
  const report = useResource(applied ? `rtm-${path}-${JSON.stringify(applied)}` : null, () => rtmApi.get<unknown[]>(path, applied!));

  const view = () => {
    const next = {
      area: !basePointId ? "Select the base point." : !routeId ? "Select the route." : !marketId ? "Select the market." : undefined,
      date: draft.date ? undefined : "Pick the Order Date.",
    };
    setErrors(next);
    if (next.area || next.date) return setOpen(true);
    const q: Query = { officeId, basePointId, routeId, marketId, outletId: draft.outletId, date: draft.date };
    if (JSON.stringify(q) === JSON.stringify(applied)) report.reload();
    else setApplied(q);
  };

  const outlet = outlets.data?.find((o) => o.id === draft.outletId);
  const chips = [
    ["Outlet", outlet && `${outlet.name} (${outlet.code})`],
    ["Order Date", draft.date && dmy(draft.date)],
  ].filter((c): c is [string, string] => !!c[1]);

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
                <TerritoryFields required fromBasePoint withSr={false} selectClassName="w-full" value={draft.area} onChange={(area) => setDraft((d) => ({ ...d, area, outletId: area.marketId === d.area.marketId ? d.outletId : "" }))} territory={territory.data} />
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
                className="w-full"
                allLabel={marketId ? "All outlets" : "Pick the market first"}
                value={draft.outletId}
                onChange={(outletId) => setDraft((d) => ({ ...d, outletId }))}
                outlets={marketId ? outlets.data : []}
                loading={!!marketId && outlets.loading && !outlets.data}
              />
              <TextField label="Order Date" required type="date" className="w-full" value={draft.date} error={errors.date} onChange={(e) => setDraft((d) => ({ ...d, date: e.target.value }))} />
            </div>
          )}
          {errors.area && <p className="text-xs text-danger" role="alert">{errors.area}</p>}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button variant="primary" loading={report.loading && !!applied} onClick={view}>
              View
            </Button>
          </div>
        </div>
      </Card>

      {!applied ? (
        <EmptyState title="Pick a market">Choose the Base Point, Route, Market and Order Date, then View.</EmptyState>
      ) : report.error ? (
        <ErrorState message={report.error.message} onRetry={report.reload} />
      ) : !report.data ? (
        <LoadingState />
      ) : kind === "GEO_SALES" ? (
        <GeoSalesTable rows={report.data as GeoSalesRow[]} date={applied.date} />
      ) : (
        <OutletReportTable rows={report.data as OutletReportRow[]} date={applied.date} />
      )}
    </>
  );
}

function GeoSalesTable({ rows, date }: { rows: GeoSalesRow[]; date: string }) {
  const [shown, setShown] = useState<GeoSalesRow | null>(null);
  const columns: Column<GeoSalesRow>[] = [
    { id: "sl", header: "SL", cell: (_r, i) => <span className="tabular-nums">{i + 1}</span>, className: "w-10 text-right" },
    { id: "number", header: "Order No", cell: (r) => <span className="font-mono text-xs">{r.number}</span>, sortValue: (r) => r.number },
    { id: "date", header: "Date", cell: (r) => dmy(r.date), className: "whitespace-nowrap" },
    { id: "distance", header: "Distance (Km)", cell: (r) => (r.distanceKm === null ? "—" : r.distanceKm.toFixed(3)), sortValue: (r) => r.distanceKm ?? -1, className: "text-right tabular-nums" },
    { id: "update", header: "Update", cell: (r) => clock(r.updatedAt), sortValue: (r) => r.updatedAt, className: "whitespace-nowrap tabular-nums" },
    { id: "prev", header: "From Prev Time", cell: (r) => span(r.fromPrevMinutes), sortValue: (r) => r.fromPrevMinutes ?? -1, className: "text-right whitespace-nowrap tabular-nums" },
    { id: "time", header: "Time", cell: (r) => clock(r.time), sortValue: (r) => r.time, className: "whitespace-nowrap tabular-nums" },
    { id: "qty", header: "Qty", cell: (r) => qty(r.qty), sortValue: (r) => r.qty, className: "text-right tabular-nums" },
    { id: "amount", header: "Amount", cell: (r) => money(r.amount), sortValue: (r) => r.amount, className: "text-right tabular-nums whitespace-nowrap" },
    {
      id: "who",
      header: "Distributor / Outlet / Sales",
      cell: (r) => (
        <div className="flex min-w-48 flex-col text-xs leading-5">
          <span className="text-ink-muted">{r.distributor}</span>
          <span className="font-medium text-ink">
            {r.outletName} <span className="font-mono text-ink-muted">({r.outletCode})</span>
          </span>
          <span className="text-ink-muted">{r.salesForce ?? "—"}</span>
        </div>
      ),
      sortValue: (r) => r.outletName,
    },
    { id: "status", header: "Status", cell: (r) => <Badge variant={STATUS[r.status].variant}>{STATUS[r.status].label}</Badge>, sortValue: (r) => r.status },
    {
      id: "action",
      header: "Action",
      cell: (r) => (
        <Button variant="ghost" size="icon" className="size-8" aria-label={`View order ${r.number}`} title="View order" onClick={() => setShown(r)}>
          <Eye />
        </Button>
      ),
      className: "w-14 text-center",
    },
  ];
  const footer = (list: readonly GeoSalesRow[]) => ({
    time: <span className="block text-right font-semibold">Total</span>,
    qty: qty(list.reduce((t, r) => t + r.qty, 0)),
    amount: money(list.reduce((t, r) => t + r.amount, 0)),
    distance: list.reduce((t, r) => t + (r.distanceKm ?? 0), 0).toFixed(3),
  });
  return (
    <Card>
      <div className="flex flex-col gap-2 p-4">
        <h2 className="text-sm font-semibold text-ink">GEO Sales Report {dmy(date)}</h2>
        <p className="text-xs text-ink-muted">
          Distance and From Prev Time are measured from the same sales force&apos;s previous order that day. The place of an order is the sales force&apos;s GPS visit at the outlet; without one, the outlet&apos;s location from Outlet Setup.
        </p>
        <DataTable sheet rows={rows} columns={columns} getRowId={(r) => r.orderId} getRowLabel={(r) => r.number} emptyState={<EmptyState title="No Data Found">No orders in this market on that date.</EmptyState>} footer={footer} />
      </div>
      {shown && <OrderDialog row={shown} onClose={() => setShown(null)} />}
    </Card>
  );
}

function OutletReportTable({ rows, date }: { rows: OutletReportRow[]; date: string }) {
  const count = (s: OutletReportRow["status"]) => rows.filter((r) => r.status === s).length;
  const ordered = count("ORDERED");
  const visited = ordered + count("NO_ORDER");
  const stats: [string, string][] = [
    ["Outlets", String(rows.length)],
    ["Ordered", String(ordered)],
    ["No Order", String(count("NO_ORDER"))],
    ["Pending", String(count("PENDING"))],
    ["Strike Rate", visited ? `${((ordered / visited) * 100).toFixed(1)}%` : "—"],
  ];
  const columns: Column<OutletReportRow>[] = [
    { id: "sl", header: "SL", cell: (_r, i) => <span className="tabular-nums">{i + 1}</span>, className: "w-10 text-right" },
    { id: "code", header: "Outlet Code", cell: (r) => <span className="font-mono text-xs">{r.outletCode}</span>, sortValue: (r) => r.outletCode },
    { id: "name", header: "Outlet Name", cell: (r) => <span className="font-medium text-ink">{r.outletName}</span>, sortValue: (r) => r.outletName },
    { id: "owner", header: "Owner", cell: (r) => r.ownerName ?? "—", sortValue: (r) => r.ownerName ?? "" },
    { id: "phone", header: "Mobile", cell: (r) => r.phone ?? "—", className: "whitespace-nowrap tabular-nums" },
    { id: "address", header: "Address", cell: (r) => <span className="block max-w-56 truncate" title={r.address ?? undefined}>{r.address ?? "—"}</span> },
    { id: "distributor", header: "Distributor", cell: (r) => r.distributor, sortValue: (r) => r.distributor },
    { id: "sr", header: "Sales Force", cell: (r) => r.salesForce ?? "—", sortValue: (r) => r.salesForce ?? "" },
    { id: "visit", header: "Visit Time", cell: (r) => (r.visitedAt ? clock(r.visitedAt) : "—"), sortValue: (r) => r.visitedAt ?? "", className: "whitespace-nowrap tabular-nums" },
    { id: "status", header: "Status", cell: (r) => <Badge variant={VISIT_STATUS[r.status].variant}>{VISIT_STATUS[r.status].label}</Badge>, sortValue: (r) => r.status },
    { id: "order", header: "Order No", cell: (r) => (r.orderNumber ? <span className="font-mono text-xs">{r.orderNumber}</span> : "—"), sortValue: (r) => r.orderNumber ?? "" },
    { id: "qty", header: "Qty", cell: (r) => qty(r.qty), sortValue: (r) => r.qty, className: "text-right tabular-nums" },
    { id: "amount", header: "Amount", cell: (r) => money(r.amount), sortValue: (r) => r.amount, className: "text-right tabular-nums whitespace-nowrap" },
    { id: "reason", header: "No Order Reason", cell: (r) => r.noOrderReason ?? "—" },
  ];
  const footer = (list: readonly OutletReportRow[]) => ({
    order: <span className="block text-right font-semibold">Total</span>,
    qty: qty(list.reduce((t, r) => t + r.qty, 0)),
    amount: money(list.reduce((t, r) => t + r.amount, 0)),
  });
  return (
    <Card>
      <div className="flex flex-col gap-3 p-4">
        <h2 className="text-sm font-semibold text-ink">Outlet Report {dmy(date)}</h2>
        <dl className="flex flex-wrap gap-x-6 gap-y-1 text-xs">
          {stats.map(([label, value]) => (
            <div key={label} className="flex items-baseline gap-1.5">
              <dt className="text-ink-muted">{label}</dt>
              <dd className="font-semibold tabular-nums text-ink">{value}</dd>
            </div>
          ))}
        </dl>
        <DataTable sheet rows={rows} columns={columns} getRowId={(r) => r.outletId} getRowLabel={(r) => r.outletName} emptyState={<EmptyState title="No Data Found">No active outlets in this market.</EmptyState>} footer={footer} />
      </div>
    </Card>
  );
}

function OrderDialog({ row, onClose }: { row: GeoSalesRow; onClose: () => void }) {
  const at = row.location;
  return (
    <Dialog open size="xl" title={`Retail Order ${row.number}`} description={`${row.outletCode} · ${row.outletName}`} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <div className="flex flex-col gap-3 text-sm">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
          <dt className="text-ink-muted">Distributor</dt>
          <dd className="text-ink">{row.distributor}</dd>
          <dt className="text-ink-muted">Sales Force</dt>
          <dd className="text-ink">{row.salesForce ?? "—"}</dd>
          <dt className="text-ink-muted">Taken</dt>
          <dd className="text-ink">
            {dmy(row.date)} {clock(row.time)}
          </dd>
          <dt className="text-ink-muted">Location</dt>
          <dd className="text-ink">
            {at ? (
              <a className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline" href={`https://www.google.com/maps?q=${at.latitude},${at.longitude}`} target="_blank" rel="noreferrer">
                <MapPin className="size-3.5" aria-hidden="true" />
                {at.latitude.toFixed(5)}, {at.longitude.toFixed(5)}
                <span className="text-ink-muted">({at.source === "VISIT" ? "visit GPS" : "outlet"})</span>
              </a>
            ) : (
              "Not known"
            )}
          </dd>
        </dl>
        <div className="overflow-x-auto rounded-md border border-line">
          <table className="w-full text-xs">
            <thead className="bg-canvas text-ink-muted">
              <tr>
                <th className="px-2 py-1.5 text-left font-medium">Item</th>
                <th className="px-2 py-1.5 text-left font-medium">UoM</th>
                <th className="px-2 py-1.5 text-right font-medium">Qty</th>
                <th className="px-2 py-1.5 text-right font-medium">Rate</th>
                <th className="px-2 py-1.5 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody>
              {row.lines.map((l, i) => (
                <tr key={i} className="border-t border-line">
                  <td className="px-2 py-1.5">
                    <span className="font-mono text-ink-muted">{l.itemCode}</span> {l.itemName}
                    {l.isFree && (
                      <Badge variant="success" className="ml-1">
                        Free
                      </Badge>
                    )}
                  </td>
                  <td className="px-2 py-1.5">{l.uom}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{qty(l.qty)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{money(l.rate)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{money(l.amount)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-line font-semibold">
                <td className="px-2 py-1.5 text-right" colSpan={2}>
                  Total
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums">{qty(row.qty)}</td>
                <td />
                <td className="px-2 py-1.5 text-right tabular-nums">{money(row.amount)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </Dialog>
  );
}
