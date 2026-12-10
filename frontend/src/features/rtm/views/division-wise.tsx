"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Dialog } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { SelectField, TextField } from "@/components/ui/form-field";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { useResource } from "@/hooks/use-resource";
import { money, qty, rtmApi, today } from "../services/rtm.api";
import { EMPTY_TERRITORY, useListExport, type TerritoryValue } from "../components/sales-filters";
import { AreaFields, MONTHS, ReportFilters, THIS_MONTH, THIS_YEAR, YEARS, areaChip, dmy, monthEnd, monthStart, pctOf, showPct, type TerritoryState } from "../components/report-shell";

/**
 * Division Wise Report (as on Managerium's RTM Sales Reports): National › … › Market, Year /
 * Month (fills From – To) and From – To. One row per Territory with primary (Order, Delivery,
 * Collection) and secondary (IMS, Market Collection) figures, As of Due, the three prior
 * months' IMS, and drill-downs: PG Report, PG Summary, Distributor Details, SO/TO Details.
 */

interface Figures {
  priTarget: number; order: number; orderPct: number | null; delivery: number; deliveryPct: number | null;
  collection: number; billCollection: number; advance: number; imsTarget: number; ims: number; imsPct: number | null;
  marketColl: number; marketCollPct: number | null; asOfDue: number; months: [number, number, number];
}
interface Row extends Figures { territoryId: string; geo: string[]; distributors: number }
interface Report { layers: string[]; monthLabels: [string, string, string]; rows: Row[] }
interface DistributorRow extends Figures { distributorId: string; code: string; name: string }
interface ItemRow { itemId: string; category: string; itemCode: string; itemName: string; uom: string; qty: number; value: number }
interface PersonRow { id: string; code: string; name: string; designation: string | null; target: number; order: number; ims: number; percent: number | null; collection: number }
type Detail = { kind: "DISTRIBUTOR"; rows: DistributorRow[] } | { kind: "PG"; rows: ItemRow[] } | { kind: "SOTO"; rows: PersonRow[] };
type View = "PG_REPORT" | "PG_SUMMARY" | "DISTRIBUTOR" | "SOTO";
interface Draft { area: TerritoryValue; year: string; month: string; from: string; to: string }
type Query = { officeId: string; from: string; to: string; aboveId: string; basePointId: string; routeId: string; marketId: string };
type MoneyKey = "priTarget" | "order" | "delivery" | "collection" | "billCollection" | "advance" | "imsTarget" | "ims" | "marketColl" | "asOfDue";
type PctKey = "orderPct" | "deliveryPct" | "imsPct" | "marketCollPct";

const num = "text-right tabular-nums whitespace-nowrap";
/** The figure columns in Managerium's order. */
const FIGURES: ([MoneyKey, string, "money"] | [PctKey, string, "pct"])[] = [
  ["priTarget", "PRI. Target", "money"],
  ["order", "Order", "money"],
  ["orderPct", "Order %", "pct"],
  ["delivery", "Delivery", "money"],
  ["deliveryPct", "Delivery %", "pct"],
  ["collection", "Collection", "money"],
  ["billCollection", "Bill Collection", "money"],
  ["advance", "Advance", "money"],
  ["imsTarget", "IMS Target", "money"],
  ["ims", "IMS", "money"],
  ["imsPct", "IMS %", "pct"],
  ["marketColl", "Market Coll.", "money"],
  ["marketCollPct", "Market Coll. %", "pct"],
  ["asOfDue", "As of Due", "money"],
];
const VIEW_LABEL: Record<View, string> = { PG_REPORT: "PG Report", PG_SUMMARY: "PG Summary", DISTRIBUTOR: "Distributor Details", SOTO: "SO/TO Details" };

