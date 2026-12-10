"use client";

import { useState, type ReactNode } from "react";
import { DataTable, type Column } from "@/components/ui/data-table";
import { SelectField, TextField } from "@/components/ui/form-field";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { useResource } from "@/hooks/use-resource";
import { money, rtmApi, today } from "../services/rtm.api";
import { EMPTY_TERRITORY, nodeOf, useListExport, type TerritoryValue } from "../components/sales-filters";
import { AreaFields, MONTHS, ReportFilters, THIS_MONTH, THIS_YEAR, YEARS, areaChip, dmy, monthEnd, monthStart, pctOf, showPct, type TerritoryState } from "../components/report-shell";

/**
 * Route Wise Collection (as on Managerium's RTM Sales Reports): National › … › Market, User
 * Wise Route (an SR and one of their routes, required), Year / Month (fills From – To) and
 * From – To. Each outlet of the route with opening due, delivery, return, collection by
 * method, collection % and closing due.
 */

interface Row {
  outletId: string; code: string; name: string; market: string | null; distributor: string;
  opening: number; delivery: number; returns: number; cash: number; bank: number; mfs: number; cheque: number;
  collection: number; percent: number | null; closing: number; lastCollection: string | null;
}
interface Report { sr: { code: string; name: string } | null; route: string; rows: Row[] }
interface Draft { area: TerritoryValue; userRoute: string; year: string; month: string; from: string; to: string }
type Query = { officeId: string; srId: string; routeId: string; marketId: string; from: string; to: string };
type MoneyKey = "opening" | "delivery" | "returns" | "cash" | "bank" | "mfs" | "cheque" | "collection" | "closing";

const num = "text-right tabular-nums whitespace-nowrap";
const MONEY: [MoneyKey, string][] = [
  ["opening", "Opening Due"],
  ["delivery", "Delivery"],
  ["returns", "Return"],
  ["cash", "Cash"],
  ["bank", "Bank"],
  ["mfs", "MFS"],
  ["cheque", "Cheque"],
  ["collection", "Total Collection"],
];

