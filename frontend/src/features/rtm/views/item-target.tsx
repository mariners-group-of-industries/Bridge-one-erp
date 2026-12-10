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
import { SummaryPanel, monthLabel } from "./date-wise-sales";

/**
 * Item Wise Target & Achievement Report (as on Managerium's RTM Sales Reports): National ›
 * Region › Territory › Base Point › Route › Market (all optional), Target Basis, Year /
 * Month (fills From – To), From – To. Then per item the Quantity target (Target Setup)
 * against the quantity sold, with the value summary on the right.
 */

interface ItemTargetRow {
  itemId: string;
  itemCode: string;
  itemName: string;
  uom: string;
  tpRate: number;
  targetQty: number;
  targetValue: number;
  achievedQty: number;
  achievedValue: number;
  percent: number | null;
  deviationQty: number;
}
interface Summary { target: number; mtd: number; twd: number; dwd: number; achievement: number | null; radt: number; months: string[]; assignees: number; basis: Basis }
interface Report { rows: ItemTargetRow[]; summary: Summary }
type Basis = "EMPLOYEE" | "DISTRIBUTOR";

const BASES: { value: Basis; label: string }[] = [
  { value: "EMPLOYEE", label: "Employee Wise" },
  { value: "DISTRIBUTOR", label: "Distributor Wise" },
];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n: number) => String(n).padStart(2, "0");
const monthEnd = (y: number, m: number) => `${y}-${pad(m)}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const pct = (v: number | null) => (v === null ? "—" : `${v.toFixed(2)}%`);
const now = new Date();
const YEARS = Array.from({ length: 7 }, (_, i) => String(now.getFullYear() - 5 + i));

interface Draft { area: TerritoryValue; basis: Basis; year: string; month: string; from: string; to: string }
type Query = { officeId: string; basis: Basis; from: string; to: string; aboveId: string; basePointId: string; routeId: string; marketId: string };

export function ItemTargetReport({ officeId, reportType, territory, canExport }: {
  officeId: string;
  reportType: ReactNode;
  territory: { data?: TerritoryFilters; error?: Error; reload: () => void };
  canExport: boolean;
}) {
  const [draft, setDraft] = useState<Draft>(() => ({ area: EMPTY_TERRITORY, basis: "EMPLOYEE", year: String(now.getFullYear()), month: String(now.getMonth() + 1), from: `${today().slice(0, 7)}-01`, to: monthEnd(now.getFullYear(), now.getMonth() + 1) }));
  const [applied, setApplied] = useState<Query | null>(null);
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState(true);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const setPeriod = (year: string, month: string) => {
    const y = Number(year);
    const m = Number(month);
    set({ year, month, ...(y && m ? { from: `${y}-${pad(m)}-01`, to: monthEnd(y, m) } : {}) });
  };

  const report = useResource(applied ? `rtm-item-target-${JSON.stringify(applied)}` : null, () => rtmApi.get<Report>("sales-analytics/item-target", applied!));
  const view = () => {
    const bad = !officeId ? "Select the office." : !draft.from || !draft.to ? "Pick the From and To Date." : draft.from > draft.to ? "To Date must be on or after From Date." : undefined;
    setError(bad);
    if (bad) return setOpen(true);
    const a = draft.area;
    const q: Query = { officeId, basis: draft.basis, from: draft.from, to: draft.to, aboveId: a.aboveId ?? "", basePointId: a.basePointId, routeId: a.routeId, marketId: a.marketId };
    if (JSON.stringify(q) === JSON.stringify(applied)) report.reload();
    else setApplied(q);
  };

  const picked = nodeOf(draft.area);
  const node = picked ? territory.data?.layers.flatMap((l) => l.nodes.map((n) => ({ ...n, layer: l.name }))).find((n) => n.id === picked) : undefined;
  const chips = [
    [node?.layer ?? "Area", node?.name],
    ["Target Basis", BASES.find((b) => b.value === draft.basis)?.label],
    ["Year", draft.year],
    ["Month", MONTHS[Number(draft.month) - 1]],
    ["From Date", draft.from && dmy(draft.from)],
    ["To Date", draft.to && dmy(draft.to)],
  ].filter((c): c is [string, string] => !!c[1]);

  const rows = report.data?.rows ?? [];
  const summary = report.data?.summary;
  const title = applied ? `Item Wise Target & Achievement Report ${dmy(applied.from)} to ${dmy(applied.to)}` : "Item Wise Target & Achievement Report";
  const excel = useListExport<ItemTargetRow>("sales-analytics", {
    title,
    headers: ["SL", "Item Code", "Item Name", "UoM", "TP Rate", "Target Qty", "Target Value", "Achievement Qty", "Achievement Value", "Achievement %", "Deviation Qty"],
    row: (r, i) => [i + 1, r.itemCode, r.itemName, r.uom, r.tpRate, r.targetQty, r.targetValue, r.achievedQty, r.achievedValue, r.percent, r.deviationQty],
  });

  const num = "text-right tabular-nums whitespace-nowrap";
  const columns: Column<ItemTargetRow>[] = [
    { id: "sl", header: "SL", cell: (_r, i) => <span className="tabular-nums">{i + 1}</span>, className: "w-10 text-right" },
    { id: "code", header: "Item Code", cell: (r) => <span className="font-mono text-xs">{r.itemCode}</span>, sortValue: (r) => r.itemCode },
    { id: "name", header: "Item Name", cell: (r) => <span className="font-medium text-ink">{r.itemName}</span>, sortValue: (r) => r.itemName },
    { id: "uom", header: "UoM", cell: (r) => r.uom },
    { id: "tp", header: "TP Rate", cell: (r) => money(r.tpRate), sortValue: (r) => r.tpRate, className: num },
    { id: "targetQty", header: "Target Qty", cell: (r) => qty(r.targetQty), sortValue: (r) => r.targetQty, className: num },
    { id: "targetValue", header: "Target Value", cell: (r) => money(r.targetValue), sortValue: (r) => r.targetValue, className: num },
    { id: "achievedQty", header: "Achievement Qty", cell: (r) => qty(r.achievedQty), sortValue: (r) => r.achievedQty, className: num },
    { id: "achievedValue", header: "Achievement Value", cell: (r) => money(r.achievedValue), sortValue: (r) => r.achievedValue, className: num },
    {
      id: "percent",
      header: "Achievement %",
      cell: (r) => <span className={r.percent !== null && r.percent >= 100 ? "font-medium text-success" : undefined}>{pct(r.percent)}</span>,
      sortValue: (r) => r.percent ?? -1,
      className: num,
    },
    { id: "deviation", header: "Deviation Qty", cell: (r) => <span className={r.deviationQty < 0 ? "text-danger" : undefined}>{qty(r.deviationQty)}</span>, sortValue: (r) => r.deviationQty, className: num },
  ];
  const sum = (list: readonly ItemTargetRow[], k: "targetValue" | "achievedValue") => list.reduce((t, r) => t + r[k], 0);
  const footer = (list: readonly ItemTargetRow[]) => {
    const t = sum(list, "targetValue");
    return {
      tp: <span className="block text-right font-semibold">Total</span>,
      targetValue: money(t),
      achievedValue: money(sum(list, "achievedValue")),
      // Overall by value: quantities of different items do not add up.
      percent: pct(t > 0 ? (sum(list, "achievedValue") / t) * 100 : null),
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
              <SelectField label="Target Basis" className={field} value={draft.basis} onChange={(e) => set({ basis: e.target.value as Basis })} options={BASES} />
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
      ) : !report.data || !summary ? (
        <LoadingState />
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
          <Card>
            <div className="flex min-w-0 flex-col gap-2 p-4">
              <h2 className="text-sm font-semibold text-ink">{title}</h2>
              <p className="text-xs text-ink-muted">
                Target: {summary.basis === "EMPLOYEE" ? "Employee Wise" : "Distributor Wise"} Quantity targets (Configuration › Target Setup) of {summary.months.map(monthLabel).join(", ")}. Achievement: paid quantity delivered to the area&apos;s outlets less returns (free goods left out). Target Value = Target Qty × TP.
              </p>
              <DataTable
                sheet
                rows={rows}
                columns={columns}
                getRowId={(r) => r.itemId}
                getRowLabel={(r) => r.itemName}
                emptyState={<EmptyState title="No Data Found">No item target or sale in this period.</EmptyState>}
                footer={footer}
              />
            </div>
          </Card>
          <SummaryPanel
            summary={summary}
            targetHint={`${summary.basis === "EMPLOYEE" ? "Employee Wise" : "Distributor Wise"} Quantity targets × TP, ${summary.months.map(monthLabel).join(", ")} (${summary.assignees} ${summary.basis === "EMPLOYEE" ? "sales force" : "distributors"})`}
          />
        </div>
      )}
    </>
  );
}