function figureColumns<T extends Figures>(monthLabels: string[]): Column<T>[] {
  return [
    ...FIGURES.map(([id, header, kind]): Column<T> => ({
      id,
      header,
      cell: (r) => (kind === "pct" ? showPct(r[id] as number | null) : <span className={id === "ims" ? "font-medium text-ink" : undefined}>{money(r[id] as number)}</span>),
      sortValue: (r) => (r[id] as number | null) ?? -1,
      className: num,
    })),
    ...monthLabels.map((label, i): Column<T> => ({ id: `month${i}`, header: label, cell: (r) => money(r.months[i]), sortValue: (r) => r.months[i], className: num })),
  ];
}
/** Totals of the figure columns; percents from the totals. */
function figureFooter(list: readonly Figures[]) {
  const s = (k: MoneyKey) => list.reduce((t, r) => t + r[k], 0);
  return {
    ...Object.fromEntries(FIGURES.filter(([, , kind]) => kind === "money").map(([k]) => [k, money(s(k as MoneyKey))])),
    orderPct: showPct(pctOf(s("order"), s("priTarget"))),
    deliveryPct: showPct(pctOf(s("delivery"), s("order"))),
    imsPct: showPct(pctOf(s("ims"), s("imsTarget"))),
    marketCollPct: showPct(pctOf(s("marketColl"), s("ims"))),
    ...Object.fromEntries([0, 1, 2].map((i) => [`month${i}`, money(list.reduce((t, r) => t + r.months[i], 0))])),
  };
}

