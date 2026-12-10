"use client";

import { useState, type ReactNode } from "react";
import { DataTable, type Column } from "@/components/ui/data-table";
import { SelectField, TextField } from "@/components/ui/form-field";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { useResource } from "@/hooks/use-resource";
import { money, qty, rtmApi, today } from "../services/rtm.api";
import { options } from "../components/kit";
import { EMPTY_TERRITORY, OutletPicker, useListExport, type TerritoryValue } from "../components/sales-filters";
import { AreaFields, CheckFilter, MONTHS, ReportFilters, THIS_MONTH, THIS_YEAR, YEARS, areaChip, dmy, monthEnd, monthStart, type TerritoryState } from "../components/report-shell";

/**
 * Item Wise Order & Delivery Report (as on Managerium's RTM Sales Reports): National › … ›
 * Market, Distributor and Item (all optional), Year / Month (fills From – To), From – To,
 * and Distributor Wise / Outlet Wise to split each item by distributor and / or outlet.
 */

interface Row {
  key: string;
  itemCode: string;
  itemName: string;
  uom: string;
  distributor: string | null;
  outletCode: string | null;
  outlet: string | null;
  orderQty: number;
  freeQty: number;
  orderValue: number;
  pendingQty: number;
  deliveryQty: number;
  deliveryValue: number;
  returnQty: number;
  returnValue: number;
  netQty: number;
  netValue: number;
}
interface ReportOptions {
  distributors: { id: string; code: string; name: string }[];
  items: { id: string; code: string; name: string; uom: string }[];
}
interface Draft { area: TerritoryValue; distributorId: string; itemId: string; year: string; month: string; from: string; to: string; distributorWise: boolean; outletWise: boolean }
type Query = { officeId: string; from: string; to: string; itemId: string; distributorId: string; distributorWise: string; outletWise: string; aboveId: string; basePointId: string; routeId: string; marketId: string };
type QtyKey = "orderQty" | "freeQty" | "pendingQty" | "deliveryQty" | "returnQty" | "netQty";
type MoneyKey = "orderValue" | "deliveryValue" | "returnValue" | "netValue";

const num = "text-right tabular-nums whitespace-nowrap";

