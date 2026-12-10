"use client";

import { useState, type ReactNode } from "react";
import { DataTable, type Column } from "@/components/ui/data-table";
import { SelectField, TextField } from "@/components/ui/form-field";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { Tabs } from "@/components/ui/tabs";
import { cn } from "@/lib/cn";
import { useResource } from "@/hooks/use-resource";
import { money, qty, rtmApi, today } from "../services/rtm.api";
import { options } from "../components/kit";
import { EMPTY_TERRITORY, useListExport, type TerritoryValue } from "../components/sales-filters";
import { AreaFields, MONTHS, ReportFilters, THIS_MONTH, THIS_YEAR, YEARS, areaChip, dmy, monthEnd, monthStart, showPct, type TerritoryState } from "../components/report-shell";

/**
 * Ranking Report (as on Managerium's RTM Sales Reports): Distributor, Product and Sales Force
 * tabs; National › … › Market, Year / Month (fills From – To), From – To, Compare From – To,
 * Rank By, Order (Highest / Lowest First), Distributor and a name / code Search.
 */

type By = "DISTRIBUTOR" | "PRODUCT" | "SALES_FORCE";
type RankBy = "SALES_VALUE" | "SALES_QTY" | "ORDER_VALUE" | "COLLECTION" | "OUTLETS";
interface Row {
  id: string; rank: number; code: string; name: string; extra: string | null;
  salesValue: number; salesQty: number; orderValue: number; collection: number; outlets: number;
  value: number; compareValue: number | null; growth: number | null; contribution: number | null;
}
interface Draft { area: TerritoryValue; year: string; month: string; from: string; to: string; compareFrom: string; compareTo: string; rankBy: RankBy; distributorId: string }
type Query = { officeId: string; by: By; rankBy: RankBy; from: string; to: string; compareFrom: string; compareTo: string; distributorId: string; aboveId: string; basePointId: string; routeId: string; marketId: string };

const TABS = [
  { id: "DISTRIBUTOR", label: "Distributor" },
  { id: "PRODUCT", label: "Product" },
  { id: "SALES_FORCE", label: "Sales Force" },
] as const;
const RANK_LABEL: Record<RankBy, string> = { SALES_VALUE: "Sales Value", SALES_QTY: "Sales Qty", ORDER_VALUE: "Order Value", COLLECTION: "Collection", OUTLETS: "Outlets Served" };
const rankOptions = (by: By): RankBy[] => (by === "PRODUCT" ? ["SALES_VALUE", "SALES_QTY", "ORDER_VALUE", "OUTLETS"] : ["SALES_VALUE", "ORDER_VALUE", "COLLECTION", "OUTLETS"]);
const NOUN: Record<By, { name: string; code: string; extra: string; empty: string }> = {
  DISTRIBUTOR: { name: "Distributor", code: "Code", extra: "Customer Group", empty: "No distributor in this area." },
  PRODUCT: { name: "Item Name", code: "Item Code", extra: "UoM", empty: "No item sold or ordered in these periods." },
  SALES_FORCE: { name: "Employee", code: "Enroll No", extra: "Designation", empty: "No sales force in this area." },
};
const num = "text-right tabular-nums whitespace-nowrap";
const show = (k: RankBy, v: number) => (k === "SALES_QTY" ? qty(v) : k === "OUTLETS" ? v.toLocaleString("en-IN") : money(v));

