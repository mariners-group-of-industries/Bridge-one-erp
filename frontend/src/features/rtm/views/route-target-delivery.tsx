"use client";

import { useState, type ReactNode } from "react";
import { DataTable, type Column } from "@/components/ui/data-table";
import { SelectField } from "@/components/ui/form-field";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { useResource } from "@/hooks/use-resource";
import { money, rtmApi } from "../services/rtm.api";
import { EMPTY_TERRITORY, useListExport, type TerritoryValue } from "../components/sales-filters";
import { AreaFields, MONTHS, ReportFilters, THIS_MONTH, THIS_YEAR, YEARS, areaChip, pctOf, showPct, type TerritoryState } from "../components/report-shell";

/**
 * Route Wise Target & Delivery Report (as on Managerium's RTM Sales Reports): National › … ›
 * Market (optional) and Year / Month (required). One row per Route with its places above,
 * outlets, the Route Wise target, order, delivery, return, net delivery, %, deviation, RADT.
 */

interface Row { routeId: string; geo: string[]; outlets: number; orderedOutlets: number; target: number; orderValue: number; delivery: number; returns: number; net: number; percent: number | null; deviation: number; radt: number }
interface Report { month: string; layers: string[]; twd: number; dwd: number; rows: Row[] }
interface Draft { area: TerritoryValue; year: string; month: string }
type Query = { officeId: string; year: string; month: string; aboveId: string; basePointId: string; routeId: string; marketId: string };
type MoneyKey = "target" | "orderValue" | "delivery" | "returns" | "net" | "deviation" | "radt";

const num = "text-right tabular-nums whitespace-nowrap";