export function ItemOrderDeliveryReport({ officeId, reportType, territory, canExport }: { officeId: string; reportType: ReactNode; territory: TerritoryState; canExport: boolean }) {
  const [draft, setDraft] = useState<Draft>(() => ({ area: EMPTY_TERRITORY, distributorId: "", itemId: "", year: THIS_YEAR, month: THIS_MONTH, from: `${today().slice(0, 7)}-01`, to: today(), distributorWise: false, outletWise: false }));
  const [applied, setApplied] = useState<Query | null>(null);
  const [error, setError] = useState<string>();
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const setPeriod = (year: string, month: string) => set({ year, month, from: monthStart(Number(year), Number(month)), to: monthEnd(Number(year), Number(month)) });

  const lists = useResource(officeId ? `rtm-sales-report-options-${officeId}` : null, () => rtmApi.get<ReportOptions>("sales-analytics/options", { officeId }));
  const report = useResource(applied ? `rtm-item-order-delivery-${JSON.stringify(applied)}` : null, () => rtmApi.get<Row[]>("sales-analytics/item-order-delivery", applied!));
  const view = () => {
    const bad = !officeId ? "Select the office." : !draft.from || !draft.to ? "Pick the From and To Date." : draft.from > draft.to ? "To Date must be on or after From Date." : undefined;
    setError(bad);
    if (bad) return;
    const a = draft.area;
    const q: Query = {
      officeId,
      from: draft.from,
      to: draft.to,
      itemId: draft.itemId,
      distributorId: draft.distributorId,
      distributorWise: String(draft.distributorWise),
      outletWise: String(draft.outletWise),
      aboveId: a.aboveId ?? "",
      basePointId: a.basePointId,
      routeId: a.routeId,
      marketId: a.marketId,
    };
    if (JSON.stringify(q) === JSON.stringify(applied)) report.reload();
    else setApplied(q);
  };

  const rows = report.data ?? [];
  const byDistributor = applied?.distributorWise === "true" || applied?.outletWise === "true";
  const byOutlet = applied?.outletWise === "true";
  const title = applied ? `Item Wise Order & Delivery Report ${dmy(applied.from)} to ${dmy(applied.to)}` : "Item Wise Order & Delivery Report";
  const quantity = (id: QtyKey, header: string): Column<Row> => ({ id, header, cell: (r) => qty(r[id]), sortValue: (r) => r[id], className: num });
  const amount = (id: MoneyKey, header: string): Column<Row> => ({ id, header, cell: (r) => money(r[id]), sortValue: (r) => r[id], className: num });
  const columns: Column<Row>[] = [
    { id: "sl", header: "SL", cell: (_r, i) => <span className="tabular-nums">{i + 1}</span>, className: "w-10 text-right" },
    { id: "itemCode", header: "Item Code", cell: (r) => <span className="font-mono text-xs">{r.itemCode}</span>, sortValue: (r) => r.itemCode },
    { id: "itemName", header: "Item Name", cell: (r) => <span className="font-medium text-ink">{r.itemName}</span>, sortValue: (r) => r.itemName },
    { id: "uom", header: "UoM", cell: (r) => r.uom },
    ...(byDistributor ? [{ id: "distributor", header: "Distributor", cell: (r: Row) => r.distributor ?? "—", sortValue: (r: Row) => r.distributor ?? "" }] : []),
    ...(byOutlet
      ? [
          { id: "outletCode", header: "Outlet Code", cell: (r: Row) => <span className="font-mono text-xs">{r.outletCode}</span>, sortValue: (r: Row) => r.outletCode ?? "" },
          { id: "outlet", header: "Outlet Name", cell: (r: Row) => r.outlet ?? "—", sortValue: (r: Row) => r.outlet ?? "" },
        ]
      : []),
    quantity("orderQty", "Order Qty"),
    quantity("freeQty", "Free Qty"),
    amount("orderValue", "Order Value"),
    quantity("pendingQty", "Pending Qty"),
    quantity("deliveryQty", "Delivery Qty"),
    amount("deliveryValue", "Delivery Value"),
    quantity("returnQty", "Return Qty"),
    amount("returnValue", "Return Value"),
    quantity("netQty", "Net Qty"),
    { id: "netValue", header: "Net Value", cell: (r) => <span className="font-medium text-ink">{money(r.netValue)}</span>, sortValue: (r) => r.netValue, className: num },
  ];
  const lastText = byOutlet ? "outlet" : byDistributor ? "distributor" : "uom";
  // Only values add up across items; quantities of different items do not.
  const footer = (list: readonly Row[]) => ({
    [lastText]: <span className="block text-right font-semibold">Total</span>,
    ...Object.fromEntries((["orderValue", "deliveryValue", "returnValue", "netValue"] as const).map((k) => [k, money(list.reduce((t, r) => t + r[k], 0))])),
  });
  const excel = useListExport<Row>("sales-analytics", {
    title,
    headers: ["SL", "Item Code", "Item Name", "UoM", ...(byDistributor ? ["Distributor"] : []), ...(byOutlet ? ["Outlet Code", "Outlet Name"] : []), "Order Qty", "Free Qty", "Order Value", "Pending Qty", "Delivery Qty", "Delivery Value", "Return Qty", "Return Value", "Net Qty", "Net Value"],
    row: (r, i) => [i + 1, r.itemCode, r.itemName, r.uom, ...(byDistributor ? [r.distributor] : []), ...(byOutlet ? [r.outletCode, r.outlet] : []), r.orderQty, r.freeQty, r.orderValue, r.pendingQty, r.deliveryQty, r.deliveryValue, r.returnQty, r.returnValue, r.netQty, r.netValue],
  });

  return (
    <>
      <ReportFilters
        reportType={reportType}
        chips={[
          areaChip(territory, draft.area),
          ["Distributor", lists.data?.distributors.find((d) => d.id === draft.distributorId)?.name],
          ["Item", lists.data?.items.find((i) => i.id === draft.itemId)?.name],
          ["Year", draft.year],
          ["Month", MONTHS[Number(draft.month) - 1]],
          ["From Date", draft.from && dmy(draft.from)],
          ["To Date", draft.to && dmy(draft.to)],
          ["Distributor Wise", draft.distributorWise && "Yes"],
          ["Outlet Wise", draft.outletWise && "Yes"],
        ]}
        onView={view}
        viewing={report.loading && !!applied}
        excel={canExport ? { exporting: excel.exporting, disabled: !rows.length, onClick: () => excel.download(rows) } : undefined}
        printable={!!rows.length}
      >
        <AreaFields territory={territory} officeId={officeId} value={draft.area} onChange={(area) => set({ area })} />
        <SelectField label="Distributor" className="w-full" value={draft.distributorId} disabled={!lists.data} onChange={(e) => set({ distributorId: e.target.value })} options={options(lists.data?.distributors, (d) => `${d.name} (${d.code})`, (d) => d.id, "Select Distributor")} />
        <OutletPicker label="Item" className="w-full" noun="item" minChars={3} allLabel="Select/Search Item (min 3 letters)" searchPlaceholder="Search item name or code…" value={draft.itemId} onChange={(itemId) => set({ itemId })} outlets={lists.data?.items} loading={lists.loading && !lists.data} />
        <SelectField label="Year" className="w-full" value={draft.year} onChange={(e) => setPeriod(e.target.value, draft.month)} options={YEARS.map((y) => ({ value: y, label: y }))} />
        <SelectField label="Month" className="w-full" value={draft.month} onChange={(e) => setPeriod(draft.year, e.target.value)} options={MONTHS.map((m, i) => ({ value: String(i + 1), label: m }))} />
        <TextField label="From Date" type="date" required className="w-full" value={draft.from} max={draft.to || undefined} onChange={(e) => set({ from: e.target.value })} />
        <TextField label="To Date" type="date" required className="w-full" value={draft.to} min={draft.from || undefined} error={error} onChange={(e) => set({ to: e.target.value })} />
        <CheckFilter label="Distributor Wise" checked={draft.distributorWise} onChange={(distributorWise) => set({ distributorWise })} />
        <CheckFilter label="Outlet Wise" checked={draft.outletWise} onChange={(outletWise) => set({ outletWise })} />
      </ReportFilters>

      {!applied ? (
        <EmptyState title="Pick a period">Narrow it by area, distributor or item if you like, then View.</EmptyState>
      ) : report.error ? (
        <ErrorState message={report.error.message} onRetry={report.reload} />
      ) : !report.data ? (
        <LoadingState />
      ) : (
        <Card>
          <div className="flex flex-col gap-2 p-4">
            <h2 className="text-sm font-semibold text-ink">{title}</h2>
            <p className="text-xs text-ink-muted">
              Order: paid lines of the period&apos;s retail orders (Free Qty: offer goods; Pending: not yet delivered). Delivery and Return: the period&apos;s deliveries and posted returns, values after discounts. Net = Delivery − Return.
            </p>
            <DataTable sheet rows={rows} columns={columns} getRowId={(r) => r.key} getRowLabel={(r) => r.itemName} emptyState={<EmptyState title="No Data Found">No order or delivery in this period.</EmptyState>} footer={footer} />
          </div>
        </Card>
      )}
    </>
  );
}
