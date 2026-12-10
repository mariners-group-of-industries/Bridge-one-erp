"use client";

import { ChevronDown, ChevronUp, Download, Eye, SlidersHorizontal } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Dialog } from "@/components/ui/dialog";
import { SelectField, TextField } from "@/components/ui/form-field";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { Spinner } from "@/components/ui/spinner";
import { useResource } from "@/hooks/use-resource";
import { money, qty, rtmApi, today, type TerritoryFilters } from "../services/rtm.api";
import { EMPTY_TERRITORY, OutletPicker, TerritoryFields, nodeOf, useListExport, type TerritoryValue } from "../components/sales-filters";

/**
 * Delivery Report (as on Managerium's RTM Sales Reports): National › Region › Territory ›
 * Base Point › Route › Market and Sales Force (all optional), Year / Month (fills From –
 * To), From – To, then each order of the period with ordered and delivered qty / value.
 */

interface DeliveryReportRow {
  orderId: string;
  enrollNo: string | null;
  salesForce: string | null;
  orderNo: string;
  date: string;
  outletCode: string;
  retailerName: string;
  retailContact: string | null;
  distributor: string;
  status: string;
  orderQty: number;
  orderValue: number;
  deliveryQty: number;
  deliveryValue: number;
  deliveries: { number: string; date: string; total: number }[];
  lines: { itemCode: string; itemName: string; uom: string; qty: number; deliveredQty: number; rate: number; amount: number; isFree: boolean }[];
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n: number) => String(n).padStart(2, "0");
const monthEnd = (y: number, m: number) => `${y}-${pad(m)}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const now = new Date();
const YEARS = Array.from({ length: 7 }, (_, i) => String(now.getFullYear() - 5 + i));

interface Draft { area: TerritoryValue; year: string; month: string; from: string; to: string }
type Query = { officeId: string; from: string; to: string; aboveId: string; basePointId: string; routeId: string; marketId: string; srId: string };

export function DeliveryReport({ officeId, reportType, territory, canExport }: {
  officeId: string;
  reportType: ReactNode;
  territory: { data?: TerritoryFilters; error?: Error; reload: () => void };
  canExport: boolean;
}) {
  const [draft, setDraft] = useState<Draft>(() => ({ area: EMPTY_TERRITORY, year: String(now.getFullYear()), month: String(now.getMonth() + 1), from: `${today().slice(0, 7)}-01`, to: today() }));
  const [applied, setApplied] = useState<Query | null>(null);
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState(true);
  const [shown, setShown] = useState<DeliveryReportRow | null>(null);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const setPeriod = (year: string, month: string) => {
    const y = Number(year);
    const m = Number(month);
    set({ year, month, ...(y && m ? { from: `${y}-${pad(m)}-01`, to: monthEnd(y, m) } : {}) });
  };

  const report = useResource(applied ? `rtm-delivery-report-${JSON.stringify(applied)}` : null, () => rtmApi.get<DeliveryReportRow[]>("sales-analytics/delivery-report", applied!));
  const view = () => {
    const bad = !draft.from || !draft.to ? "Pick the From and To Date." : draft.from > draft.to ? "To Date must be on or after From Date." : undefined;
    setError(bad);
    if (bad) return setOpen(true);
    const a = draft.area;
    const q: Query = { officeId, from: draft.from, to: draft.to, aboveId: a.aboveId ?? "", basePointId: a.basePointId, routeId: a.routeId, marketId: a.marketId, srId: a.srId };
    if (JSON.stringify(q) === JSON.stringify(applied)) report.reload();
    else setApplied(q);
  };

  // Sales force placed on or under the picked area (all of them when nothing is picked).
  const picked = nodeOf(draft.area);
  const salesForce = (territory.data?.salesForce ?? []).filter((s) => !picked || s.nodeIds.includes(picked));
  const node = picked ? territory.data?.layers.flatMap((l) => l.nodes.map((n) => ({ ...n, layer: l.name }))).find((n) => n.id === picked) : undefined;
  const sr = territory.data?.salesForce.find((s) => s.id === draft.area.srId);
  const chips = [
    [node?.layer ?? "Area", node?.name],
    ["Sales Force", sr && `${sr.name} (${sr.code})`],
    ["Year", draft.year],
    ["Month", MONTHS[Number(draft.month) - 1]],
    ["From Date", draft.from && dmy(draft.from)],
    ["To Date", draft.to && dmy(draft.to)],
  ].filter((c): c is [string, string] => !!c[1]);

  const rows = report.data ?? [];
  const title = applied ? `Delivery Report ${dmy(applied.from)} to ${dmy(applied.to)}` : "Delivery Report";
  const excel = useListExport<DeliveryReportRow>("sales-analytics", {
    title,
    headers: ["SL", "Enroll No", "Sales Force", "Order No", "Date", "Outlet Code", "Retailer Name", "Retail Contact", "Distributor", "Order Qty", "Order Value", "Delivery Qty", "Delivery Value"],
    row: (r, i) => [i + 1, r.enrollNo, r.salesForce, r.orderNo, r.date, r.outletCode, r.retailerName, r.retailContact, r.distributor, r.orderQty, r.orderValue, r.deliveryQty, r.deliveryValue],
  });

  const num = "text-right tabular-nums whitespace-nowrap";
  const columns: Column<DeliveryReportRow>[] = [
    { id: "sl", header: "SL", cell: (_r, i) => <span className="tabular-nums">{i + 1}</span>, className: "w-10 text-right" },
    { id: "enroll", header: "Enroll No", cell: (r) => <span className="tabular-nums" title={r.salesForce ?? undefined}>{r.enrollNo ?? "—"}</span>, sortValue: (r) => r.enrollNo ?? "" },
    { id: "order", header: "Order No", cell: (r) => <span className="font-mono text-xs whitespace-nowrap">{r.orderNo}</span>, sortValue: (r) => r.orderNo },
    { id: "date", header: "Date", cell: (r) => r.date, sortValue: (r) => r.date, className: "whitespace-nowrap tabular-nums" },
    { id: "retailer", header: "Retailer Name", cell: (r) => <span className="font-medium text-ink">{r.retailerName}</span>, sortValue: (r) => r.retailerName },
    { id: "contact", header: "Retail Contact", cell: (r) => r.retailContact ?? "—", sortValue: (r) => r.retailContact ?? "", className: "tabular-nums whitespace-nowrap" },
    { id: "orderQty", header: "Order Qty", cell: (r) => qty(r.orderQty), sortValue: (r) => r.orderQty, className: num },
    { id: "orderValue", header: "Order Value", cell: (r) => money(r.orderValue), sortValue: (r) => r.orderValue, className: num },
    { id: "deliveryQty", header: "Delivery Qty", cell: (r) => qty(r.deliveryQty), sortValue: (r) => r.deliveryQty, className: num },
    { id: "deliveryValue", header: "Delivery Value", cell: (r) => money(r.deliveryValue), sortValue: (r) => r.deliveryValue, className: num },
    {
      id: "action",
      header: "Action",
      cell: (r) => (
        <Button variant="ghost" size="icon" className="size-8" aria-label={`View order ${r.orderNo}`} title="View order" onClick={() => setShown(r)}>
          <Eye />
        </Button>
      ),
      className: "w-14 text-center",
    },
  ];
  const sum = (list: readonly DeliveryReportRow[], k: "orderQty" | "orderValue" | "deliveryQty" | "deliveryValue") => list.reduce((t, r) => t + r[k], 0);
  const footer = (list: readonly DeliveryReportRow[]) => ({
    contact: <span className="block text-right font-semibold">Total</span>,
    orderQty: qty(sum(list, "orderQty")),
    orderValue: money(sum(list, "orderValue")),
    deliveryQty: qty(sum(list, "deliveryQty")),
    deliveryValue: money(sum(list, "deliveryValue")),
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
                <TerritoryFields withSr={false} selectClassName={field} value={draft.area} onChange={(area) => set({ area: { ...area, srId: !nodeOf(area) || territory.data?.salesForce.some((s) => s.id === area.srId && s.nodeIds.includes(nodeOf(area))) ? area.srId : "" } })} territory={territory.data} />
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
                label="Sales Force"
                className={field}
                noun="employee"
                allLabel="Select/Search Employee"
                searchPlaceholder="Search name or enroll no…"
                value={draft.area.srId}
                onChange={(srId) => set({ area: { ...draft.area, srId } })}
                outlets={salesForce}
                loading={!territory.data}
              />
              <SelectField label="Year" className={field} value={draft.year} onChange={(e) => setPeriod(e.target.value, draft.month)} options={YEARS.map((y) => ({ value: y, label: y }))} />
              <SelectField label="Month" className={field} value={draft.month} onChange={(e) => setPeriod(draft.year, e.target.value)} options={MONTHS.map((m, i) => ({ value: String(i + 1), label: m }))} />
              <TextField label="From Date" type="date" className={field} value={draft.from} max={draft.to || undefined} onChange={(e) => set({ from: e.target.value })} />
              <TextField label="To Date" type="date" className={field} value={draft.to} min={draft.from || undefined} error={error} onChange={(e) => set({ to: e.target.value })} />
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
          </div>
        </div>
      </Card>

      {!applied ? (
        <EmptyState title="Pick a period">Narrow it by area or sales force if you like, then View.</EmptyState>
      ) : report.error ? (
        <ErrorState message={report.error.message} onRetry={report.reload} />
      ) : !report.data ? (
        <LoadingState />
      ) : (
        <Card>
          <div className="flex flex-col gap-2 p-4">
            <h2 className="text-sm font-semibold text-ink">{title}</h2>
            <DataTable sheet rows={rows} columns={columns} getRowId={(r) => r.orderId} getRowLabel={(r) => r.orderNo} emptyState={<EmptyState title="No Data Found">No orders in this period.</EmptyState>} footer={footer} />
          </div>
        </Card>
      )}

      {shown && <OrderDialog row={shown} onClose={() => setShown(null)} />}
    </>
  );
}

function OrderDialog({ row, onClose }: { row: DeliveryReportRow; onClose: () => void }) {
  return (
    <Dialog open size="xl" title={`Retail Order ${row.orderNo}`} description={`${row.outletCode} · ${row.retailerName}`} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <div className="flex flex-col gap-3 text-sm">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
          <dt className="text-ink-muted">Order Date</dt>
          <dd className="text-ink">{dmy(row.date)}</dd>
          <dt className="text-ink-muted">Sales Force</dt>
          <dd className="text-ink">{row.salesForce ? `${row.salesForce} (${row.enrollNo})` : "—"}</dd>
          <dt className="text-ink-muted">Distributor</dt>
          <dd className="text-ink">{row.distributor}</dd>
          <dt className="text-ink-muted">Deliveries</dt>
          <dd className="text-ink">{row.deliveries.length ? row.deliveries.map((d) => `${d.number} (${dmy(d.date)})`).join(", ") : "Not delivered yet"}</dd>
          <dt className="text-ink-muted">Delivery Value</dt>
          <dd className="tabular-nums text-ink">{money(row.deliveryValue)}</dd>
        </dl>
        <div className="overflow-x-auto rounded-md border border-line">
          <table className="w-full text-xs">
            <thead className="bg-canvas text-ink-muted">
              <tr>
                <th className="px-2 py-1.5 text-left font-medium">Item</th>
                <th className="px-2 py-1.5 text-left font-medium">UoM</th>
                <th className="px-2 py-1.5 text-right font-medium">Order Qty</th>
                <th className="px-2 py-1.5 text-right font-medium">Delivered Qty</th>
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
                  <td className="px-2 py-1.5 text-right tabular-nums">{qty(l.deliveredQty)}</td>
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
                <td className="px-2 py-1.5 text-right tabular-nums">{qty(row.orderQty)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{qty(row.deliveryQty)}</td>
                <td />
                <td className="px-2 py-1.5 text-right tabular-nums">{money(row.orderValue)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </Dialog>
  );
}
