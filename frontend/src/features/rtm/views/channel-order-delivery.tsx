"use client";

import { ChevronDown, ChevronUp, Download, Printer, SlidersHorizontal } from "lucide-react";
import { Fragment, useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SelectField, TextField } from "@/components/ui/form-field";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { Spinner } from "@/components/ui/spinner";
import { useResource } from "@/hooks/use-resource";
import { cn } from "@/lib/cn";
import { money, rtmApi, today, type TerritoryFilters } from "../services/rtm.api";
import { EMPTY_TERRITORY, TerritoryFields, nodeOf, useListExport, type TerritoryValue } from "../components/sales-filters";

/**
 * Channel Wise Order Vs Delivery Report (as on Managerium's RTM Sales Reports): National ›
 * Region › Territory › Base Point › Route › Market (all optional), Year / Month (fills
 * From – To), From – To. Per distributor (with its outlet channels under it): the period's
 * target, order and IMS with the percentages, then the To Date's order and IMS.
 */

interface Figures { order: number; ims: number; dayOrder: number; dayIms: number }
interface Row extends Figures {
  distributorId: string;
  code: string;
  name: string;
  target: number;
  orderPct: number | null;
  imsPct: number | null;
  channels: ({ channelId: string; channel: string } & Figures)[];
}
/** One Excel line: a distributor, or one of its channels. */
interface Line { distributor: string; channel: string; target: number | null; order: number; orderPct: number | null; ims: number; imsPct: number | null; dayOrder: number; dayIms: number }

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n: number) => String(n).padStart(2, "0");
const monthEnd = (y: number, m: number) => `${y}-${pad(m)}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const showPct = (v: number | null) => (v === null ? "—" : `${v.toFixed(2)}%`);
const pctOf = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : null);
const now = new Date();
const YEARS = Array.from({ length: 7 }, (_, i) => String(now.getFullYear() - 5 + i));

interface Draft { area: TerritoryValue; year: string; month: string; from: string; to: string }
type Query = { officeId: string; from: string; to: string; aboveId: string; basePointId: string; routeId: string; marketId: string };

const th = "border border-grid-head-line px-2.5 py-2 font-semibold whitespace-nowrap";
const td = "border border-grid-line px-2.5 py-2 text-right tabular-nums whitespace-nowrap";

export function ChannelOrderDeliveryReport({ officeId, reportType, territory, canExport }: {
  officeId: string;
  reportType: ReactNode;
  territory: { data?: TerritoryFilters; error?: Error; reload: () => void };
  canExport: boolean;
}) {
  const [draft, setDraft] = useState<Draft>(() => ({ area: EMPTY_TERRITORY, year: String(now.getFullYear()), month: String(now.getMonth() + 1), from: `${today().slice(0, 7)}-01`, to: today() }));
  const [applied, setApplied] = useState<Query | null>(null);
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState(true);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const setPeriod = (year: string, month: string) => {
    const y = Number(year);
    const m = Number(month);
    set({ year, month, ...(y && m ? { from: `${y}-${pad(m)}-01`, to: monthEnd(y, m) } : {}) });
  };

  const report = useResource(applied ? `rtm-channel-order-delivery-${JSON.stringify(applied)}` : null, () => rtmApi.get<Row[]>("sales-analytics/channel-order-delivery", applied!));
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

  const rows = report.data ?? [];
  const title = applied ? `Channel Wise Order Vs Delivery Report ${dmy(applied.from)} to ${dmy(applied.to)}` : "Channel Wise Order Vs Delivery Report";
  const lines: Line[] = rows.flatMap((r) => [
    { distributor: `${r.name} (${r.code})`, channel: "All channels", target: r.target, order: r.order, orderPct: r.orderPct, ims: r.ims, imsPct: r.imsPct, dayOrder: r.dayOrder, dayIms: r.dayIms },
    ...r.channels.map((c) => ({ distributor: `${r.name} (${r.code})`, channel: c.channel, target: null, order: c.order, orderPct: null, ims: c.ims, imsPct: null, dayOrder: c.dayOrder, dayIms: c.dayIms })),
  ]);
  const periodLabel = applied ? `${dmy(applied.from)} – ${dmy(applied.to)}` : "";
  const dayLabel = applied ? dmy(applied.to) : "";
  const excel = useListExport<Line>("sales-analytics", {
    title,
    headers: ["SL", "Distributor Name", "Channel", `Target Value (${periodLabel})`, `Order Value (${periodLabel})`, "%(Ord/Tgt)", `IMS Value (${periodLabel})`, "%(IMS/Tgt)", `Order Value (${dayLabel})`, `IMS Value (${dayLabel})`],
    row: (l, i) => [i + 1, l.distributor, l.channel, l.target, l.order, l.orderPct, l.ims, l.imsPct, l.dayOrder, l.dayIms],
  });

  const total = (k: "target" | keyof Figures) => rows.reduce((t, r) => t + r[k], 0);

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
              <Button loading={excel.exporting} disabled={!lines.length} onClick={() => excel.download(lines)} title={lines.length ? "Download as Excel" : "View a report first"}>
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
      ) : !rows.length ? (
        <EmptyState title="No Data Found">No distributor in this area.</EmptyState>
      ) : (
        <Card>
          <div className="flex flex-col gap-2 p-4">
            <h2 className="text-sm font-semibold text-ink">{title}</h2>
            <p className="text-xs text-ink-muted">
              Target: Distributor Wise value targets (Target Setup) of the months in the period. Order: retail orders; IMS: deliveries to outlets − returns. Channel: the outlet&apos;s Distribution Channel; targets are per distributor, so channel rows have none.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="bg-grid-head text-grid-head-ink">
                  <tr>
                    <th scope="col" rowSpan={2} className={cn(th, "w-10 text-right")}>
                      SL
                    </th>
                    <th scope="col" rowSpan={2} className={th}>
                      Distributor Name
                    </th>
                    <th scope="colgroup" colSpan={5} className={cn(th, "text-center")}>
                      As of From – To ({periodLabel})
                    </th>
                    <th scope="colgroup" colSpan={2} className={cn(th, "text-center")}>
                      As of To ({dayLabel})
                    </th>
                  </tr>
                  <tr>
                    {["Target Value", "Order Value (As Of)", "%(Ord/Tgt)", "IMS Value (As Of)", "%(IMS/Tgt)", "Order Value", "IMS Value"].map((h) => (
                      <th key={h} scope="col" className={cn(th, "text-right")}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="text-[13px]">
                  {rows.map((r, i) => (
                    <Fragment key={r.distributorId}>
                      <tr className="bg-surface hover:bg-grid-hover">
                        <td className={td}>{i + 1}</td>
                        <td className="border border-grid-line px-2.5 py-2">
                          <span className="font-medium text-ink">{r.name}</span> <span className="font-mono text-xs text-ink-muted">{r.code}</span>
                        </td>
                        <td className={cn(td, "font-medium text-ink")}>{money(r.target)}</td>
                        <td className={cn(td, "font-medium text-ink")}>{money(r.order)}</td>
                        <td className={td}>{showPct(r.orderPct)}</td>
                        <td className={cn(td, "font-medium text-ink")}>{money(r.ims)}</td>
                        <td className={cn(td, r.imsPct !== null && r.imsPct >= 100 && "text-success")}>{showPct(r.imsPct)}</td>
                        <td className={cn(td, "font-medium text-ink")}>{money(r.dayOrder)}</td>
                        <td className={cn(td, "font-medium text-ink")}>{money(r.dayIms)}</td>
                      </tr>
                      {r.channels.map((c) => (
                        <tr key={c.channelId} className="text-ink-muted hover:bg-grid-hover">
                          <td className="border border-grid-line" />
                          <td className="border border-grid-line py-1.5 pr-2.5 pl-6 text-xs">{c.channel}</td>
                          <td className={cn(td, "py-1.5")}>—</td>
                          <td className={cn(td, "py-1.5")}>{money(c.order)}</td>
                          <td className={cn(td, "py-1.5")}>—</td>
                          <td className={cn(td, "py-1.5")}>{money(c.ims)}</td>
                          <td className={cn(td, "py-1.5")}>—</td>
                          <td className={cn(td, "py-1.5")}>{money(c.dayOrder)}</td>
                          <td className={cn(td, "py-1.5")}>{money(c.dayIms)}</td>
                        </tr>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
                <tfoot className="bg-canvas font-bold text-ink">
                  <tr>
                    <td className="border border-grid-line px-2.5 py-1.5 text-right" colSpan={2}>
                      Total
                    </td>
                    <td className={cn(td, "py-1.5")}>{money(total("target"))}</td>
                    <td className={cn(td, "py-1.5")}>{money(total("order"))}</td>
                    <td className={cn(td, "py-1.5")}>{showPct(pctOf(total("order"), total("target")))}</td>
                    <td className={cn(td, "py-1.5")}>{money(total("ims"))}</td>
                    <td className={cn(td, "py-1.5")}>{showPct(pctOf(total("ims"), total("target")))}</td>
                    <td className={cn(td, "py-1.5")}>{money(total("dayOrder"))}</td>
                    <td className={cn(td, "py-1.5")}>{money(total("dayIms"))}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </Card>
      )}
    </>
  );
}