export function DivisionWiseReport({ officeId, reportType, territory, canExport }: { officeId: string; reportType: ReactNode; territory: TerritoryState; canExport: boolean }) {
  const [draft, setDraft] = useState<Draft>(() => ({ area: EMPTY_TERRITORY, year: THIS_YEAR, month: THIS_MONTH, from: `${today().slice(0, 7)}-01`, to: today() }));
  const [applied, setApplied] = useState<Query | null>(null);
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState<{ row: Row; view: View } | null>(null);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const setPeriod = (year: string, month: string) => set({ year, month, from: monthStart(Number(year), Number(month)), to: monthEnd(Number(year), Number(month)) });

  const report = useResource(applied ? `rtm-division-wise-${JSON.stringify(applied)}` : null, () => rtmApi.get<Report>("sales-analytics/division-wise", applied!));
  const view = () => {
    const bad = !officeId ? "Select the office." : !draft.from || !draft.to ? "Pick the From and To Date." : draft.from > draft.to ? "To Date must be on or after From Date." : undefined;
    setError(bad);
    if (bad) return;
    const a = draft.area;
    const q: Query = { officeId, from: draft.from, to: draft.to, aboveId: a.aboveId ?? "", basePointId: a.basePointId, routeId: a.routeId, marketId: a.marketId };
    if (JSON.stringify(q) === JSON.stringify(applied)) report.reload();
    else setApplied(q);
  };

  const data = report.data;
  const rows = data?.rows ?? [];
  const layers = data?.layers ?? [];
  const monthLabels = data?.monthLabels ?? ["Month 1", "Month 2", "Month 3"];
  const title = applied ? `Division Wise Report ${dmy(applied.from)} to ${dmy(applied.to)}` : "Division Wise Report";
  const action = (v: View): Column<Row> => ({
    id: v,
    header: VIEW_LABEL[v],
    cell: (r) => (
      <Button variant="ghost" size="sm" onClick={() => setOpen({ row: r, view: v })} aria-label={`${VIEW_LABEL[v]} of ${r.geo[r.geo.length - 1]}`}>
        View
      </Button>
    ),
    className: "whitespace-nowrap text-center",
  });
  const columns: Column<Row>[] = [
    { id: "sl", header: "SL", cell: (_r, i) => <span className="tabular-nums">{i + 1}</span>, className: "w-10 text-right" },
    ...layers.map((name, i): Column<Row> => ({ id: `geo${i}`, header: name, cell: (r) => (i === layers.length - 1 ? <span className="font-medium text-ink">{r.geo[i] || "—"}</span> : r.geo[i] || "—"), sortValue: (r) => r.geo[i] ?? "" })),
    ...figureColumns<Row>(monthLabels),
    action("PG_REPORT"),
    action("PG_SUMMARY"),
    action("DISTRIBUTOR"),
    action("SOTO"),
  ];
  const footer = (list: readonly Row[]) => ({ [layers.length ? `geo${layers.length - 1}` : "sl"]: <span className="block text-right font-semibold">Total</span>, ...figureFooter(list) });
  const excel = useListExport<Row>("sales-analytics", {
    title,
    headers: ["SL", ...layers, "Distributors", ...FIGURES.map(([, h]) => h), ...monthLabels],
    row: (r, i) => [i + 1, ...r.geo, r.distributors, ...FIGURES.map(([k]) => r[k]), ...r.months],
  });
  // "All (grouped by National)": the top layer the rows fall under.
  const tops = [...new Set(rows.map((r) => r.geo[0]).filter(Boolean))];

  return (
    <>
      <ReportFilters
        reportType={reportType}
        chips={[areaChip(territory, draft.area), ["Year", draft.year], ["Month", MONTHS[Number(draft.month) - 1]], ["From Date", draft.from && dmy(draft.from)], ["To Date", draft.to && dmy(draft.to)]]}
        onView={view}
        viewing={report.loading && !!applied}
        excel={canExport ? { exporting: excel.exporting, disabled: !rows.length, onClick: () => excel.download(rows) } : undefined}
        printable={!!rows.length}
      >
        <AreaFields territory={territory} officeId={officeId} value={draft.area} onChange={(area) => set({ area })} />
        <SelectField label="Year" className="w-full" value={draft.year} onChange={(e) => setPeriod(e.target.value, draft.month)} options={YEARS.map((y) => ({ value: y, label: y }))} />
        <SelectField label="Month" className="w-full" value={draft.month} onChange={(e) => setPeriod(draft.year, e.target.value)} options={MONTHS.map((m, i) => ({ value: String(i + 1), label: m }))} />
        <TextField label="From Date" type="date" required className="w-full" value={draft.from} max={draft.to || undefined} onChange={(e) => set({ from: e.target.value })} />
        <TextField label="To Date" type="date" required className="w-full" value={draft.to} min={draft.from || undefined} error={error} onChange={(e) => set({ to: e.target.value })} />
      </ReportFilters>

      {!applied ? (
        <EmptyState title="Pick a period">Narrow it by area if you like, then View.</EmptyState>
      ) : report.error ? (
        <ErrorState message={report.error.message} onRetry={report.reload} />
      ) : !data ? (
        <LoadingState />
      ) : (
        <Card>
          <div className="flex flex-col gap-2 p-4">
            <h2 className="text-sm font-semibold text-ink">{title}</h2>
            <p className="text-xs text-ink-muted">
              <span className="font-semibold text-ink">All</span> (grouped by {layers[0] ?? "National"}{tops.length ? `: ${tops.join(", ")}` : ""}). Each {layers[layers.length - 1] ?? "territory"} adds up its distributors by their Base Point. PRI. Target: no lifting target is kept yet (0). Order: approved Sales Orders;
              Delivery %: Delivery ÷ Order; Collection = Bill Collection + Advance. IMS: deliveries to outlets − returns; Market Coll. %: Market Coll. ÷ IMS. {monthLabels.join(", ")}: IMS of the three months before From Date.
            </p>
            <DataTable sheet rows={rows} columns={columns} getRowId={(r) => r.territoryId} getRowLabel={(r) => r.geo[r.geo.length - 1] ?? ""} emptyState={<EmptyState title="No Data Found">No distributor in this area.</EmptyState>} footer={footer} />
          </div>
        </Card>
      )}

      {open && applied && <DetailDialog query={applied} row={open.row} view={open.view} monthLabels={monthLabels} canExport={canExport} onClose={() => setOpen(null)} />}
    </>
  );
}