export function RouteCollectionReport({ officeId, reportType, territory, canExport }: { officeId: string; reportType: ReactNode; territory: TerritoryState; canExport: boolean }) {
  const [draft, setDraft] = useState<Draft>(() => ({ area: EMPTY_TERRITORY, userRoute: "", year: THIS_YEAR, month: THIS_MONTH, from: `${today().slice(0, 7)}-01`, to: today() }));
  const [applied, setApplied] = useState<Query | null>(null);
  const [error, setError] = useState<{ userRoute?: string; to?: string }>({});
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const setPeriod = (year: string, month: string) => set({ year, month, from: monthStart(Number(year), Number(month)), to: monthEnd(Number(year), Number(month)) });

  // User Wise Route: each SR with each route they are placed on, within the picked area.
  const t = territory.data;
  const path = new Map(t?.layers.flatMap((l) => l.nodes.map((n) => [n.id, n.path] as const)) ?? []);
  const picked = nodeOf(draft.area);
  const inArea = (routeId: string) => !picked || !!path.get(routeId)?.includes(picked) || !!path.get(picked)?.includes(routeId);
  const userRoutes = (t?.salesForce ?? []).flatMap((s) =>
    (t?.routes ?? []).filter((r) => s.nodeIds.includes(r.id) && inArea(r.id)).map((r) => ({ value: `${s.id}:${r.id}`, label: `${s.name} (${s.code}) — ${r.name}` })),
  ).sort((a, b) => a.label.localeCompare(b.label));

  const report = useResource(applied ? `rtm-route-collection-${JSON.stringify(applied)}` : null, () => rtmApi.get<Report>("sales-analytics/route-collection", applied!));
  const view = () => {
    const next = {
      userRoute: draft.userRoute ? undefined : "Pick the User Wise Route.",
      to: !officeId ? "Select the office." : !draft.from || !draft.to ? "Pick the From and To Date." : draft.from > draft.to ? "To Date must be on or after From Date." : undefined,
    };
    setError(next);
    if (next.userRoute || next.to) return;
    const [srId, routeId] = draft.userRoute.split(":");
    const q: Query = { officeId, srId, routeId, marketId: draft.area.marketId, from: draft.from, to: draft.to };
    if (JSON.stringify(q) === JSON.stringify(applied)) report.reload();
    else setApplied(q);
  };

  const data = report.data;
  const rows = data?.rows ?? [];
  const title = applied && data ? `Route Wise Collection — ${data.route}${data.sr ? ` (${data.sr.name})` : ""} ${dmy(applied.from)} to ${dmy(applied.to)}` : "Route Wise Collection";
  const columns: Column<Row>[] = [
    { id: "sl", header: "SL", cell: (_r, i) => <span className="tabular-nums">{i + 1}</span>, className: "w-10 text-right" },
    { id: "code", header: "Outlet Code", cell: (r) => <span className="font-mono text-xs">{r.code}</span>, sortValue: (r) => r.code },
    { id: "name", header: "Outlet Name", cell: (r) => <span className="font-medium text-ink">{r.name}</span>, sortValue: (r) => r.name },
    { id: "market", header: "Market", cell: (r) => r.market ?? "—", sortValue: (r) => r.market ?? "" },
    { id: "distributor", header: "Distributor", cell: (r) => r.distributor, sortValue: (r) => r.distributor },
    ...MONEY.map(([id, header]): Column<Row> => ({ id, header, cell: (r) => <span className={id === "collection" ? "font-medium text-ink" : undefined}>{money(r[id])}</span>, sortValue: (r) => r[id], className: num })),
    { id: "percent", header: "Collection %", cell: (r) => showPct(r.percent), sortValue: (r) => r.percent ?? -1, className: num },
    { id: "closing", header: "Closing Due", cell: (r) => <span className={r.closing > 0 ? "font-medium text-danger" : "font-medium text-ink"}>{money(r.closing)}</span>, sortValue: (r) => r.closing, className: num },
    { id: "lastCollection", header: "Last Collection", cell: (r) => (r.lastCollection ? dmy(r.lastCollection) : "—"), sortValue: (r) => r.lastCollection ?? "", className: "whitespace-nowrap" },
  ];
  const footer = (list: readonly Row[]) => {
    const sum = (k: MoneyKey) => list.reduce((s, r) => s + r[k], 0);
    return {
      distributor: <span className="block text-right font-semibold">Total</span>,
      ...Object.fromEntries(MONEY.map(([k]) => [k, money(sum(k))])),
      percent: showPct(pctOf(sum("collection"), sum("opening") + sum("delivery") - sum("returns"))),
      closing: money(sum("closing")),
    };
  };
  const excel = useListExport<Row>("sales-analytics", {
    title,
    headers: ["SL", "Outlet Code", "Outlet Name", "Market", "Distributor", ...MONEY.map(([, h]) => h), "Collection %", "Closing Due", "Last Collection"],
    row: (r, i) => [i + 1, r.code, r.name, r.market, r.distributor, ...MONEY.map(([k]) => r[k]), r.percent, r.closing, r.lastCollection && dmy(r.lastCollection)],
  });

  return (
    <>
      <ReportFilters
        reportType={reportType}
        chips={[
          areaChip(territory, draft.area),
          ["User Wise Route", userRoutes.find((u) => u.value === draft.userRoute)?.label],
          ["Year", draft.year],
          ["Month", MONTHS[Number(draft.month) - 1]],
          ["From Date", draft.from && dmy(draft.from)],
          ["To Date", draft.to && dmy(draft.to)],
        ]}
        onView={view}
        viewing={report.loading && !!applied}
        excel={canExport ? { exporting: excel.exporting, disabled: !rows.length, onClick: () => excel.download(rows) } : undefined}
        printable={!!rows.length}
      >
        <AreaFields territory={territory} officeId={officeId} value={draft.area} onChange={(area) => setDraft((d) => ({ ...d, area, userRoute: "" }))} />
        <SelectField
          label="User Wise Route"
          required
          className="w-full"
          value={draft.userRoute}
          error={error.userRoute}
          disabled={!t}
          onChange={(e) => set({ userRoute: e.target.value })}
          options={[{ value: "", label: t && !userRoutes.length ? "No SR on a route here" : "Select User Wise Route" }, ...userRoutes]}
        />
        <SelectField label="Year" className="w-full" value={draft.year} onChange={(e) => setPeriod(e.target.value, draft.month)} options={YEARS.map((y) => ({ value: y, label: y }))} />
        <SelectField label="Month" className="w-full" value={draft.month} onChange={(e) => setPeriod(draft.year, e.target.value)} options={MONTHS.map((m, i) => ({ value: String(i + 1), label: m }))} />
        <TextField label="From Date" type="date" required className="w-full" value={draft.from} max={draft.to || undefined} onChange={(e) => set({ from: e.target.value })} />
        <TextField label="To Date" type="date" required className="w-full" value={draft.to} min={draft.from || undefined} error={error.to} onChange={(e) => set({ to: e.target.value })} />
      </ReportFilters>

      {!applied ? (
        <EmptyState title="Pick an SR's route">Choose the User Wise Route and the period, then View.</EmptyState>
      ) : report.error ? (
        <ErrorState message={report.error.message} onRetry={report.reload} />
      ) : !data ? (
        <LoadingState />
      ) : (
        <Card>
          <div className="flex flex-col gap-2 p-4">
            <h2 className="text-sm font-semibold text-ink">{title}</h2>
            <p className="text-xs text-ink-muted">
              The route&apos;s outlets (a picked market narrows it). Opening Due: deliveries − returns − collections before From Date. Collection % = Total Collection ÷ (Opening Due + Delivery − Return). Closing Due = Opening Due + Delivery − Return − Collection.
            </p>
            <DataTable sheet rows={rows} columns={columns} getRowId={(r) => r.outletId} getRowLabel={(r) => r.name} emptyState={<EmptyState title="No Data Found">No outlet on this route.</EmptyState>} footer={footer} />
          </div>
        </Card>
      )}
    </>
  );
}
