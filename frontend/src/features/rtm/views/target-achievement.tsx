"use client";

import { useState, type ReactNode } from "react";
import { DataTable, type Column } from "@/components/ui/data-table";
import { SelectField } from "@/components/ui/form-field";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { useResource } from "@/hooks/use-resource";
import { money, qty, rtmApi } from "../services/rtm.api";
import { options } from "../components/kit";
import { EMPTY_TERRITORY, OutletPicker, useListExport, type TerritoryValue } from "../components/sales-filters";
import { AreaFields, CheckFilter, MONTHS, ReportFilters, THIS_MONTH, THIS_YEAR, YEARS, areaChip, pctOf, showPct, type TerritoryState } from "../components/report-shell";

/**
 * Employee Target VS Achievement and Distributor Target VS Achievement (as on Managerium's
 * RTM Sales Reports): National › … › Market (optional), Year and Month (required), Employee
 * or Distributor (optional) and Quantity Wise. Value: one row per employee / distributor
 * with target, achievement, %, deviation and RADT; Quantity Wise: one row per item.
 */

type Basis = "EMPLOYEE" | "DISTRIBUTOR";
interface ValueRow { id: string; code: string; name: string; extra: string | null; target: number; achievement: number; percent: number | null; deviation: number; radt: number }
interface QtyRow { key: string; id: string; code: string; name: string; extra: string | null; itemCode: string; itemName: string; uom: string; targetQty: number; achievedQty: number; percent: number | null; deviationQty: number }
interface Report { month: string; quantityWise: boolean; twd: number; dwd: number; values: ValueRow[]; quantities: QtyRow[] }
interface Distributors { distributors: { id: string; code: string; name: string }[] }

interface Draft { area: TerritoryValue; year: string; month: string; personId: string; quantityWise: boolean }
type Query = { officeId: string; basis: Basis; year: string; month: string; employeeId: string; distributorId: string; quantityWise: string; aboveId: string; basePointId: string; routeId: string; marketId: string };

const LABEL = { EMPLOYEE: { report: "Employee Target VS Achievement", person: "Employee", people: "employee" }, DISTRIBUTOR: { report: "Distributor Target VS Achievement", person: "Distributor", people: "distributor" } } as const;
const num = "text-right tabular-nums whitespace-nowrap";

