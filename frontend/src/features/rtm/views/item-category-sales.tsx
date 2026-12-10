"use client";

import { useState, type ReactNode } from "react";
import { DataTable, type Column } from "@/components/ui/data-table";
import { SelectField, TextField } from "@/components/ui/form-field";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { useResource } from "@/hooks/use-resource";
import { money, qty, rtmApi, today } from "../services/rtm.api";
import { options } from "../components/kit";
import { EMPTY_TERRITORY, useListExport, type TerritoryValue } from "../components/sales-filters";
import { AreaFields, ReportFilters, areaChip, dmy, type TerritoryState } from "../components/report-shell";

/**
 * Item Category Wise Sales (as on Managerium's RTM Sales Reports): Office, From – To,
 * Customer Group, Item Category and National › … › Market. Items grouped by category with
 * Qty, Alt. Qty, Sales Amount, Return Qty, Return Amount and Net Sale, and a Grand Total.
 */

interface Row { itemId: string; category: string; itemCode: string; itemName: string; uom: string; altUom: string | null; qty: number; altQty: number | null; sales: number; returnQty: number; returns: number; net: number }
interface Category { id: string; name: string; level: number; parentId: string | null }
interface ReportOptions { customerGroups: { id: string; name: string }[]; categories: Category[] }
interface Draft { from: string; to: string; customerGroupId: string; categoryId: string; area: TerritoryValue }
type Query = { officeId: string; from: string; to: string; customerGroupId: string; categoryId: string; aboveId: string; basePointId: string; routeId: string; marketId: string };

const num = "text-right tabular-nums whitespace-nowrap";