function DetailDialog({ query, row, view, monthLabels, canExport, onClose }: { query: Query; row: Row; view: View; monthLabels: string[]; canExport: boolean; onClose: () => void }) {
  const kind = view === "PG_REPORT" || view === "PG_SUMMARY" ? "PG" : view;
  const params = { ...query, territoryId: row.territoryId, kind };
  const detail = useResource(`rtm-division-detail-${JSON.stringify(params)}`, () => rtmApi.get<Detail>("sales-analytics/division-wise/detail", params));
  const place = row.geo[row.geo.length - 1] || "—";
  const title = `${VIEW_LABEL[view]} — ${place}`;
  const d = detail.data;

  const distributorCols: Column<DistributorRow>[] = [
    { id: "code", header: "Code", cell: (r) => <span className="font-mono text-xs">{r.code}</span>, sortValue: (r) => r.code },
    { id: "name", header: "Distributor", cell: (r) => <span className="font-medium text-ink">{r.name}</span>, sortValue: (r) => r.name },
    ...figureColumns<DistributorRow>(monthLabels),
  ];
  const itemCols: Column<ItemRow>[] = [
    { id: "category", header: "Item Category", cell: (r) => r.category, sortValue: (r) => r.category },
    { id: "itemCode", header: "Item Code", cell: (r) => <span className="font-mono text-xs">{r.itemCode}</span>, sortValue: (r) => r.itemCode },
    { id: "itemName", header: "Item Name", cell: (r) => <span className="font-medium text-ink">{r.itemName}</span>, sortValue: (r) => r.itemName },
    { id: "qty", header: "IMS Qty", cell: (r) => `${qty(r.qty)} ${r.uom}`, sortValue: (r) => r.qty, className: num },
    { id: "value", header: "IMS Value", cell: (r) => money(r.value), sortValue: (r) => r.value, className: num },
  ];
  type CategoryRow = { category: string; items: number; value: number; share: number | null };
  const categoryRows = (rows: ItemRow[]): CategoryRow[] => {
    const all = rows.reduce((t, r) => t + r.value, 0);
    const by = new Map<string, { items: number; value: number }>();
    for (const r of rows) {
      const c = by.get(r.category) ?? { items: 0, value: 0 };
      c.items++;
      c.value += r.value;
      by.set(r.category, c);
    }
    return [...by].map(([category, c]) => ({ category, ...c, share: pctOf(c.value, all) })).sort((a, b) => b.value - a.value);
  };
  const categoryCols: Column<CategoryRow>[] = [
    { id: "category", header: "Item Category", cell: (r) => <span className="font-medium text-ink">{r.category}</span>, sortValue: (r) => r.category },
    { id: "items", header: "Items Sold", cell: (r) => r.items, sortValue: (r) => r.items, className: num },
    { id: "value", header: "IMS Value", cell: (r) => money(r.value), sortValue: (r) => r.value, className: num },
    { id: "share", header: "Share %", cell: (r) => showPct(r.share), sortValue: (r) => r.share ?? -1, className: num },
  ];
  const personCols: Column<PersonRow>[] = [
    { id: "code", header: "Enroll No", cell: (r) => <span className="font-mono text-xs">{r.code}</span>, sortValue: (r) => r.code },
    { id: "name", header: "Employee", cell: (r) => <span className="font-medium text-ink">{r.name}</span>, sortValue: (r) => r.name },
    { id: "designation", header: "Designation", cell: (r) => r.designation ?? "—", sortValue: (r) => r.designation ?? "" },
    { id: "target", header: "IMS Target", cell: (r) => money(r.target), sortValue: (r) => r.target, className: num },
    { id: "order", header: "Order", cell: (r) => money(r.order), sortValue: (r) => r.order, className: num },
    { id: "ims", header: "IMS", cell: (r) => <span className="font-medium text-ink">{money(r.ims)}</span>, sortValue: (r) => r.ims, className: num },
    { id: "percent", header: "IMS %", cell: (r) => showPct(r.percent), sortValue: (r) => r.percent ?? -1, className: num },
    { id: "collection", header: "Market Coll.", cell: (r) => money(r.collection), sortValue: (r) => r.collection, className: num },
  ];

  const sheet = (): { headers: string[]; rows: (string | number | null)[][] } => {
    if (!d) return { headers: [], rows: [] };
    if (d.kind === "DISTRIBUTOR") return { headers: ["Code", "Distributor", ...FIGURES.map(([, h]) => h), ...monthLabels], rows: d.rows.map((r) => [r.code, r.name, ...FIGURES.map(([k]) => r[k]), ...r.months]) };
    if (d.kind === "SOTO") return { headers: ["Enroll No", "Employee", "Designation", "IMS Target", "Order", "IMS", "IMS %", "Market Coll."], rows: d.rows.map((r) => [r.code, r.name, r.designation, r.target, r.order, r.ims, r.percent, r.collection]) };
    if (view === "PG_SUMMARY") return { headers: ["Item Category", "Items Sold", "IMS Value", "Share %"], rows: categoryRows(d.rows).map((r) => [r.category, r.items, r.value, r.share]) };
    return { headers: ["Item Category", "Item Code", "Item Name", "UoM", "IMS Qty", "IMS Value"], rows: d.rows.map((r) => [r.category, r.itemCode, r.itemName, r.uom, r.qty, r.value]) };
  };
  const table = sheet();
  const excel = useListExport<(string | number | null)[]>("sales-analytics", { title, headers: table.headers, row: (r) => r });
  const download = () => void excel.download(table.rows);

  return (
    <Dialog
      open
      size="2xl"
      title={title}
      description={`${row.geo.filter(Boolean).join(" › ")} · ${dmy(query.from)} to ${dmy(query.to)}`}
      onClose={onClose}
      footer={
        <>
          {canExport && (
            <Button variant="secondary" onClick={download} disabled={!d?.rows.length || excel.exporting}>
              {excel.exporting && <Spinner className="size-3.5" />}
              Excel
            </Button>
          )}
          <Button onClick={onClose}>Close</Button>
        </>
      }
    >
      {detail.error ? (
        <ErrorState message={detail.error.message} onRetry={detail.reload} />
      ) : !d ? (
        <LoadingState />
      ) : d.kind === "DISTRIBUTOR" ? (
        <DataTable sheet rows={d.rows} columns={distributorCols} getRowId={(r) => r.distributorId} getRowLabel={(r) => r.name} emptyState={<EmptyState title="No Data Found">No distributor here.</EmptyState>} footer={(list) => ({ name: <span className="block text-right font-semibold">Total</span>, ...figureFooter(list) })} />
      ) : d.kind === "SOTO" ? (
        <DataTable sheet rows={d.rows} columns={personCols} getRowId={(r) => r.id} getRowLabel={(r) => r.name} emptyState={<EmptyState title="No Data Found">No sales force placed here.</EmptyState>} />
      ) : view === "PG_SUMMARY" ? (
        <DataTable sheet rows={categoryRows(d.rows)} columns={categoryCols} getRowId={(r) => r.category} getRowLabel={(r) => r.category} emptyState={<EmptyState title="No Data Found">No secondary sale here.</EmptyState>} footer={(list) => ({ category: <span className="block text-right font-semibold">Total</span>, value: money(list.reduce((t, r) => t + r.value, 0)) })} />
      ) : (
        <DataTable sheet rows={d.rows} columns={itemCols} getRowId={(r) => r.itemId} getRowLabel={(r) => r.itemName} emptyState={<EmptyState title="No Data Found">No secondary sale here.</EmptyState>} footer={(list) => ({ itemName: <span className="block text-right font-semibold">Total</span>, value: money(list.reduce((t, r) => t + r.value, 0)) })} />
      )}
    </Dialog>
  );
}