export function RouteTargetDeliveryReport({ officeId, reportType, territory, canExport }: { officeId: string; reportType: ReactNode; territory: TerritoryState; canExport: boolean }) {
  const [draft, setDraft] = useState<Draft>({ area: EMPTY_TERRITORY, year: THIS_YEAR, month: THIS_MONTH });
  const [applied, setApplied] = useState<Query | null>(null);
  const [error, setError] = useState<string>();
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  const report = useResource(applied ? `rtm-route-target-delivery-${JSON.stringify(applied)}` : null, () => rtmApi.get<Report>("sales-analytics/route-target-delivery", applied!));
  const view = () => {
    const bad = !officeId ? "Select the office." : !draft.year || !draft.month ? "Pick the year and month." : undefined;
    setError(bad);
    if (bad) return;
    const a = draft.area;
    const q: Query = { officeId, year: draft.year, month: draft.month, aboveId: a.aboveId ?? "", basePointId: a.basePointId, routeId: a.routeId, marketId: a.marketId };
    if (JSON.stringify(q) === JSON.stringify(applied)) report.reload();
    else setApplied(q);
  };

  const data = report.data;
  const layers = data?.layers ?? [];
  const title = applied ? `Route Wise Target & Delivery Report ${MONTHS[Number(applied.month) - 1]} ${applied.year}` : "Route Wise Target & Delivery Report";
  const amount = (id: MoneyKey, header: string, strong = false): Column<Row> => ({
    id,
    header,
    cell: (r) => <span className={strong ? "font-medium text-ink" : id === "deviation" && r.deviation < 0 ? "text-danger" : undefined}>{money(r[id])}</span>,
    sortValue: (r) => r[id],
    className: num,
  });
  const count = (id: "outlets" | "orderedOutlets", header: string): Column<Row> => ({ id, header, cell: (r) => r[id].toLocaleString("en-IN"), sortValue: (r) => r[id], className: num });
  const columns: Column<Row>[] = [
    { id: "sl", header: "SL", cell: (_r, i) => <span className="tabular-nums">{i + 1}</span>, className: "w-10 text-right" },
    ...layers.map((name, i): Column<Row> => ({ id: `geo${i}`, header: name, cell: (r) => (i === layers.length - 1 ? <span className="font-medium text-ink">{r.geo[i] || "—"}</span> : r.geo[i] || "—"), sortValue: (r) => r.geo[i] ?? "" })),
    count("outlets", "Outlets"),
    count("orderedOutlets", "Ordered Outlets"),
    amount("target", "Target"),
    amount("orderValue", "Order Value"),
    amount("delivery", "Delivery"),
    amount("returns", "Return"),
    amount("net", "Net Delivery", true),
    { id: "percent", header: "Achievement %", cell: (r) => <span className={r.percent !== null && r.percent >= 100 ? "font-medium text-success" : undefined}>{showPct(r.percent)}</span>, sortValue: (r) => r.percent ?? -1, className: num },
    amount("deviation", "Deviation"),
    amount("radt", "RADT"),
  ];
  const footer = (list: readonly Row[]) => {
    const sum = (k: keyof Row) => list.reduce((t, r) => t + (r[k] as number), 0);
    const t = sum("target");
    const n = sum("net");
    return {
      [layers.length ? `geo${layers.length - 1}` : "sl"]: <span className="block text-right font-semibold">Total</span>,
      outlets: sum("outlets").toLocaleString("en-IN"),
      orderedOutlets: sum("orderedOutlets").toLocaleString("en-IN"),
      target: money(t),
      orderValue: money(sum("orderValue")),
      delivery: money(sum("delivery")),
      returns: money(sum("returns")),
      net: money(n),
      percent: showPct(pctOf(n, t)),
      deviation: money(n - t),
      radt: money(sum("radt")),
    };
  };
  const excel = useListExport<Row>("sales-analytics", {
    title,
    headers: ["SL", ...layers, "Outlets", "Ordered Outlets", "Target", "Order Value", "Delivery", "Return", "Net Delivery", "Achievement %", "Deviation", "RADT"],
    row: (r, i) => [i + 1, ...r.geo, r.outlets, r.orderedOutlets, r.target, r.orderValue, r.delivery, r.returns, r.net, r.percent, r.deviation, r.radt],
  });
  const rows = data?.rows ?? [];

  return (
    <>
      <ReportFilters
        reportType={reportType}
        chips={[areaChip(territory, draft.area), ["Year", draft.year], ["Month", MONTHS[Number(draft.month) - 1]]]}
        onView={view}
        viewing={report.loading && !!applied}
        excel={canExport ? { exporting: excel.exporting, disabled: !rows.length, onClick: () => excel.download(rows) } : undefined}
        printable={!!rows.length}
      >
        <AreaFields territory={territory} officeId={officeId} value={draft.area} onChange={(area) => set({ area })} />
        <SelectField label="Year" required className="w-full" value={draft.year} error={error} onChange={(e) => set({ year: e.target.value })} options={YEARS.map((y) => ({ value: y, label: y }))} />
        <SelectField label="Month" required className="w-full" value={draft.month} onChange={(e) => set({ month: e.target.value })} options={MONTHS.map((m, i) => ({ value: String(i + 1), label: m }))} />
      </ReportFilters>

      {!applied ? (
        <EmptyState title="Pick a month">Narrow it by area if you like, then View.</EmptyState>
      ) : report.error ? (
        <ErrorState message={report.error.message} onRetry={report.reload} />
      ) : !data ? (
        <LoadingState />
      ) : (
        <Card>
          <div className="flex flex-col gap-2 p-4">
            <h2 className="text-sm font-semibold text-ink">{title}</h2>
            <p className="text-xs text-ink-muted">
              Target: Route Wise Value targets (Target Setup). Outlets: active, approved outlets on the route or its markets. Net Delivery = deliveries − posted returns (after discounts) is the achievement. Working days {data.dwd} of {data.twd} done (Calendar Setup); RADT = target still to reach ÷ working days left.
            </p>
            <DataTable sheet rows={rows} columns={columns} getRowId={(r) => r.routeId} getRowLabel={(r) => r.geo[r.geo.length - 1] ?? ""} emptyState={<EmptyState title="No Data Found">No route in this area.</EmptyState>} footer={footer} />
          </div>
        </Card>
      )}
    </>
  );
}