/** Categories parent first, children under them, indented by depth. */
function categoryTree(list: Category[] | undefined) {
  const all = list ?? [];
  const ids = new Set(all.map((c) => c.id));
  const out: { id: string; label: string }[] = [];
  const walk = (parentId: string | null, depth: number) => {
    for (const c of all.filter((x) => (parentId ? x.parentId === parentId : !x.parentId || !ids.has(x.parentId)))) {
      out.push({ id: c.id, label: `${"   ".repeat(depth)}${c.name}` });
      walk(c.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export function ItemCategorySalesReport({ officeId, offices, onOffice, reportType, territory, canExport }: {
  officeId: string;
  offices: { id: string; name: string }[] | undefined;
  onOffice: (id: string) => void;
  reportType: ReactNode;
  territory: TerritoryState;
  canExport: boolean;
}) {
  const [draft, setDraft] = useState<Draft>(() => ({ from: `${today().slice(0, 7)}-01`, to: today(), customerGroupId: "", categoryId: "", area: EMPTY_TERRITORY }));
  const [applied, setApplied] = useState<Query | null>(null);
  const [error, setError] = useState<{ office?: string; to?: string }>({});
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  const lists = useResource(officeId ? `rtm-sales-report-options-${officeId}` : null, () => rtmApi.get<ReportOptions>("sales-analytics/options", { officeId }));
  const report = useResource(applied ? `rtm-item-category-sales-${JSON.stringify(applied)}` : null, () => rtmApi.get<Row[]>("sales-analytics/item-category-sales", applied!));
  const categories = categoryTree(lists.data?.categories);
  const view = () => {
    const next = {
      office: officeId ? undefined : "Select the office.",
      to: !draft.from || !draft.to ? "Pick the From and To Date." : draft.from > draft.to ? "To Date must be on or after From Date." : undefined,
    };
    setError(next);
    if (next.office || next.to) return;
    const a = draft.area;
    const q: Query = { officeId, from: draft.from, to: draft.to, customerGroupId: draft.customerGroupId, categoryId: draft.categoryId, aboveId: a.aboveId ?? "", basePointId: a.basePointId, routeId: a.routeId, marketId: a.marketId };
    if (JSON.stringify(q) === JSON.stringify(applied)) report.reload();
    else setApplied(q);
  };

  const rows = report.data ?? [];
  const title = applied ? `Item Category Wise Sales ${dmy(applied.from)} to ${dmy(applied.to)}` : "Item Category Wise Sales";
  const quantity = (id: "qty" | "returnQty", header: string): Column<Row> => ({ id, header, cell: (r) => qty(r[id]), sortValue: (r) => r[id], className: num });
  const amount = (id: "sales" | "returns", header: string): Column<Row> => ({ id, header, cell: (r) => money(r[id]), sortValue: (r) => r[id], className: num });
  const columns: Column<Row>[] = [
    { id: "sl", header: "SL", cell: (_r, i) => <span className="tabular-nums">{i + 1}</span>, className: "w-10 text-right" },
    { id: "category", header: "Item Category", cell: (r) => r.category, sortValue: (r) => r.category },
    { id: "itemCode", header: "Item Code", cell: (r) => <span className="font-mono text-xs">{r.itemCode}</span>, sortValue: (r) => r.itemCode },
    { id: "itemName", header: "Item Name", cell: (r) => <span className="font-medium text-ink">{r.itemName}</span>, sortValue: (r) => r.itemName },
    { id: "qty", header: "Qty", cell: (r) => `${qty(r.qty)} ${r.uom}`, sortValue: (r) => r.qty, className: num },
    { id: "altQty", header: "Alt. Qty", cell: (r) => (r.altQty === null ? "—" : `${qty(r.altQty)} ${r.altUom}`), sortValue: (r) => r.altQty ?? -1, className: num },
    amount("sales", "Sales Amount"),
    quantity("returnQty", "Return Qty"),
    amount("returns", "Return Amount"),
    { id: "net", header: "Net Sale", cell: (r) => <span className="font-medium text-ink">{money(r.net)}</span>, sortValue: (r) => r.net, className: num },
  ];
  const footer = (list: readonly Row[]) => {
    const sum = (k: "qty" | "sales" | "returnQty" | "returns" | "net") => list.reduce((t, r) => t + r[k], 0);
    return { itemName: <span className="block text-right font-semibold">Grand Total</span>, qty: qty(sum("qty")), sales: money(sum("sales")), returnQty: qty(sum("returnQty")), returns: money(sum("returns")), net: money(sum("net")) };
  };
  const excel = useListExport<Row>("sales-analytics", {
    title,
    headers: ["SL", "Item Category", "Item Code", "Item Name", "UoM", "Qty", "Alt. UoM", "Alt. Qty", "Sales Amount", "Return Qty", "Return Amount", "Net Sale"],
    row: (r, i) => [i + 1, r.category, r.itemCode, r.itemName, r.uom, r.qty, r.altUom, r.altQty, r.sales, r.returnQty, r.returns, r.net],
  });

  return (
    <>
      <ReportFilters
        reportType={reportType}
        chips={[
          ["Office", offices?.find((o) => o.id === officeId)?.name],
          ["From Date", draft.from && dmy(draft.from)],
          ["To Date", draft.to && dmy(draft.to)],
          ["Customer Group", lists.data?.customerGroups.find((g) => g.id === draft.customerGroupId)?.name],
          ["Item Category", lists.data?.categories.find((c) => c.id === draft.categoryId)?.name],
          areaChip(territory, draft.area),
        ]}
        onView={view}
        viewing={report.loading && !!applied}
        excel={canExport ? { exporting: excel.exporting, disabled: !rows.length, onClick: () => excel.download(rows) } : undefined}
        printable={!!rows.length}
      >
        <SelectField label="Office" required className="w-full" value={officeId} error={error.office} disabled={!offices} onChange={(e) => onOffice(e.target.value)} options={options(offices, (o) => o.name, (o) => o.id, "Select Office")} />
        <TextField label="From Date" type="date" required className="w-full" value={draft.from} max={draft.to || undefined} onChange={(e) => set({ from: e.target.value })} />
        <TextField label="To Date" type="date" required className="w-full" value={draft.to} min={draft.from || undefined} error={error.to} onChange={(e) => set({ to: e.target.value })} />
        <SelectField label="Customer Group" className="w-full" value={draft.customerGroupId} disabled={!lists.data} onChange={(e) => set({ customerGroupId: e.target.value })} options={options(lists.data?.customerGroups, (g) => g.name, (g) => g.id, "Select Customer Group")} />
        <SelectField label="Item Category" className="w-full" value={draft.categoryId} disabled={!lists.data} onChange={(e) => set({ categoryId: e.target.value })} options={options(categories, (c) => c.label, (c) => c.id, "Select Item Category")} />
        <AreaFields territory={territory} officeId={officeId} value={draft.area} onChange={(area) => set({ area })} />
      </ReportFilters>

      {!applied ? (
        <EmptyState title="Pick a period">Narrow it by customer group, item category or area if you like, then View.</EmptyState>
      ) : report.error ? (
        <ErrorState message={report.error.message} onRetry={report.reload} />
      ) : !report.data ? (
        <LoadingState />
      ) : (
        <Card>
          <div className="flex flex-col gap-2 p-4">
            <h2 className="text-sm font-semibold text-ink">{title}</h2>
            <p className="text-xs text-ink-muted">Secondary sales: paid lines of the period&apos;s deliveries to outlets (free goods left out), values after discounts, less posted returns. A category includes its sub-categories.</p>
            <DataTable sheet rows={rows} columns={columns} getRowId={(r) => r.itemId} getRowLabel={(r) => r.itemName} emptyState={<EmptyState title="No Data Found">No sale in this period.</EmptyState>} footer={footer} />
          </div>
        </Card>
      )}
    </>
  );
}