export function TargetAchievementReport({ basis, officeId, reportType, territory, canExport }: { basis: Basis; officeId: string; reportType: ReactNode; territory: TerritoryState; canExport: boolean }) {
  const label = LABEL[basis];
  const [draft, setDraft] = useState<Draft>({ area: EMPTY_TERRITORY, year: THIS_YEAR, month: THIS_MONTH, personId: "", quantityWise: false });
  const [applied, setApplied] = useState<Query | null>(null);
  const [error, setError] = useState<string>();
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  const lists = useResource(basis === "DISTRIBUTOR" && officeId ? `rtm-sales-report-options-${officeId}` : null, () => rtmApi.get<Distributors>("sales-analytics/options", { officeId }));
  // Employees: the field sales force (placed on a Base Point, Route or Market).
  const field = new Set([...(territory.data?.basePoints ?? []), ...(territory.data?.routes ?? []), ...(territory.data?.markets ?? [])].map((n) => n.id));
  const employees = (territory.data?.salesForce ?? []).filter((s) => s.nodeIds.some((id) => field.has(id)));
  const people = basis === "EMPLOYEE" ? employees : (lists.data?.distributors ?? []);

  const report = useResource(applied ? `rtm-target-achievement-${JSON.stringify(applied)}` : null, () => rtmApi.get<Report>("sales-analytics/target-achievement", applied!));
  const view = () => {
    const bad = !officeId ? "Select the office." : !draft.year || !draft.month ? "Pick the year and month." : undefined;
    setError(bad);
    if (bad) return;
    const a = draft.area;
    const q: Query = {
      officeId,
      basis,
      year: draft.year,
      month: draft.month,
      employeeId: basis === "EMPLOYEE" ? draft.personId : "",
      distributorId: basis === "DISTRIBUTOR" ? draft.personId : "",
      quantityWise: String(draft.quantityWise),
      aboveId: a.aboveId ?? "",
      basePointId: a.basePointId,
      routeId: a.routeId,
      marketId: a.marketId,
    };
    if (JSON.stringify(q) === JSON.stringify(applied)) report.reload();
    else setApplied(q);
  };

  const data = report.data;
  const title = applied ? `${label.report} ${MONTHS[Number(applied.month) - 1]} ${applied.year}${data?.quantityWise ? " (Quantity Wise)" : ""}` : label.report;
  const personCols = (extraHeader: string) => [
    { id: "code", header: basis === "EMPLOYEE" ? "Enroll No" : "Code", cell: (r: ValueRow | QtyRow) => <span className="font-mono text-xs">{r.code}</span>, sortValue: (r: ValueRow | QtyRow) => r.code },
    { id: "name", header: label.person, cell: (r: ValueRow | QtyRow) => <span className="font-medium text-ink">{r.name}</span>, sortValue: (r: ValueRow | QtyRow) => r.name },
    { id: "extra", header: extraHeader, cell: (r: ValueRow | QtyRow) => r.extra ?? "—", sortValue: (r: ValueRow | QtyRow) => r.extra ?? "" },
  ];
  const extraHeader = basis === "EMPLOYEE" ? "Designation" : "Customer Group";
  const sl = { id: "sl", header: "SL", cell: (_r: unknown, i: number) => <span className="tabular-nums">{i + 1}</span>, className: "w-10 text-right" };
  const percentCell = (v: number | null) => <span className={v !== null && v >= 100 ? "font-medium text-success" : undefined}>{showPct(v)}</span>;

  const valueColumns: Column<ValueRow>[] = [
    sl,
    ...personCols(extraHeader),
    { id: "target", header: "Target", cell: (r) => money(r.target), sortValue: (r) => r.target, className: num },
    { id: "achievement", header: "Achievement", cell: (r) => <span className="font-medium text-ink">{money(r.achievement)}</span>, sortValue: (r) => r.achievement, className: num },
    { id: "percent", header: "Achievement %", cell: (r) => percentCell(r.percent), sortValue: (r) => r.percent ?? -1, className: num },
    { id: "deviation", header: "Deviation", cell: (r) => <span className={r.deviation < 0 ? "text-danger" : undefined}>{money(r.deviation)}</span>, sortValue: (r) => r.deviation, className: num },
    { id: "radt", header: "RADT", cell: (r) => money(r.radt), sortValue: (r) => r.radt, className: num },
  ];
  const qtyColumns: Column<QtyRow>[] = [
    sl,
    ...personCols(extraHeader),
    { id: "itemCode", header: "Item Code", cell: (r) => <span className="font-mono text-xs">{r.itemCode}</span>, sortValue: (r) => r.itemCode },
    { id: "itemName", header: "Item Name", cell: (r) => r.itemName, sortValue: (r) => r.itemName },
    { id: "uom", header: "UoM", cell: (r) => r.uom },
    { id: "targetQty", header: "Target Qty", cell: (r) => qty(r.targetQty), sortValue: (r) => r.targetQty, className: num },
    { id: "achievedQty", header: "Achievement Qty", cell: (r) => <span className="font-medium text-ink">{qty(r.achievedQty)}</span>, sortValue: (r) => r.achievedQty, className: num },
    { id: "percent", header: "Achievement %", cell: (r) => percentCell(r.percent), sortValue: (r) => r.percent ?? -1, className: num },
    { id: "deviationQty", header: "Deviation Qty", cell: (r) => <span className={r.deviationQty < 0 ? "text-danger" : undefined}>{qty(r.deviationQty)}</span>, sortValue: (r) => r.deviationQty, className: num },
  ];
  const valueFooter = (list: readonly ValueRow[]) => {
    const t = list.reduce((s, r) => s + r.target, 0);
    const a = list.reduce((s, r) => s + r.achievement, 0);
    return { extra: <span className="block text-right font-semibold">Total</span>, target: money(t), achievement: money(a), percent: showPct(pctOf(a, t)), deviation: money(a - t), radt: money(list.reduce((s, r) => s + r.radt, 0)) };
  };

  const valueExcel = useListExport<ValueRow>("sales-analytics", {
    title,
    headers: ["SL", basis === "EMPLOYEE" ? "Enroll No" : "Code", label.person, extraHeader, "Target", "Achievement", "Achievement %", "Deviation", "RADT"],
    row: (r, i) => [i + 1, r.code, r.name, r.extra, r.target, r.achievement, r.percent, r.deviation, r.radt],
  });
  const qtyExcel = useListExport<QtyRow>("sales-analytics", {
    title,
    headers: ["SL", basis === "EMPLOYEE" ? "Enroll No" : "Code", label.person, extraHeader, "Item Code", "Item Name", "UoM", "Target Qty", "Achievement Qty", "Achievement %", "Deviation Qty"],
    row: (r, i) => [i + 1, r.code, r.name, r.extra, r.itemCode, r.itemName, r.uom, r.targetQty, r.achievedQty, r.percent, r.deviationQty],
  });
  const rowsCount = data ? (data.quantityWise ? data.quantities.length : data.values.length) : 0;
  const excel = data?.quantityWise ? { ...qtyExcel, download: () => qtyExcel.download(data.quantities) } : { ...valueExcel, download: () => valueExcel.download(data?.values ?? []) };

  const picked = people.find((p) => p.id === draft.personId);
  return (
    <>
      <ReportFilters
        reportType={reportType}
        chips={[areaChip(territory, draft.area), ["Year", draft.year], ["Month", MONTHS[Number(draft.month) - 1]], [label.person, picked?.name], ["Quantity Wise", draft.quantityWise && "Yes"]]}
        onView={view}
        viewing={report.loading && !!applied}
        excel={canExport ? { exporting: excel.exporting, disabled: !rowsCount, onClick: excel.download } : undefined}
        printable={!!rowsCount}
      >
        <AreaFields territory={territory} officeId={officeId} value={draft.area} onChange={(area) => set({ area })} />
        <SelectField label="Year" required className="w-full" value={draft.year} error={error} onChange={(e) => set({ year: e.target.value })} options={YEARS.map((y) => ({ value: y, label: y }))} />
        <SelectField label="Month" required className="w-full" value={draft.month} onChange={(e) => set({ month: e.target.value })} options={MONTHS.map((m, i) => ({ value: String(i + 1), label: m }))} />
        {basis === "EMPLOYEE" ? (
          <OutletPicker label="Employee" className="w-full" noun="employee" allLabel="Select Employee" searchPlaceholder="Search name or enroll no…" value={draft.personId} onChange={(personId) => set({ personId })} outlets={employees} loading={!territory.data} />
        ) : (
          <SelectField label="Distributor" className="w-full" value={draft.personId} disabled={!lists.data} onChange={(e) => set({ personId: e.target.value })} options={options(lists.data?.distributors, (d) => `${d.name} (${d.code})`, (d) => d.id, "Select Distributor")} />
        )}
        <CheckFilter label="Quantity Wise" checked={draft.quantityWise} onChange={(quantityWise) => set({ quantityWise })} />
      </ReportFilters>

      {!applied ? (
        <EmptyState title="Pick a month">Narrow it by area or {label.people} if you like, then View.</EmptyState>
      ) : report.error ? (
        <ErrorState message={report.error.message} onRetry={report.reload} />
      ) : !data ? (
        <LoadingState />
      ) : (
        <Card>
          <div className="flex flex-col gap-2 p-4">
            <h2 className="text-sm font-semibold text-ink">{title}</h2>
            <p className="text-xs text-ink-muted">
              {data.quantityWise
                ? `Target: ${basis === "EMPLOYEE" ? "Employee" : "Distributor"} Wise Quantity targets (Target Setup). Achievement: paid quantity delivered less returns (free goods left out).`
                : `Target: ${basis === "EMPLOYEE" ? "Employee" : "Distributor"} Wise Value targets (Target Setup). Achievement: net sales (deliveries − returns). Working days ${data.dwd} of ${data.twd} done (Calendar Setup); RADT = target still to reach ÷ working days left.`}
              {basis === "EMPLOYEE" ? " Sales force placed on a Base Point, Route or Market." : " Distributors serving the area; their sales to its outlets."}
            </p>
            {data.quantityWise ? (
              <DataTable sheet rows={data.quantities} columns={qtyColumns} getRowId={(r) => r.key} getRowLabel={(r) => `${r.name} · ${r.itemName}`} emptyState={<EmptyState title="No Data Found">No quantity target or sale this month.</EmptyState>} />
            ) : (
              <DataTable sheet rows={data.values} columns={valueColumns} getRowId={(r) => r.id} getRowLabel={(r) => r.name} emptyState={<EmptyState title="No Data Found">No {label.people} in this area.</EmptyState>} footer={valueFooter} />
            )}
          </div>
        </Card>
      )}
    </>
  );
}
