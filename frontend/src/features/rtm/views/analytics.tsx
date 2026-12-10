"use client";

import { ChevronDown, ChevronUp, FileSpreadsheet, Printer, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { SelectField, TextField } from "@/components/ui/form-field";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { useResource } from "@/hooks/use-resource";
import { apiRequest } from "@/lib/api/client";
import { useFeaturePermissions } from "@/lib/permissions/useFeaturePermissions";
import { rtmPaths } from "../paths";
import { salesAnalytics } from "../navigation";
import { money, qty, rtmApi, today, type TerritoryFilters } from "../services/rtm.api";
import { rtmOfficeId } from "../services/rtm-office";
import { RtmPage, options } from "../components/kit";
import { EMPTY_TERRITORY, OutletPicker, TerritoryFields, nodeOf, useListExport, type TerritoryValue } from "../components/sales-filters";
import { ChannelOrderDeliveryReport } from "./channel-order-delivery";
import { DateWiseSalesReport } from "./date-wise-sales";
import { DeliveryReport } from "./delivery-report";
import { ItemTargetReport } from "./item-target";
import { PrimarySecondaryReport } from "./primary-secondary";
import { RtmSummaryReport } from "./rtm-summary";
import { SrMonthlyReport } from "./sr-monthly";
import { SrPerformanceReport } from "./sr-performance";
import { GeoSalesReport } from "./geo-sales";
import { ItemOrderDeliveryReport } from "./item-order-delivery";
import { RouteTargetDeliveryReport } from "./route-target-delivery";
import { TargetAchievementReport } from "./target-achievement";
import { DivisionWiseReport } from "./division-wise";
import { ItemCategorySalesReport } from "./item-category-sales";
import { ItemOrderStatusReport } from "./item-order-status";
import { RankingReport } from "./ranking";
import { RouteCollectionReport } from "./route-collection";

/**
 * RTM Sales Reports (as on Managerium's RTM Sales Analytics): the Report Type on top,
 * a "Filter By" line with what is picked (it also folds the filters away), then Office,
 * Year / Month (fill From – To with that month), From – To, Customer Group and
 * Customer Name (the distributor), Item, and National › Region › Territory › Base
 * Point from Sales Setup. View, Excel and Print/PDF sit under the filters.
 */

const REPORT_TYPES = [
  { value: "CHANNEL_ORDER_DELIVERY", label: "Channel Wise Order Vs Delivery Report" },
  { value: "DATE_WISE", label: "Date Wise Sales Report" },
  { value: "DELIVERY_REPORT", label: "Delivery Report" },
  { value: "DISTRIBUTOR_STOCK", label: "Distributor Stock Report" },
  { value: "DISTRIBUTOR_TARGET", label: "Distributor Target VS Achievement" },
  { value: "DISTRIBUTOR", label: "Distributor Wise Sales" },
  { value: "DIVISION_WISE", label: "Division Wise Report" },
  { value: "EMPLOYEE_TARGET", label: "Employee Target VS Achievement" },
  { value: "GEO", label: "GEO Achievement" },
  { value: "GEO_SALES", label: "GEO Sales Report" },
  { value: "ITEM_CATEGORY_SALES", label: "Item Category Wise Sales" },
  { value: "ITEM_ORDER_DELIVERY", label: "Item Wise Order & Delivery Report" },
  { value: "ITEM_ORDER_STATUS", label: "Item Wise Order Status Report" },
  { value: "ITEM", label: "Item Wise Sales" },
  { value: "ITEM_TARGET", label: "Item Wise Target & Achievement Report" },
  { value: "OUTLET_REPORT", label: "Outlet Report" },
  { value: "OUTLET", label: "Outlet Wise Sales" },
  { value: "PRIMARY_SECONDARY", label: "Primary Vs Secondary Report" },
  { value: "RANKING", label: "Ranking Report" },
  { value: "ROUTE_COLLECTION", label: "Route Wise Collection" },
  { value: "ROUTE_TARGET", label: "Route Wise Target & Delivery Report" },
  { value: "RTM_SUMMARY", label: "RTM Summary Report" },
  { value: "SR_PERFORMANCE", label: "SR Performance Daily Report" },
  { value: "SR_MONTHLY", label: "SR Performance Monthly Report" },
  { value: "SR", label: "SR Wise Sales" },
] as const;
type ReportType = (typeof REPORT_TYPES)[number]["value"];

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthEnd = (year: number, month: number) => `${year}-${String(month).padStart(2, "0")}-${String(new Date(Date.UTC(year, month, 0)).getUTCDate()).padStart(2, "0")}`;
const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

interface OfficeOption { id: string; name: string; businessUnit: string; isDefault: boolean }
interface ReportOptions {
  customerGroups: { id: string; name: string }[];
  distributors: { id: string; code: string; name: string; customerGroupId: string | null }[];
  items: { id: string; code: string; name: string; uom: string }[];
}
interface SalesRow {
  key: string; code: string; name: string; extra: string | null;
  salesQty: number; sales: number; returnQty: number; returns: number; netQty: number; net: number;
  collection: number; deliveries: number; outlets: number;
}
interface StockRow {
  distributorId: string; distributorCode: string; distributorName: string; itemId: string; itemCode: string; itemName: string; uom: string;
  opening: number; stock: number; adjustment: number; returned: number; secondarySales: number; secondaryReturn: number;
  transferIn: number; transferOut: number; balance: number; tpRate: number; stockValue: number;
}
interface GeoRow { routeId: string; geo: string[]; target: number; achievement: number; percent: number | null; deviation: number }
interface Report {
  reportType: ReportType;
  withCollection: boolean;
  rows: SalesRow[];
  stock: StockRow[];
  /** GEO Achievement: layer names (the GEO columns), rows per route, months whose targets count. */
  geo: { layers: string[]; rows: GeoRow[]; months: string[] };
}

/** One table row, whatever the report: the cells by column id. */
type Row = { key: string } & Record<string, string | number | null>;
type Kind = "text" | "code" | "money" | "qty" | "count" | "percent";
/** `total`: summed in the Total row (not rates, not distinct counts). */
interface Spec { id: string; header: string; kind: Kind; total?: boolean }

const money_ = (id: string, header: string): Spec => ({ id, header, kind: "money", total: true });
const qty_ = (id: string, header: string): Spec => ({ id, header, kind: "qty", total: true });

/** The columns of each report type (the table and the Excel file share them). */
function specsFor(type: ReportType, withCollection: boolean, geoLayers: string[] = []): Spec[] {
  const amounts = [money_("sales", "Sales"), money_("returns", "Returns"), money_("net", "Net Sales"), ...(withCollection ? [money_("collection", "Collection")] : [])];
  switch (type) {
    case "GEO_SALES":
    case "OUTLET_REPORT":
    case "DELIVERY_REPORT":
    case "DATE_WISE":
    case "ITEM_TARGET":
    case "SR_PERFORMANCE":
    case "SR_MONTHLY":
    case "RTM_SUMMARY":
    case "PRIMARY_SECONDARY":
    case "CHANNEL_ORDER_DELIVERY":
    case "EMPLOYEE_TARGET":
    case "DISTRIBUTOR_TARGET":
    case "ITEM_ORDER_DELIVERY":
    case "ROUTE_TARGET":
    case "DIVISION_WISE":
    case "ITEM_CATEGORY_SALES":
    case "ITEM_ORDER_STATUS":
    case "RANKING":
    case "ROUTE_COLLECTION":
      return []; // its own screen (./geo-sales)
    case "GEO":
      // One column per Sales Setup layer down to the Route (National, Region, Territory, Base Point, Route).
      return [
        ...geoLayers.map<Spec>((name, i) => ({ id: `geo${i}`, header: name, kind: "text" })),
        money_("target", "Target"),
        money_("achievement", "Achievement"),
        { id: "percent", header: "Achievement %", kind: "percent" },
        money_("deviation", "Deviation"),
      ];
    case "DISTRIBUTOR_STOCK":
      return [
        { id: "partner", header: "Partner Name", kind: "text" },
        { id: "itemName", header: "Item Name", kind: "text" },
        { id: "itemCode", header: "Item Code", kind: "code" },
        qty_("opening", "Opening Qty."),
        qty_("stock", "Stock Qty."),
        qty_("adjustment", "Stock Adj. Qty."),
        qty_("returned", "Return Qty."),
        qty_("secondarySales", "Secondary Sales Qty."),
        qty_("secondaryReturn", "Secondary Sales Return Qty."),
        qty_("transferIn", "Transfer In Qty."),
        qty_("transferOut", "Transfer Out Qty."),
        qty_("balance", "Balance Qty."),
        { id: "tpRate", header: "TP Rate", kind: "money" },
        money_("stockValue", "Stock Value"),
      ];
    case "ITEM":
      return [
        { id: "code", header: "Item Code", kind: "code" },
        { id: "name", header: "Item Name", kind: "text" },
        { id: "extra", header: "UoM", kind: "text" },
        qty_("salesQty", "Sales Qty"),
        money_("sales", "Sales Amount"),
        qty_("returnQty", "Return Qty"),
        money_("returns", "Return Amount"),
        qty_("netQty", "Net Qty"),
        money_("net", "Net Sales"),
        { id: "outlets", header: "Outlets", kind: "count" },
      ];
    case "OUTLET":
      return [
        { id: "code", header: "Outlet Code", kind: "code" },
        { id: "name", header: "Outlet Name", kind: "text" },
        { id: "extra", header: "Distributor", kind: "text" },
        { id: "deliveries", header: "Deliveries", kind: "count", total: true },
        ...amounts,
      ];
    case "SR":
      return [
        { id: "code", header: "Code", kind: "code" },
        { id: "name", header: "Sales Force", kind: "text" },
        { id: "deliveries", header: "Deliveries", kind: "count", total: true },
        { id: "outlets", header: "Outlets", kind: "count" },
        ...amounts,
      ];
    case "DISTRIBUTOR":
      return [
        { id: "code", header: "Customer Code", kind: "code" },
        { id: "name", header: "Customer Name", kind: "text" },
        { id: "extra", header: "Customer Group", kind: "text" },
        { id: "outlets", header: "Outlets", kind: "count" },
        ...amounts,
      ];
  }
}

const rowsOf = (r: Report): Row[] => {
  if (r.reportType === "DISTRIBUTOR_STOCK") return r.stock.map((s) => ({ ...s, key: `${s.distributorId}:${s.itemId}`, partner: `${s.distributorName} (${s.distributorCode})` }));
  if (r.reportType === "GEO")
    return r.geo.rows.map(({ geo, ...g }) => ({ ...g, key: g.routeId, name: geo.at(-1) ?? "", ...Object.fromEntries(geo.map((name, i) => [`geo${i}`, name])) }));
  return r.rows.map((s) => ({ ...s, key: s.key || "none" }));
};

const show = (kind: Kind, v: string | number | null | undefined) =>
  kind === "money"
    ? money(v as number)
    : kind === "qty"
      ? qty(v as number)
      : kind === "count"
        ? Number(v ?? 0).toLocaleString()
        : kind === "percent"
          ? (v === null || v === undefined ? "—" : `${(v as number).toFixed(2)}%`)
          : (v as string | null) || "—";

const now = new Date();
const thisYear = now.getFullYear();
const YEARS = Array.from({ length: 7 }, (_, i) => String(thisYear - 5 + i));

interface Filters {
  reportType: string;
  officeId: string;
  year: string;
  month: string;
  from: string;
  to: string;
  customerGroupId: string;
  distributorId: string;
  itemId: string;
  area: TerritoryValue;
}

export function SalesAnalyticsView() {
  const can = useFeaturePermissions(rtmPaths.salesAnalytics);
  const offices = useResource("rtm-offices", () => apiRequest<OfficeOption[]>("/api/rtm/offices"));
  const defaultOffice = rtmOfficeId() || offices.data?.find((o) => o.isDefault)?.id || "";
  const [draft, setDraft] = useState<Filters>(() => ({
    reportType: "",
    officeId: "",
    year: String(thisYear),
    month: String(now.getMonth() + 1),
    from: `${today().slice(0, 7)}-01`,
    to: today(),
    customerGroupId: "",
    distributorId: "",
    itemId: "",
    area: EMPTY_TERRITORY,
  }));
  const officeId = draft.officeId || defaultOffice;
  const [applied, setApplied] = useState<Filters | null>(null);
  const [errors, setErrors] = useState<{ reportType?: string; officeId?: string; to?: string }>({});
  const [open, setOpen] = useState(true);

  // Lists for the picked office: Customer Group / Name, Items, and its Sales Setup tree.
  const lists = useResource(officeId ? `rtm-sales-report-options-${officeId}` : null, () => rtmApi.get<ReportOptions>("sales-analytics/options", { officeId }));
  const territory = useResource(officeId ? `rtm-territory-${officeId}` : null, () => rtmApi.get<TerritoryFilters>("territory", { officeId }));
  const distributors = (lists.data?.distributors ?? []).filter((d) => !draft.customerGroupId || d.customerGroupId === draft.customerGroupId);

  const query = applied && {
    reportType: applied.reportType,
    officeId: applied.officeId,
    from: applied.from,
    to: applied.to,
    customerGroupId: applied.customerGroupId,
    distributorId: applied.distributorId,
    itemId: applied.itemId,
    basePointId: applied.area.basePointId,
    aboveId: applied.area.aboveId,
  };
  const report = useResource(query ? `rtm-sales-report-${JSON.stringify(query)}` : null, () => rtmApi.get<Report>("sales-analytics", query!));

  const set = (patch: Partial<Filters>) => setDraft((d) => ({ ...d, ...patch }));
  const setPeriod = (year: string, month: string) => {
    const y = Number(year);
    const m = Number(month);
    set({ year, month, ...(y && m ? { from: `${y}-${String(m).padStart(2, "0")}-01`, to: monthEnd(y, m) } : {}) });
  };
  const view = () => {
    const next = {
      reportType: draft.reportType ? undefined : "Select the report type.",
      officeId: officeId ? undefined : "Select the office.",
      to: draft.from && draft.to && draft.from <= draft.to ? undefined : "To Date must be on or after From Date.",
    };
    setErrors(next);
    if (Object.values(next).some(Boolean)) {
      if (next.officeId || next.to) setOpen(true);
      return;
    }
    const target = { ...draft, officeId };
    if (JSON.stringify(target) === JSON.stringify(applied)) report.reload();
    else setApplied(target);
  };

  // "Filter By": what is picked, by name.
  const nodeName = (id: string) => territory.data?.layers.flatMap((l) => l.nodes.map((n) => ({ ...n, layer: l.name }))).find((n) => n.id === id);
  const area = nodeOf(draft.area) ? nodeName(nodeOf(draft.area)) : undefined;
  const chips = [
    ["Office", offices.data?.find((o) => o.id === officeId)?.name],
    ["Year", draft.year],
    ["Month", MONTHS[Number(draft.month) - 1]],
    ["From Date", draft.from && dmy(draft.from)],
    ["To Date", draft.to && dmy(draft.to)],
    ["Customer Group", lists.data?.customerGroups.find((g) => g.id === draft.customerGroupId)?.name],
    ["Customer Name", lists.data?.distributors.find((d) => d.id === draft.distributorId)?.name],
    ["Item", lists.data?.items.find((i) => i.id === draft.itemId)?.name],
    [area?.layer ?? "Area", area?.name],
  ].filter((c): c is [string, string] => !!c[1]);

  const data = report.data;
  const specs = data ? specsFor(data.reportType, data.withCollection, data.geo.layers) : [];
  const rows = data ? rowsOf(data) : [];
  const typeLabel = REPORT_TYPES.find((t) => t.value === data?.reportType)?.label ?? "RTM Sales Report";
  const title = applied ? `${typeLabel} ${dmy(applied.from)} to ${dmy(applied.to)}` : typeLabel;
  const excel = useListExport<Row>("sales-analytics", {
    title,
    headers: ["SL", ...specs.map((s) => s.header)],
    row: (r, i) => [i + 1, ...specs.map((s) => r[s.id] ?? null)],
  });

  const columns: Column<Row>[] = [
    { id: "sl", header: "SL", cell: (_r, i) => <span className="tabular-nums">{i + 1}</span>, className: "w-10 text-right" },
    ...specs.map<Column<Row>>((s) => ({
      id: s.id,
      header: s.header,
      cell: (r) =>
        s.kind === "code" ? <span className="font-mono text-xs">{show(s.kind, r[s.id])}</span> : s.id === "name" || s.id === "partner" ? <span className="font-medium text-ink">{show(s.kind, r[s.id])}</span> : show(s.kind, r[s.id]),
      sortValue: (r) => r[s.id] ?? "",
      className: s.kind === "text" || s.kind === "code" ? undefined : "text-right tabular-nums whitespace-nowrap",
    })),
  ];
  const lastText = [...specs].reverse().find((s) => s.kind === "text" || s.kind === "code")?.id;
  const footer = (shown: readonly Row[]) => {
    const sum = (id: string) => shown.reduce((t, r) => t + Number(r[id] ?? 0), 0);
    // GEO: the overall Achievement % is total achievement ÷ total target (not a sum of percents).
    const target = sum("target");
    return Object.fromEntries([
      ...(lastText ? [[lastText, <span key="t" className="block text-right font-semibold">Total</span>]] : []),
      ...specs.filter((s) => s.total).map((s) => [s.id, show(s.kind, sum(s.id))]),
      ...(specs.some((s) => s.id === "percent") ? [["percent", show("percent", target > 0 ? (sum("achievement") / target) * 100 : null)]] : []),
    ]);
  };

  const field = "w-full";
  const reportTypeField = (
    <SelectField label="Report Type" required className="w-full sm:w-72" value={draft.reportType} error={errors.reportType} onChange={(e) => set({ reportType: e.target.value })} options={[{ value: "", label: "Select Report Type" }, ...REPORT_TYPES]} />
  );
  // GEO Sales Report and Outlet Report have their own filters (Base Point › Route › Market, Outlet, Order Date) and tables.
  if (draft.reportType === "GEO_SALES" || draft.reportType === "OUTLET_REPORT")
    return (
      <RtmPage page={salesAnalytics} noOfficeFilter>
        <GeoSalesReport key={officeId} kind={draft.reportType} officeId={officeId} reportType={reportTypeField} territory={territory} />
      </RtmPage>
    );
  // Delivery Report: area and Sales Force (optional), Year / Month, From – To.
  if (draft.reportType === "DELIVERY_REPORT")
    return (
      <RtmPage page={salesAnalytics} noOfficeFilter>
        <DeliveryReport key={officeId} officeId={officeId} reportType={reportTypeField} territory={territory} canExport={!!can.export} />
      </RtmPage>
    );
  // Date Wise Sales Report: area (optional), Year / Month, From – To, with the target summary.
  if (draft.reportType === "DATE_WISE")
    return (
      <RtmPage page={salesAnalytics} noOfficeFilter>
        <DateWiseSalesReport key={officeId} officeId={officeId} reportType={reportTypeField} territory={territory} canExport={!!can.export} />
      </RtmPage>
    );
  // Item Wise Target & Achievement Report: area (optional), Target Basis, Year / Month, From – To.
  if (draft.reportType === "ITEM_TARGET")
    return (
      <RtmPage page={salesAnalytics} noOfficeFilter>
        <ItemTargetReport key={officeId} officeId={officeId} reportType={reportTypeField} territory={territory} canExport={!!can.export} />
      </RtmPage>
    );
  // SR Performance Daily Report: area (optional) and one Date.
  if (draft.reportType === "SR_PERFORMANCE")
    return (
      <RtmPage page={salesAnalytics} noOfficeFilter>
        <SrPerformanceReport key={officeId} officeId={officeId} reportType={reportTypeField} territory={territory} canExport={!!can.export} />
      </RtmPage>
    );
  // SR Performance Monthly Report: area (optional), Year / Month, From – To.
  if (draft.reportType === "SR_MONTHLY")
    return (
      <RtmPage page={salesAnalytics} noOfficeFilter>
        <SrMonthlyReport key={officeId} officeId={officeId} reportType={reportTypeField} territory={territory} canExport={!!can.export} />
      </RtmPage>
    );
  // RTM Summary Report: area, Item and Distributor (optional), Year / Month, From – To.
  if (draft.reportType === "RTM_SUMMARY")
    return (
      <RtmPage page={salesAnalytics} noOfficeFilter>
        <RtmSummaryReport key={officeId} officeId={officeId} reportType={reportTypeField} territory={territory} canExport={!!can.export} />
      </RtmPage>
    );
  // Primary Vs Secondary Report: area (optional), Year / Month, From – To.
  if (draft.reportType === "PRIMARY_SECONDARY")
    return (
      <RtmPage page={salesAnalytics} noOfficeFilter>
        <PrimarySecondaryReport key={officeId} officeId={officeId} reportType={reportTypeField} territory={territory} canExport={!!can.export} />
      </RtmPage>
    );
  // Channel Wise Order Vs Delivery Report: area (optional), Year / Month, From – To.
  if (draft.reportType === "CHANNEL_ORDER_DELIVERY")
    return (
      <RtmPage page={salesAnalytics} noOfficeFilter>
        <ChannelOrderDeliveryReport key={officeId} officeId={officeId} reportType={reportTypeField} territory={territory} canExport={!!can.export} />
      </RtmPage>
    );
  // Employee / Distributor Target VS Achievement: area (optional), Year* / Month*, Employee or Distributor, Quantity Wise.
  if (draft.reportType === "EMPLOYEE_TARGET" || draft.reportType === "DISTRIBUTOR_TARGET") {
    const basis = draft.reportType === "EMPLOYEE_TARGET" ? "EMPLOYEE" : "DISTRIBUTOR";
    return (
      <RtmPage page={salesAnalytics} noOfficeFilter>
        <TargetAchievementReport key={`${basis}-${officeId}`} basis={basis} officeId={officeId} reportType={reportTypeField} territory={territory} canExport={!!can.export} />
      </RtmPage>
    );
  }
  // Item Wise Order & Delivery Report: area, Distributor, Item, Year / Month, From* – To*, Distributor Wise / Outlet Wise.
  if (draft.reportType === "ITEM_ORDER_DELIVERY")
    return (
      <RtmPage page={salesAnalytics} noOfficeFilter>
        <ItemOrderDeliveryReport key={officeId} officeId={officeId} reportType={reportTypeField} territory={territory} canExport={!!can.export} />
      </RtmPage>
    );
  // Route Wise Target & Delivery Report: area (optional), Year* / Month*.
  if (draft.reportType === "ROUTE_TARGET")
    return (
      <RtmPage page={salesAnalytics} noOfficeFilter>
        <RouteTargetDeliveryReport key={officeId} officeId={officeId} reportType={reportTypeField} territory={territory} canExport={!!can.export} />
      </RtmPage>
    );
  // Division Wise Report, Item Wise Order Status Report, Ranking Report and Route Wise Collection: their own filters and tables.
  const ownScreen = { DIVISION_WISE: DivisionWiseReport, ITEM_ORDER_STATUS: ItemOrderStatusReport, RANKING: RankingReport, ROUTE_COLLECTION: RouteCollectionReport } as const;
  if (draft.reportType in ownScreen) {
    const Screen = ownScreen[draft.reportType as keyof typeof ownScreen];
    return (
      <RtmPage page={salesAnalytics} noOfficeFilter>
        <Screen key={`${draft.reportType}-${officeId}`} officeId={officeId} reportType={reportTypeField} territory={territory} canExport={!!can.export} />
      </RtmPage>
    );
  }
  // Item Category Wise Sales: picks the Office itself (kept on an office change).
  if (draft.reportType === "ITEM_CATEGORY_SALES")
    return (
      <RtmPage page={salesAnalytics} noOfficeFilter>
        <ItemCategorySalesReport officeId={officeId} offices={offices.data} onOffice={(id) => set({ officeId: id })} reportType={reportTypeField} territory={territory} canExport={!!can.export} />
      </RtmPage>
    );
  return (
    <RtmPage page={salesAnalytics} noOfficeFilter>
      <Card>
        <div className="flex flex-col gap-3 p-4">
          {reportTypeField}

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
              <SelectField
                label="Office"
                required
                className={field}
                value={officeId}
                error={errors.officeId}
                disabled={!offices.data}
                // A new office has its own customers and Sales Setup tree.
                onChange={(e) => set({ officeId: e.target.value, customerGroupId: "", distributorId: "", area: EMPTY_TERRITORY })}
                options={options(offices.data, (o) => (new Set(offices.data?.map((x) => x.businessUnit)).size > 1 ? `${o.businessUnit} · ${o.name}` : o.name), (o) => o.id, offices.data ? "Select Office" : "Loading offices…")}
              />
              <SelectField label="Year" className={field} value={draft.year} onChange={(e) => setPeriod(e.target.value, draft.month)} options={YEARS.map((y) => ({ value: y, label: y }))} />
              <SelectField label="Month" className={field} value={draft.month} onChange={(e) => setPeriod(draft.year, e.target.value)} options={MONTHS.map((m, i) => ({ value: String(i + 1), label: m }))} />
              <TextField label="From Date" type="date" className={field} value={draft.from} max={draft.to || undefined} onChange={(e) => set({ from: e.target.value })} />
              <TextField label="To Date" type="date" className={field} value={draft.to} min={draft.from || undefined} error={errors.to} onChange={(e) => set({ to: e.target.value })} />
              <SelectField
                label="Customer Group"
                className={field}
                value={draft.customerGroupId}
                disabled={!lists.data}
                onChange={(e) => set({ customerGroupId: e.target.value, distributorId: distributors.some((d) => d.id === draft.distributorId && d.customerGroupId === e.target.value) ? draft.distributorId : "" })}
                options={options(lists.data?.customerGroups, (g) => g.name, (g) => g.id, "Select Customer Group")}
              />

              <SelectField label="Customer Name" className={field} value={draft.distributorId} disabled={!lists.data} onChange={(e) => set({ distributorId: e.target.value })} options={options(distributors, (d) => `${d.name} (${d.code})`, (d) => d.id, "Select Customer Name")} />
              <OutletPicker
                label="Select Item"
                className={field}
                noun="item"
                minChars={3}
                allLabel="Select/Search item (min 3 letters)"
                searchPlaceholder="Search item name or code…"
                value={draft.itemId}
                onChange={(itemId) => set({ itemId })}
                outlets={lists.data?.items}
                loading={lists.loading && !lists.data}
              />
              {territory.data ? (
                <TerritoryFields toBasePoint withSr={false} selectClassName={field} value={draft.area} onChange={(a) => set({ area: a })} territory={territory.data} />
              ) : (
                <p className="self-end pb-2 text-xs text-ink-muted">{territory.error ? "Sales Setup did not load." : officeId ? "Loading Sales Setup…" : "Pick the office to choose the area."}</p>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button variant="primary" loading={report.loading && !!applied} onClick={view}>
              View
            </Button>
            {can.export && (
              <Button loading={excel.exporting} disabled={!rows.length} onClick={() => excel.download(rows)} title={rows.length ? "Download as Excel" : "View a report first"}>
                {!excel.exporting && <FileSpreadsheet />} Excel
              </Button>
            )}
            <Button disabled={!rows.length} onClick={() => window.print()} title="Print, or save as PDF from the print dialog">
              <Printer /> Print/PDF
            </Button>
          </div>
        </div>
      </Card>

      {!applied ? (
        <EmptyState title="Pick a report">Choose the Report Type and Office (and narrow it with the other filters), then View.</EmptyState>
      ) : report.error ? (
        <ErrorState message={report.error.message} onRetry={report.reload} />
      ) : !data ? (
        <LoadingState />
      ) : (
        <Card>
          <div className="flex flex-col gap-2 p-4">
            <h2 className="text-sm font-semibold text-ink">{title}</h2>
            {data.reportType === "GEO" && (
              <p className="text-xs text-ink-muted">
                Target: Route Wise targets (Configuration › Target Setup) of {data.geo.months.join(", ")}. Achievement: net sales (deliveries − returns) to the route&apos;s outlets in the period. Item is not used: route targets cover all items.
              </p>
            )}
            {data.reportType !== "DISTRIBUTOR_STOCK" && data.reportType !== "GEO" && !data.withCollection && <p className="text-xs text-ink-muted">Sales and returns of the picked item only; collection is not per item, so it is left out.</p>}
            <DataTable
              sheet
              rows={rows}
              columns={columns}
              getRowId={(r) => r.key}
              getRowLabel={(r) => String(r.name ?? r.partner ?? r.key)}
              emptyState={<EmptyState title="No Data Found">Nothing matches these filters.</EmptyState>}
              footer={footer}
            />
          </div>
        </Card>
      )}
    </RtmPage>
  );
}
