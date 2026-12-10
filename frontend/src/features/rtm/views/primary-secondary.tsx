"use client";

import { ChevronDown, ChevronUp, Download, Printer, SlidersHorizontal } from "lucide-react";
import { useState, type ReactNode } from "react";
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
 * Primary Vs Secondary Report (as on Managerium's RTM Sales Reports): National › Region ›
 * Territory › Base Point › Route › Market (all optional), Year / Month (fills From – To),
 * From – To. One row per distributor: PRIMARY (company → distributor, Sales module) and
 * SECONDARY (distributor → outlets, RTM) side by side under a two-row heading.
 */

interface Row {
  distributorId: string;
  code: string;
  name: string;
  liftingTarget: number;
  requisition: number;
  order: number;
  orderPct: number | null;
  delivery: number;
  deliveryPct: number | null;
  undelivered: number;
  deposit: number;
  depositPct: number | null;
  scope: number;
  asOfDue: number;
  lastMonthDue: number;
  liftingReturn: number;
  transfer: number;
  imsTarget: number;
  ims: number;
  imsPct: number | null;
  retailOrder: number;
  outletCollection: number;
  closingStock: number;
}
type Key = Exclude<keyof Row, "distributorId" | "code" | "name">;
/** A column: an amount (summed in the Total row) or a percentage of two amounts. */
type Col = { id: Key; header: string; kind: "money" } | { id: Key; header: string; kind: "pct"; of: [Key, Key] };

const money_ = (id: Key, header: string): Col => ({ id, header, kind: "money" });
const pct_ = (id: Key, part: Key, whole: Key): Col => ({ id, header: "(%)", kind: "pct", of: [part, whole] });
const PRIMARY: Col[] = [
  money_("liftingTarget", "Lifting Target"),
  money_("requisition", "Requisition Value"),
  money_("order", "Order"),
  pct_("orderPct", "order", "requisition"),
  money_("delivery", "Delivery"),
  pct_("deliveryPct", "delivery", "order"),
  money_("undelivered", "UnDelivered Value"),
  money_("deposit", "Deposite"),
  pct_("depositPct", "deposit", "delivery"),
  money_("scope", "Scope Of Requisition"),
  money_("asOfDue", "As of Due"),
  money_("lastMonthDue", "Last Month Due"),
  money_("liftingReturn", "Lifting Return Amount"),
  money_("transfer", "Transfer Amount"),
];
const SECONDARY: Col[] = [
  money_("imsTarget", "Ims Target"),
  money_("ims", "IMS"),
  pct_("imsPct", "ims", "imsTarget"),
  money_("retailOrder", "Retail Order Value"),
  money_("outletCollection", "Outlet Collection"),
  money_("closingStock", "Closing Stock Value"),
];
const ALL = [...PRIMARY, ...SECONDARY];

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n: number) => String(n).padStart(2, "0");
const monthEnd = (y: number, m: number) => `${y}-${pad(m)}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const showPct = (v: number | null) => (v === null ? "—" : `${v.toFixed(2)}%`);
const now = new Date();
const YEARS = Array.from({ length: 7 }, (_, i) => String(now.getFullYear() - 5 + i));

interface Draft { area: TerritoryValue; year: string; month: string; from: string; to: string }
type Query = { officeId: string; from: string; to: string; aboveId: string; basePointId: string; routeId: string; marketId: string };

const th = "border border-grid-head-line px-2.5 py-2 font-semibold whitespace-nowrap";
const td = "border border-grid-line px-2.5 py-2 text-right tabular-nums whitespace-nowrap";

export function PrimarySecondaryReport({ officeId, reportType, territory, canExport }: {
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

  const report = useResource(applied ? `rtm-primary-secondary-${JSON.stringify(applied)}` : null, () => rtmApi.get<Row[]>("sales-analytics/primary-secondary", applied!));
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
  const title = applied ? `Primary Vs Secondary Report ${dmy(applied.from)} to ${dmy(applied.to)}` : "Primary Vs Secondary Report";
  const excel = useListExport<Row>("sales-analytics", {
    title,
    headers: ["SL", "Distributor Code", "Distributor Name", ...PRIMARY.map((c) => `Primary: ${c.header}`), ...SECONDARY.map((c) => `Secondary: ${c.header}`)],
    row: (r, i) => [i + 1, r.code, r.name, ...ALL.map((c) => r[c.id])],
  });

  const total = (id: Key) => rows.reduce((t, r) => t + Number(r[id] ?? 0), 0);
  const cell = (c: Col, v: number | null) => (c.kind === "pct" ? showPct(v) : money(v ?? 0));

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
      ) : !rows.length ? (
        <EmptyState title="No Data Found">No distributor in this area.</EmptyState>
      ) : (
        <Card>
          <div className="flex flex-col gap-2 p-4">
            <h2 className="text-sm font-semibold text-ink">{title}</h2>
            <p className="text-xs text-ink-muted">
              Primary: Sales Orders (Requisition = sent for approval or beyond, Order = approved), Sales Deliveries, Collections (Deposite) and Returns; As of Due on To Date, Last Month Due the day before From Date; Scope = Credit Limit − As of Due;
              Transfer = stock transfers in − out at TP. Lifting Target: not set up yet. Secondary: Ims Target = Distributor Wise value targets; IMS = deliveries − returns to outlets; Closing Stock at TP on To Date.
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
                    <th scope="colgroup" colSpan={PRIMARY.length} className={cn(th, "text-center")}>
                      Primary
                    </th>
                    <th scope="colgroup" colSpan={SECONDARY.length} className={cn(th, "text-center")}>
                      Secondary
                    </th>
                  </tr>
                  <tr>
                    {ALL.map((c) => (
                      <th key={c.id} scope="col" className={cn(th, "text-right")}>
                        {c.header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="text-[13px]">
                  {rows.map((r, i) => (
                    <tr key={r.distributorId} className="hover:bg-grid-hover">
                      <td className={td}>{i + 1}</td>
                      <td className="border border-grid-line px-2.5 py-2">
                        <span className="flex flex-col">
                          <span className="font-medium text-ink">{r.name}</span>
                          <span className="font-mono text-xs text-ink-muted">{r.code}</span>
                        </span>
                      </td>
                      {ALL.map((c) => (
                        <td key={c.id} className={cn(td, "text-ink", c.id === "asOfDue" && r.asOfDue > 0 && "text-danger")}>
                          {cell(c, r[c.id])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-canvas font-bold text-ink">
                  <tr>
                    <td className="border border-grid-line px-2.5 py-1.5 text-right" colSpan={2}>
                      Total
                    </td>
                    {ALL.map((c) => (
                      <td key={c.id} className={cn(td, "py-1.5")}>
                        {/* Percentages of the totals, not a sum of percentages. */}
                        {c.kind === "pct" ? showPct(total(c.of[1]) > 0 ? (total(c.of[0]) / total(c.of[1])) * 100 : null) : money(total(c.id))}
                      </td>
                    ))}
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