export function RankingReport({ officeId, reportType, territory, canExport }: { officeId: string; reportType: ReactNode; territory: TerritoryState; canExport: boolean }) {
  const [by, setBy] = useState<By>("DISTRIBUTOR");
  const [draft, setDraft] = useState<Draft>(() => ({ area: EMPTY_TERRITORY, year: THIS_YEAR, month: THIS_MONTH, from: `${today().slice(0, 7)}-01`, to: today(), compareFrom: "", compareTo: "", rankBy: "SALES_VALUE", distributorId: "" }));
  const [lowestFirst, setLowestFirst] = useState(false);
  const [search, setSearch] = useState("");
  const [applied, setApplied] = useState<Query | null>(null);
  const [error, setError] = useState<{ to?: string; compareTo?: string }>({});
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const setPeriod = (year: string, month: string) => set({ year, month, from: monthStart(Number(year), Number(month)), to: monthEnd(Number(year), Number(month)) });

  const lists = useResource(officeId ? `rtm-sales-report-options-${officeId}` : null, () => rtmApi.get<{ distributors: { id: string; code: string; name: string }[] }>("sales-analytics/options", { officeId }));
  const report = useResource(applied ? `rtm-ranking-${JSON.stringify(applied)}` : null, () => rtmApi.get<Row[]>("sales-analytics/ranking", applied!));

  const run = (nextBy: By, d: Draft) => {
    const next = {
      to: !officeId ? "Select the office." : !d.from || !d.to ? "Pick the From and To Date." : d.from > d.to ? "To Date must be on or after From Date." : undefined,
      compareTo: !d.compareFrom !== !d.compareTo ? "Pick both Compare dates, or neither." : d.compareFrom && d.compareFrom > d.compareTo ? "Compare To Date must be on or after Compare From Date." : undefined,
    };
    setError(next);
    if (next.to || next.compareTo) return;
    const a = d.area;
    const q: Query = { officeId, by: nextBy, rankBy: d.rankBy, from: d.from, to: d.to, compareFrom: d.compareFrom, compareTo: d.compareTo, distributorId: d.distributorId, aboveId: a.aboveId ?? "", basePointId: a.basePointId, routeId: a.routeId, marketId: a.marketId };
    if (JSON.stringify(q) === JSON.stringify(applied)) report.reload();
    else setApplied(q);
  };
  // A tab switch keeps the filters; a measure the tab lacks falls back to Sales Value. Shown at once when a report is on screen.
  const switchTab = (next: By) => {
    const d = rankOptions(next).includes(draft.rankBy) ? draft : { ...draft, rankBy: "SALES_VALUE" as const };
    setBy(next);
    setDraft(d);
    if (applied) run(next, d);
  };

  const shownBy = applied?.by ?? by;
  const noun = NOUN[shownBy];
  const rankedBy = applied?.rankBy ?? draft.rankBy;
  const compared = !!applied?.compareFrom;
  const q = search.trim().toLowerCase();
  const all = report.data ?? [];
  const rows = (q ? all.filter((r) => `${r.name} ${r.code}`.toLowerCase().includes(q)) : all).slice();
  if (lowestFirst) rows.reverse();
  const tabLabel = TABS.find((t) => t.id === shownBy)!.label;
  const title = applied ? `Ranking Report (${tabLabel}) by ${RANK_LABEL[applied.rankBy]} ${dmy(applied.from)} to ${dmy(applied.to)}` : "Ranking Report";

  const measures = rankOptions(shownBy);
  const field: Record<RankBy, keyof Row> = { SALES_VALUE: "salesValue", SALES_QTY: "salesQty", ORDER_VALUE: "orderValue", COLLECTION: "collection", OUTLETS: "outlets" };
  const columns: Column<Row>[] = [
    { id: "rank", header: "Rank", cell: (r) => <span className={cn("tabular-nums", r.rank <= 3 && r.value > 0 && "font-semibold text-ink")}>{r.rank}</span>, sortValue: (r) => r.rank, className: "w-14 text-right" },
    { id: "code", header: noun.code, cell: (r) => <span className="font-mono text-xs">{r.code}</span>, sortValue: (r) => r.code },
    { id: "name", header: noun.name, cell: (r) => <span className="font-medium text-ink">{r.name}</span>, sortValue: (r) => r.name },
    { id: "extra", header: noun.extra, cell: (r) => r.extra ?? "—", sortValue: (r) => r.extra ?? "" },
    ...measures.map((m): Column<Row> => ({
      id: m,
      header: RANK_LABEL[m],
      cell: (r) => <span className={m === rankedBy ? "font-semibold text-ink" : undefined}>{show(m, r[field[m]] as number)}</span>,
      sortValue: (r) => r[field[m]] as number,
      className: num,
    })),
    ...(compared
      ? [
          { id: "compareValue", header: `Compare ${RANK_LABEL[rankedBy]}`, cell: (r: Row) => show(rankedBy, r.compareValue ?? 0), sortValue: (r: Row) => r.compareValue ?? 0, className: num },
          { id: "growth", header: "Growth %", cell: (r: Row) => <span className={r.growth !== null && r.growth < 0 ? "text-danger" : r.growth !== null && r.growth > 0 ? "text-success" : undefined}>{showPct(r.growth)}</span>, sortValue: (r: Row) => r.growth ?? -Infinity, className: num },
        ]
      : []),
    { id: "contribution", header: "Contribution %", cell: (r) => showPct(r.contribution), sortValue: (r) => r.contribution ?? -1, className: num },
  ];
  const footer = (list: readonly Row[]) => ({
    extra: <span className="block text-right font-semibold">Total</span>,
    ...Object.fromEntries(measures.filter((m) => !(shownBy === "PRODUCT" && m === "SALES_QTY")).map((m) => [m, show(m, list.reduce((t, r) => t + (r[field[m]] as number), 0))])),
    ...(compared ? { compareValue: rankedBy === "SALES_QTY" && shownBy === "PRODUCT" ? "" : show(rankedBy, list.reduce((t, r) => t + (r.compareValue ?? 0), 0)) } : {}),
  });
  const excel = useListExport<Row>("sales-analytics", {
    title,
    headers: ["Rank", noun.code, noun.name, noun.extra, ...measures.map((m) => RANK_LABEL[m]), ...(compared ? [`Compare ${RANK_LABEL[rankedBy]}`, "Growth %"] : []), "Contribution %"],
    row: (r) => [r.rank, r.code, r.name, r.extra, ...measures.map((m) => r[field[m]] as number), ...(compared ? [r.compareValue, r.growth] : []), r.contribution],
  });

  return (
    <>
      <ReportFilters
        reportType={
          <>
            {reportType}
            <Tabs variant="folder" label="Rank" tabs={TABS} value={by} onChange={switchTab}>
              {null}
            </Tabs>
          </>
        }
        chips={[
          areaChip(territory, draft.area),
          ["Year", draft.year],
          ["Month", MONTHS[Number(draft.month) - 1]],
          ["From Date", draft.from && dmy(draft.from)],
          ["To Date", draft.to && dmy(draft.to)],
          ["Compare", draft.compareFrom && draft.compareTo && `${dmy(draft.compareFrom)} – ${dmy(draft.compareTo)}`],
          ["Rank By", RANK_LABEL[draft.rankBy]],
          ["Order", lowestFirst ? "Lowest First" : "Highest First"],
          ["Distributor", lists.data?.distributors.find((d) => d.id === draft.distributorId)?.name],
        ]}
        onView={() => run(by, draft)}
        viewing={report.loading && !!applied}
        excel={canExport ? { exporting: excel.exporting, disabled: !rows.length, onClick: () => excel.download(rows) } : undefined}
        printable={!!rows.length}
      >
        <AreaFields territory={territory} officeId={officeId} value={draft.area} onChange={(area) => set({ area })} />
        <SelectField label="Year" className="w-full" value={draft.year} onChange={(e) => setPeriod(e.target.value, draft.month)} options={YEARS.map((y) => ({ value: y, label: y }))} />
        <SelectField label="Month" className="w-full" value={draft.month} onChange={(e) => setPeriod(draft.year, e.target.value)} options={MONTHS.map((m, i) => ({ value: String(i + 1), label: m }))} />
        <TextField label="From Date" type="date" required className="w-full" value={draft.from} max={draft.to || undefined} onChange={(e) => set({ from: e.target.value })} />
        <TextField label="To Date" type="date" required className="w-full" value={draft.to} min={draft.from || undefined} error={error.to} onChange={(e) => set({ to: e.target.value })} />
        <TextField label="Compare From Date" type="date" className="w-full" value={draft.compareFrom} max={draft.compareTo || undefined} onChange={(e) => set({ compareFrom: e.target.value })} />
        <TextField label="Compare To Date" type="date" className="w-full" value={draft.compareTo} min={draft.compareFrom || undefined} error={error.compareTo} onChange={(e) => set({ compareTo: e.target.value })} />
        <SelectField label="Rank By" className="w-full" value={draft.rankBy} onChange={(e) => set({ rankBy: e.target.value as RankBy })} options={rankOptions(by).map((m) => ({ value: m, label: RANK_LABEL[m] }))} />
        <SelectField label="Order" className="w-full" value={lowestFirst ? "LOW" : "HIGH"} onChange={(e) => setLowestFirst(e.target.value === "LOW")} options={[{ value: "HIGH", label: "Highest First" }, { value: "LOW", label: "Lowest First" }]} />
        <SelectField label="Distributor" className="w-full" value={draft.distributorId} disabled={!lists.data} onChange={(e) => set({ distributorId: e.target.value })} options={options(lists.data?.distributors, (d) => `${d.name} (${d.code})`, (d) => d.id, "All Distributors")} />
        <TextField label="Search" className="w-full" value={search} placeholder={`${noun.name} name or code`} onChange={(e) => setSearch(e.target.value)} />
      </ReportFilters>

      {!applied ? (
        <EmptyState title="Pick a period">Choose what to rank by, add a Compare period if you like, then View.</EmptyState>
      ) : report.error ? (
        <ErrorState message={report.error.message} onRetry={report.reload} />
      ) : !report.data ? (
        <LoadingState />
      ) : (
        <Card>
          <div className="flex flex-col gap-2 p-4">
            <h2 className="text-sm font-semibold text-ink">{title}</h2>
            <p className="text-xs text-ink-muted">
              Rank 1 is the highest {RANK_LABEL[rankedBy]}; ties share a rank. Sales Value: deliveries − posted returns after discounts; Order Value: retail orders (not rejected or cancelled); Outlets Served: outlets that got a delivery.
              {compared && ` Growth % against ${dmy(applied.compareFrom)} – ${dmy(applied.compareTo)}.`}
              {q && ` Showing ${rows.length} of ${all.length} matching “${search.trim()}”.`}
            </p>
            <DataTable sheet rows={rows} columns={columns} getRowId={(r) => r.id} getRowLabel={(r) => r.name} emptyState={<EmptyState title="No Data Found">{q ? "Nothing matches the search." : noun.empty}</EmptyState>} footer={footer} />
          </div>
        </Card>
      )}
    </>
  );
}
