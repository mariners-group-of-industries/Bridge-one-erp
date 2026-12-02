"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { LETTERHEAD_PRINT_CSS, letterheadHtml, printWhenReady } from "@/components/ui/print-letterhead";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronsUpDown,
  Columns3,
  FileSpreadsheet,
  LayoutGrid,
  Printer,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { useResource } from "@/hooks/use-resource";
import { dmy, inventoryApi, monthAgo, today } from "@/features/inventory/services/inventory.api";
import type { InventoryReportRow, ItemDetailLine, ItemStockDetails, LedgerRow } from "@/features/inventory/server/overview.service";
import { useFeaturePermissions } from "@/lib/permissions/useFeaturePermissions";
import { ITEM_TYPES } from "@/features/configuration/entity-master-data/item/schemas/item.schema";
import { DateInput } from "@/components/ui/date-input";

// ── Report views (iBOS "View By") ────────────────────────────────────────────

type Cell = string | number | null;
type Rec = Record<string, Cell>;
type Format = "text" | "qty" | "money" | "date" | "int";
interface Col {
  key: string;
  label: string;
  format?: Format;
  /** Summed in the footer. */
  total?: boolean;
}
type Source = "item" | "detail" | "warehouse" | "category" | "ledger" | "issue" | "pivot";
interface View {
  source: Source;
  columns: Col[];
  /** Keeps only some items (e.g. semi-finished goods for WIP). */
  only?: (r: Rec) => boolean;
  /** Inserts a subtotal row whenever this column changes. */
  groupBy?: string;
  /** Includes items with only pending PO / in-transit pipeline qty and zero warehouse stock/movement. */
  includePipelineOnly?: boolean;
  note?: string;
}

const T = (key: string, label: string): Col => ({ key, label });
const Q = (key: string, label: string, total = true): Col => ({ key, label, format: "qty", total });
const M = (key: string, label: string, total = true): Col => ({ key, label, format: "money", total });
const D = (key: string, label: string): Col => ({ key, label, format: "date" });
const N = (key: string, label: string, total = false): Col => ({ key, label, format: "int", total });

const CODE = T("itemCode", "Code");
const ITEM = T("itemName", "Item");
const UOM = T("uom", "UoM");
const CLOSING = Q("closingQty", "Closing Qty");
const PRICE = M("rate", "Unit Price", false);
const VALUE = M("value", "Closing Value");

const VIEWS: Record<string, View> = {
  "Inventory Report": {
    source: "item",
    columns: [
      CODE,
      ITEM,
      T("itemType", "Item Type"),
      T("category", "Item Category"),
      T("subCategory", "Item SubCategory"),
      T("minorCategory", "Item MinorCategory"),
      T("supplier", "Supplier"),
      T("uomAlt", "UoM - Alt.UoM"),
      Q("openingQty", "Opening Qty"),
      Q("inQty", "In Qty/+"),
      Q("outQty", "Out Qty/-"),
      CLOSING,
      // Sent from another warehouse, not received yet: shown so a transfer never "disappears".
      Q("inTransitQty", "In Transit Qty"),
      PRICE,
      VALUE,
    ],
  },
  "Stock History": {
    source: "ledger",
    columns: [
      D("date", "Date"),
      T("warehouse", "Warehouse"),
      CODE,
      ITEM,
      UOM,
      T("movement", "Transaction Type"),
      T("reference", "Reference"),
      Q("inQty", "In Qty"),
      Q("outQty", "Out Qty"),
      M("rate", "Rate", false),
      M("value", "Value"),
    ],
  },
  "Stock Report": { source: "item", columns: [CODE, ITEM, T("category", "Item Category"), UOM, CLOSING] },
  "Warehouse Wise Report": {
    source: "warehouse",
    columns: [
      T("office", "Office"),
      T("warehouse", "Warehouse"),
      N("items", "No. of Items", true),
      Q("openingQty", "Opening Qty"),
      Q("inQty", "In Qty"),
      Q("outQty", "Out Qty"),
      CLOSING,
      VALUE,
    ],
  },
  "Warehouse Wise Report Details": {
    source: "detail",
    columns: [
      T("office", "Office"),
      T("warehouse", "Warehouse"),
      CODE,
      ITEM,
      UOM,
      Q("openingQty", "Opening Qty"),
      Q("inQty", "In Qty"),
      Q("outQty", "Out Qty"),
      CLOSING,
      PRICE,
      VALUE,
    ],
  },
  "Stock Report(WIP)": {
    source: "item",
    only: (r) => /semi/i.test(String(r.itemType)),
    columns: [
      CODE,
      ITEM,
      T("category", "Item Category"),
      UOM,
      Q("inQty", "Produced/In"),
      Q("outQty", "Consumed/Out"),
      CLOSING,
      PRICE,
      VALUE,
    ],
    note: "Work in process = stock of items whose type is Semi Finished Goods.",
  },
  "Serial Report": {
    source: "item",
    only: () => false,
    columns: [CODE, ITEM, T("serial", "Serial No"), UOM, CLOSING],
    note: "Items are not tracked by serial number yet (Item setup offers None or Batch), so there is nothing to list.",
  },
  "Batch Wise Stock Report": {
    source: "detail",
    only: (r) => r.tracking === "BATCH",
    columns: [T("warehouse", "Warehouse"), CODE, ITEM, UOM, D("lastInDate", "Last Receive"), CLOSING, VALUE],
    note: "Batch-tracked items. Batch numbers are not recorded on receipts yet, so stock is shown per warehouse.",
  },
  "Stock Summary": {
    source: "category",
    columns: [
      T("category", "Item Category"),
      N("items", "No. of Items", true),
      Q("openingQty", "Opening Qty"),
      Q("inQty", "In Qty"),
      Q("outQty", "Out Qty"),
      CLOSING,
      VALUE,
    ],
  },
  "Item Report": {
    source: "item",
    columns: [
      CODE,
      ITEM,
      T("itemType", "Item Type"),
      T("category", "Item Category"),
      T("subCategory", "Item SubCategory"),
      T("minorCategory", "Item MinorCategory"),
      UOM,
      T("altUom", "Alt. UoM"),
      T("supplier", "Supplier"),
      PRICE,
    ],
  },
  "Item Wise Stock Report": { source: "pivot", columns: [CODE, ITEM, UOM] },
  "Item Details(Inventory)": {
    source: "item",
    columns: [
      CODE,
      ITEM,
      T("itemType", "Item Type"),
      T("category", "Item Category"),
      UOM,
      T("warehouses", "Warehouses"),
      D("lastInDate", "Last Receive"),
      D("lastOutDate", "Last Issue"),
      CLOSING,
      PRICE,
      VALUE,
    ],
  },
  "Stock Report (Item Category)": {
    source: "item",
    groupBy: "category",
    columns: [
      T("category", "Item Category"),
      T("subCategory", "Item SubCategory"),
      CODE,
      ITEM,
      UOM,
      CLOSING,
      PRICE,
      VALUE,
    ],
  },
  "Inventory Aging Report": {
    source: "item",
    columns: [
      CODE,
      ITEM,
      UOM,
      CLOSING,
      Q("age0", "0-30 Days"),
      Q("age31", "31-60 Days"),
      Q("age61", "61-90 Days"),
      Q("age91", "91-180 Days"),
      Q("age181", "180+ Days"),
      VALUE,
    ],
    note: "Closing stock is aged first in, first out: what is on hand came from the latest receipts.",
  },
  "Demand Estimation": {
    source: "item",
    includePipelineOnly: true,
    columns: [
      CODE,
      ITEM,
      UOM,
      Q("outQty", "Out Qty (Period)"),
      Q("avgDailyOut", "Avg. Daily Out", false),
      CLOSING,
      Q("pipelineQty", "Pipeline Qty"),
      Q("demand30", "Next 30 Days Demand"),
      Q("shortfall", "Shortfall"),
    ],
    note: "Demand = average daily out of the period × 30. Shortfall = demand − closing − pipeline.",
  },
  "Item Issue Report": {
    source: "issue",
    columns: [
      D("date", "Issue Date"),
      T("warehouse", "Warehouse"),
      CODE,
      ITEM,
      UOM,
      T("reference", "Reference"),
      Q("outQty", "Issue Qty"),
      M("rate", "Rate", false),
      M("value", "Value"),
    ],
  },
  "Serial Stock Report": {
    source: "detail",
    only: () => false,
    columns: [T("warehouse", "Warehouse"), CODE, ITEM, T("serial", "Serial No"), CLOSING],
    note: "Items are not tracked by serial number yet (Item setup offers None or Batch), so there is nothing to list.",
  },
  "Stock Report (With Value)": {
    source: "item",
    columns: [CODE, ITEM, T("category", "Item Category"), UOM, CLOSING, PRICE, VALUE],
  },
  "Stock Report (With Unit)": {
    source: "item",
    columns: [CODE, ITEM, UOM, CLOSING, T("altUom", "Alt. UoM"), Q("altQty", "Alt. Qty")],
  },
  "Current Stock Pipeline Coverage Days Analysis": {
    source: "item",
    includePipelineOnly: true,
    columns: [
      CODE,
      ITEM,
      UOM,
      CLOSING,
      Q("pendingPoQty", "Pending PO Qty"),
      Q("inTransitQty", "In Transit Qty"),
      Q("pipelineQty", "Pipeline Qty"),
      Q("avgDailyOut", "Avg. Daily Out", false),
      N("coverageDays", "Stock Coverage Days"),
      N("pipelineCoverageDays", "Coverage Days With Pipeline"),
    ],
    note: "Coverage days = quantity ÷ average daily out of the period. Pipeline = approved purchase orders not received + transfers in transit.",
  },
  "Stock In/Out and Aging report": {
    source: "item",
    columns: [
      CODE,
      ITEM,
      UOM,
      Q("openingQty", "Opening Qty"),
      Q("inQty", "In Qty"),
      Q("outQty", "Out Qty"),
      CLOSING,
      D("lastInDate", "Last In Date"),
      D("lastOutDate", "Last Out Date"),
      N("daysSinceIn", "Days Since In"),
      N("daysSinceOut", "Days Since Out"),
    ],
  },
};
const VIEW_NAMES = Object.keys(VIEWS);

// ── Aggregation ──────────────────────────────────────────────────────────────

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r2 = (n: number) => Math.round(n * 100) / 100;
const DAY = 86_400_000;
const daysFrom = (date: Cell, to: string) =>
  date ? Math.max(0, Math.round((Date.parse(to) - Date.parse(String(date))) / DAY)) : null;
const latest = (a: Cell, b: Cell) => (!a ? b : !b ? a : String(a) > String(b) ? a : b);
const SUMS = [
  "openingQty",
  "inQty",
  "outQty",
  "issueQty",
  "closingQty",
  "value",
  "pendingPoQty",
  "inTransitQty",
  "age0",
  "age31",
  "age61",
  "age91",
  "age181",
] as const;

function flatten(r: InventoryReportRow): Rec {
  return {
    ...r,
    aging: null,
    uomAlt: r.altUom ? `${r.uom} - ${r.altUom}` : r.uom,
    age0: r.aging.d0_30,
    age31: r.aging.d31_60,
    age61: r.aging.d61_90,
    age91: r.aging.d91_180,
    age181: r.aging.d181,
    warehouses: r.warehouse,
  };
}

function sumInto(target: Rec, source: Rec) {
  for (const k of SUMS) target[k] = r3(Number(target[k] ?? 0) + Number(source[k] ?? 0));
}

function groupRows(rows: Rec[], keyOf: (r: Rec) => string, seed: (r: Rec) => Rec): Rec[] {
  const out = new Map<string, Rec>();
  for (const r of rows) {
    const key = keyOf(r);
    const g = out.get(key);
    if (!g) {
      out.set(key, { ...seed(r), items: 1, _items: String(r.itemId) });
      continue;
    }
    sumInto(g, r);
    if (!String(g._items).split(",").includes(String(r.itemId))) {
      g._items = `${g._items},${r.itemId}`;
      g.items = Number(g.items) + 1;
    }
    g.lastInDate = latest(g.lastInDate, r.lastInDate);
    g.lastOutDate = latest(g.lastOutDate, r.lastOutDate);
    g.lastOutAt = latest(g.lastOutAt, r.lastOutAt);
    if (r.warehouse && !String(g.warehouses).split(", ").includes(String(r.warehouse)))
      g.warehouses = `${g.warehouses}, ${r.warehouse}`;
  }
  return [...out.values()];
}

/** Puts items with stock deductions (outQty > 0) at the top, most recently deducted first, then alphabetical. */
function compareDeductedFirst(a: Rec, b: Rec): number {
  const aOut = Number(a.outQty ?? 0);
  const bOut = Number(b.outQty ?? 0);
  const aHas = aOut > 0 ? 1 : 0;
  const bHas = bOut > 0 ? 1 : 0;
  if (aHas !== bHas) return bHas - aHas;
  if (aHas) {
    const dateDiff = String(b.lastOutDate ?? "").localeCompare(String(a.lastOutDate ?? ""));
    if (dateDiff !== 0) return dateDiff;
    const atDiff = String(b.lastOutAt ?? "").localeCompare(String(a.lastOutAt ?? ""));
    if (atDiff !== 0) return atDiff;
    if (bOut !== aOut) return bOut - aOut;
  }
  return String(a.itemName ?? "").localeCompare(String(b.itemName ?? ""));
}

/** Adds the per-item figures the analysis views show (period length in days). */
function derive(r: Rec, days: number, to: string): Rec {
  const closing = Number(r.closingQty);
  const avg = Number(r.outQty) / days;
  const pipeline = Number(r.pendingPoQty) + Number(r.inTransitQty);
  const demand = avg * 30;
  const factor = Number(r.altUomFactor);
  return {
    ...r,
    value: r2(Number(r.value)),
    pipelineQty: r3(pipeline),
    avgDailyOut: r3(avg),
    demand30: r3(demand),
    shortfall: r3(Math.max(0, demand - closing - pipeline)),
    coverageDays: avg > 0 ? Math.round(closing / avg) : null,
    pipelineCoverageDays: avg > 0 ? Math.round((closing + pipeline) / avg) : null,
    altQty: r.altUom && factor > 0 ? r3(closing / factor) : null,
    daysSinceIn: daysFrom(r.lastInDate, to),
    daysSinceOut: daysFrom(r.lastOutDate, to),
  };
}

const fmt = (v: Cell, format: Format = "text") => {
  if (v === null || v === undefined || v === "") return format === "text" ? "N/A" : "";
  if (format === "qty") return Number(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 3 });
  if (format === "money") return Number(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (format === "date") return dmy(String(v));
  return String(v);
};

// ── Component ────────────────────────────────────────────────────────────────

const field =
  "h-8 w-full rounded-md border border-line bg-surface px-2.5 text-xs text-ink focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:bg-control disabled:text-ink-faint";
const labelCls = "mb-1 block text-[12px] font-semibold text-ink-muted leading-none";
const outlineBtn =
  "inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink shadow-2xs hover:bg-control focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-500";

export default function InventoryReportPage() {
  const perms = useFeaturePermissions("/inventory/inventory-reports");
  const [viewBy, setViewBy] = useState("Inventory Report");
  const [search, setSearch] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(true);
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [hiddenCols, setHiddenCols] = useState<string[]>([]);
  const [colMenuOpen, setColMenuOpen] = useState(false);
  // iBOS: Office, Warehouse and Item Type take several values (chips); none = All.
  const [officeIds, setOfficeIds] = useState<string[]>([]);
  const [warehouseIds, setWarehouseIds] = useState<string[]>([]);
  const [itemTypeSel, setItemTypeSel] = useState<string[]>([]);
  const [category, setCategory] = useState("");
  const [subCategory, setSubCategory] = useState("");
  const [minorCategory, setMinorCategory] = useState("");
  const [supplier, setSupplier] = useState("");
  const [fromDate, setFromDate] = useState(monthAgo());
  const [toDate, setToDate] = useState(today());
  const [netWeight, setNetWeight] = useState(false);
  const [withoutZero, setWithoutZero] = useState(false);
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(50);
  const [detailTarget, setDetailTarget] = useState<{
    itemId: string;
    itemCode: string;
    itemName: string;
    uom: string;
    warehouseIds?: string[];
    officeIds?: string[];
  } | null>(null);

  // Figures are loaded for the selected warehouse(s) (or All), period, and view.
  const [applied, setApplied] = useState({ from: fromDate, to: toDate, view: viewBy });
  const view = VIEWS[applied.view] || VIEWS["Inventory Report"];
  const usesLedger = view.source === "ledger" || view.source === "issue";
  const hasWarehouse = warehouseIds.length > 0;
  const warehouseKey = useMemo(() => [...warehouseIds].sort().join(",") || "all", [warehouseIds]);

  const masters = useResource("inventory-masters", () => inventoryApi.masters());
  const report = useResource(
    usesLedger ? null : `inventory-report-${applied.from}-${applied.to}-${warehouseKey}`,
    () =>
      inventoryApi.inventoryReport({
        from: applied.from,
        to: applied.to,
        warehouseIds: hasWarehouse ? warehouseIds : undefined,
      }),
    // Stock moved in another tab (transfer, issue, receipt) shows when coming back.
    { refreshOnFocus: true }
  );
  const ledger = useResource(
    usesLedger ? `inventory-ledger-${applied.from}-${applied.to}-${warehouseKey}` : null,
    () =>
      inventoryApi.ledger({
        from: applied.from,
        to: applied.to,
        warehouseIds: hasWarehouse ? warehouseIds : undefined,
      }),
    { refreshOnFocus: true }
  );
  const loading = usesLedger ? ledger.loading : report.loading;

  // Filter choices.
  const warehouses = useMemo(() => masters.data?.warehouses ?? [], [masters.data]);
  const offices = useMemo(
    () =>
      [...new Map(warehouses.map((w) => [w.officeId, w.officeName])).entries()].sort((a, b) =>
        a[1].localeCompare(b[1])
      ),
    [warehouses]
  );
  const officeWarehouses = officeIds.length
    ? warehouses.filter((w) => officeIds.includes(w.officeId))
    : warehouses;
  const items = useMemo(() => masters.data?.items ?? [], [masters.data]);
  const uniq = (values: (string | null | undefined)[]) =>
    [...new Set(values.filter((v): v is string => !!v))].sort();
  const warehouseRows = useMemo(
    () => (hasWarehouse && !usesLedger ? (report.data ?? []).filter((r) => warehouseIds.includes(r.warehouseId)) : []),
    [hasWarehouse, usesLedger, report.data, warehouseIds]
  );
  const itemTypes = hasWarehouse && !usesLedger
    ? uniq([...warehouseRows.map((r) => r.itemType), ...itemTypeSel])
    : uniq([...ITEM_TYPES, ...items.map((i) => i.itemType)]);
  const categories = hasWarehouse && !usesLedger
    ? uniq([
        ...warehouseRows
          .filter((r) => !itemTypeSel.length || itemTypeSel.includes(r.itemType))
          .map((r) => r.category),
        category || null,
      ])
    : uniq(
        items.filter((i) => !itemTypeSel.length || itemTypeSel.includes(i.itemType ?? "")).map((i) => i.category)
      );
  const subCategories = hasWarehouse && !usesLedger
    ? uniq([
        ...warehouseRows.filter((r) => !category || r.category === category).map((r) => r.subCategory),
        subCategory || null,
      ])
    : uniq(items.filter((i) => !category || i.category === category).map((i) => i.subCategory));
  const minorCategories = hasWarehouse && !usesLedger
    ? uniq([
        ...warehouseRows
          .filter((r) => (!category || r.category === category) && (!subCategory || r.subCategory === subCategory))
          .map((r) => r.minorCategory),
        minorCategory || null,
      ])
    : uniq(
        items
          .filter((i) => (!category || i.category === category) && (!subCategory || i.subCategory === subCategory))
          .map((i) => i.minorCategory)
      );
  const suppliers = masters.data?.suppliers ?? [];

  const days = Math.max(1, Math.round((Date.parse(applied.to) - Date.parse(applied.from)) / DAY) + 1);
  const warehouseOfficeById = useMemo(() => new Map(warehouses.map((w) => [w.id, w.officeId])), [warehouses]);

  // Stock rows after the filters (per warehouse and item).
  const detail = useMemo<Rec[]>(() => {
    const officeOf = (r: InventoryReportRow) => r.officeId;
    return (report.data ?? [])
      .filter(
        (r) =>
          (!officeIds.length || officeIds.includes(officeOf(r))) &&
          (!warehouseIds.length || warehouseIds.includes(r.warehouseId))
      )
      .filter(
        (r) =>
          view.includePipelineOnly ||
          // Goods on the road to this warehouse (transfer not received yet).
          r.inTransitQty !== 0 ||
          r.openingQty !== 0 ||
          r.inQty !== 0 ||
          r.outQty !== 0 ||
          r.closingQty !== 0
      )
      .filter(
        (r) =>
          (!itemTypeSel.length || itemTypeSel.includes(r.itemType)) &&
          (!category || r.category === category)
      )
      .filter(
        (r) =>
          (!subCategory || r.subCategory === subCategory) &&
          (!minorCategory || r.minorCategory === minorCategory)
      )
      .filter((r) => !supplier || r.supplier === supplier)
      .map(flatten);
  }, [report.data, officeIds, warehouseIds, view.includePipelineOnly, itemTypeSel, category, subCategory, minorCategory, supplier]);

  const { rows, columns } = useMemo(() => {
    let rows: Rec[];
    let columns = [...view.columns];
    switch (view.source) {
      case "ledger":
      case "issue": {
        const byCategory = new Map(items.map((i) => [i.code, i]));
        rows = (ledger.data ?? [])
          .filter((l: LedgerRow) => view.source === "ledger" || l.movement === "Store Issue")
          .filter(
            (l) =>
              (!officeIds.length || officeIds.includes(warehouseOfficeById.get(l.warehouseId) ?? "")) &&
              (!warehouseIds.length || warehouseIds.includes(l.warehouseId))
          )
          .filter((l) => {
            const it = byCategory.get(l.itemCode);
            return (
              (!itemTypeSel.length || itemTypeSel.includes(it?.itemType ?? "")) &&
              (!category || l.category === category) &&
              (!subCategory || it?.subCategory === subCategory) &&
              (!minorCategory || it?.minorCategory === minorCategory)
            );
          })
          .map((l) => ({ ...l }));
        break;
      }
      case "detail":
        rows = detail.map((r) => derive(r, days, applied.to)).sort(compareDeductedFirst);
        break;
      case "warehouse":
        rows = groupRows(detail, (r) => String(r.warehouseId), (r) => ({ ...r }));
        break;
      case "category":
        rows = groupRows(detail, (r) => String(r.category), (r) => ({ ...r }));
        break;
      case "pivot": {
        const names = uniq(detail.map((r) => String(r.warehouse)));
        const byItem = new Map<string, Rec>();
        for (const r of detail) {
          const row = byItem.get(String(r.itemId)) ?? {
            itemId: r.itemId,
            itemCode: r.itemCode,
            itemName: r.itemName,
            uom: r.uom,
            outQty: 0,
            lastOutDate: null,
            lastOutAt: null,
            closingQty: 0,
            value: 0,
          };
          row[`wh:${r.warehouse}`] = r3(Number(row[`wh:${r.warehouse}`] ?? 0) + Number(r.closingQty));
          row.outQty = r3(Number(row.outQty) + Number(r.outQty));
          row.lastOutDate = latest(row.lastOutDate, r.lastOutDate);
          row.lastOutAt = latest(row.lastOutAt, r.lastOutAt);
          row.closingQty = r3(Number(row.closingQty) + Number(r.closingQty));
          row.value = r2(Number(row.value) + Number(r.value));
          byItem.set(String(r.itemId), row);
        }
        rows = [...byItem.values()].sort(compareDeductedFirst);
        columns = [...columns, ...names.map((n) => Q(`wh:${n}`, n)), Q("closingQty", "Total Qty"), VALUE];
        break;
      }
      default:
        rows = groupRows(detail, (r) => String(r.itemId), (r) => ({ ...r }))
          .map((r) => derive(r, days, applied.to))
          .sort(compareDeductedFirst);
    }
    if (view.only) rows = rows.filter(view.only);
    // "Without zero" hides empty rows, not stock still on its way here.
    if (withoutZero && !usesLedger) rows = rows.filter((r) => Math.abs(Number(r.closingQty)) > 1e-9 || Math.abs(Number(r.inTransitQty ?? 0)) > 1e-9);
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      rows = rows.filter((r) => columns.some((c) => String(r[c.key] ?? "").toLowerCase().includes(q)));
    }
    if (view.groupBy)
      rows = [...rows].sort(
        (a, b) =>
          String(a[view.groupBy!]).localeCompare(String(b[view.groupBy!])) ||
          compareDeductedFirst(a, b)
      );
    if (netWeight && applied.view === "Inventory Report") {
      rows = rows.map((r) => ({ ...r, netWeightKg: r3(Number(r.netWeight ?? 0) * Number(r.closingQty)) }));
      columns = [...columns.slice(0, -2), Q("netWeightKg", "Net Weight (Kg)"), ...columns.slice(-2)];
    }
    return { rows, columns };
  }, [
    view,
    applied,
    detail,
    ledger.data,
    items,
    officeIds,
    warehouseIds,
    itemTypeSel,
    category,
    subCategory,
    minorCategory,
    warehouseOfficeById,
    withoutZero,
    usesLedger,
    search,
    netWeight,
    days,
  ]);

  const visibleColumns = useMemo(
    () => columns.filter((c) => !hiddenCols.includes(c.key)),
    [columns, hiddenCols]
  );

  const sortedRows = useMemo(() => {
    if (!sortCol) return rows;
    const col = columns.find((c) => c.key === sortCol);
    const numeric = col && (col.format === "qty" || col.format === "money" || col.format === "int");
    return [...rows].sort((a, b) => {
      const av = a[sortCol];
      const bv = b[sortCol];
      if (numeric) {
        const diff = Number(av ?? 0) - Number(bv ?? 0);
        return sortDir === "asc" ? diff : -diff;
      }
      const diff = String(av ?? "").localeCompare(String(bv ?? ""));
      return sortDir === "asc" ? diff : -diff;
    });
  }, [rows, columns, sortCol, sortDir]);

  const toggleSort = (key: string) => {
    if (sortCol === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortCol(key);
      setSortDir("asc");
    }
  };

  const toggleCol = (key: string) => {
    setHiddenCols((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  const pages = Math.max(1, Math.ceil(sortedRows.length / perPage));
  const current = Math.min(page, pages);
  const shown = sortedRows.slice((current - 1) * perPage, current * perPage);
  const totals = Object.fromEntries(
    visibleColumns.filter((c) => c.total).map((c) => [c.key, sortedRows.reduce((t, r) => t + Number(r[c.key] ?? 0), 0)])
  );
  const firstTotal = visibleColumns.findIndex((c) => c.total);

  // Subtotal rows for grouped views (within the shown page).
  const body: { row: Rec; subtotal?: string }[] = [];
  shown.forEach((row, i) => {
    body.push({ row });
    const g = view.groupBy;
    if (g && (i === shown.length - 1 || shown[i + 1][g] !== row[g])) {
      const group = sortedRows.filter((r) => r[g] === row[g]);
      body.push({
        row: Object.fromEntries(
          visibleColumns.filter((c) => c.total).map((c) => [c.key, group.reduce((t, r) => t + Number(r[c.key] ?? 0), 0)])
        ),
        subtotal: `${row[g]} total`,
      });
    }
  });

  const officeSummary = officeIds.length
    ? officeIds.map((id) => offices.find(([oid]) => oid === id)?.[1] ?? id).join(", ")
    : "All";
  const warehouseSummary = warehouseIds.length
    ? warehouseIds.map((id) => warehouses.find((w) => w.id === id)?.name ?? id).join(", ")
    : "All";
  const itemTypeSummary = itemTypeSel.length ? itemTypeSel.join(", ") : "All";

  const exportCsv = () => {
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const lines = [
      ["SL", ...columns.map((c) => c.label)].map(esc).join(","),
      ...rows.map((r, i) =>
        [String(i + 1), ...columns.map((c) => fmt(r[c.key], c.format))].map(esc).join(",")
      ),
    ];
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), {
      href: url,
      download: `${applied.view.replace(/[^\w]+/g, "_").toLowerCase()}_${applied.to}.csv`,
    });
    a.click();
    URL.revokeObjectURL(url);
  };

  const apply = () => {
    // Same period and view: the key does not change, so load again explicitly
    // (transfers / issues saved since the last View must show).
    if (applied.from === fromDate && applied.to === toDate && applied.view === viewBy) {
      if (usesLedger) ledger.reload();
      else report.reload();
    }
    setApplied({ from: fromDate, to: toDate, view: viewBy });
    setPage(1);
  };
  const openItemDetails = (row: Rec) => {
    const itemId = typeof row.itemId === "string" ? row.itemId : "";
    if (!itemId) return;
    const rowWhId = view.source === "detail" && typeof row.warehouseId === "string" && row.warehouseId ? [row.warehouseId] : undefined;
    setDetailTarget({
      itemId,
      itemCode: String(row.itemCode ?? ""),
      itemName: String(row.itemName ?? ""),
      uom: String(row.uom ?? ""),
      warehouseIds: rowWhId ?? (warehouseIds.length ? warehouseIds : undefined),
      officeIds: rowWhId ? undefined : officeIds.length ? officeIds : undefined,
    });
  };

  const error = (usesLedger ? ledger.error : report.error)?.message;
  const isRight = (c: Col) => c.format === "qty" || c.format === "money" || c.format === "int";

  const getPageNumbers = () => {
    if (pages <= 5) {
      return Array.from({ length: pages }, (_, i) => i + 1);
    }
    const items: (number | "...")[] = [];
    if (current <= 3) {
      items.push(1, 2, 3, 4, "...", pages);
    } else if (current >= pages - 2) {
      items.push(1, "...", pages - 3, pages - 2, pages - 1, pages);
    } else {
      items.push(1, "...", current - 1, current, current + 1, "...", pages);
    }
    return items;
  };

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas space-y-2.5 p-3 text-ink flex flex-col md:h-[calc(100dvh-3.5rem)] md:overflow-hidden print:block print:h-auto print:overflow-visible print:bg-white">
      {/* ── Top Header Row ── */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between print:hidden shrink-0">
        <h1 className="text-[15px] font-bold tracking-tight text-ink">Inventory Report</h1>
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative">
            <span className="sr-only">Search</span>
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-muted" aria-hidden />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search..."
              className="h-8 w-44 sm:w-56 rounded-md border border-line bg-surface pl-8 pr-2.5 text-xs text-ink shadow-2xs placeholder:text-ink-faint focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </label>
          {perms.export && (
            <button
              type="button"
              onClick={exportCsv}
              disabled={!rows.length}
              className={outlineBtn}
              title="Download Excel spreadsheet"
            >
              <FileSpreadsheet className="size-3.5 text-emerald-600" aria-hidden /> Excel
            </button>
          )}
          {perms.export && (
            <button
              type="button"
              onClick={() => window.print()}
              className={outlineBtn}
              title="Print or export to PDF"
            >
              <Printer className="size-3.5 text-ink-muted" aria-hidden /> Print/PDF
            </button>
          )}
        </div>
      </div>

      {/* ── Collapsible Filter By Card ── */}
      <div className="rounded-lg border border-line/80 bg-surface shadow-2xs print:hidden shrink-0">
        <div
          className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 ${
            filtersOpen ? "border-b border-line/70" : ""
          }`}
        >
          <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-ink-muted mr-1">
              <SlidersHorizontal className="size-3.5" aria-hidden />
              Filter By
            </span>
            <span className="rounded bg-[#f1f5f9] dark:bg-control px-2 py-0.5 text-ink font-medium">
              View By: {viewBy}
            </span>
            <span className="rounded bg-[#f1f5f9] dark:bg-control px-2 py-0.5 text-ink font-medium max-w-[180px] truncate">
              Office: {officeSummary}
            </span>
            <span className="rounded bg-[#f1f5f9] dark:bg-control px-2 py-0.5 text-ink font-medium max-w-[200px] truncate">
              Warehouse (Location): {warehouseSummary}
            </span>
            <span className="rounded bg-[#f1f5f9] dark:bg-control px-2 py-0.5 text-ink font-medium max-w-[160px] truncate">
              Item Type: {itemTypeSummary}
            </span>
            <span className="rounded bg-[#f1f5f9] dark:bg-control px-2 py-0.5 text-ink font-medium">
              From Date: {dmy(fromDate)}
            </span>
            <span className="rounded bg-[#f1f5f9] dark:bg-control px-2 py-0.5 text-ink font-medium">
              To Date: {dmy(toDate)}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setFiltersOpen((o) => !o)}
            aria-label={filtersOpen ? "Collapse filters" : "Expand filters"}
            className="inline-flex size-6 items-center justify-center rounded text-ink-muted hover:bg-control hover:text-ink"
          >
            {filtersOpen ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
          </button>
        </div>

        {filtersOpen && (
          <div className="p-3">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6">
              {/* Row 1 */}
              <div>
                <label className={labelCls} htmlFor="view-by">
                  View By <span className="text-rose-600">*</span>
                </label>
                <div className="relative">
                  <select
                    id="view-by"
                    value={viewBy}
                    onChange={(e) => setViewBy(e.target.value)}
                    className={`${field} pr-7 appearance-none cursor-pointer`}
                  >
                    {VIEW_NAMES.map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-muted" />
                </div>
              </div>

              <ChipSelect
                id="f-office"
                label="Office"
                options={offices.map(([id, name]) => ({ value: id, label: name }))}
                value={officeIds}
                onChange={(v) => {
                  setOfficeIds(v);
                  setWarehouseIds((ws) =>
                    v.length === 0
                      ? ws
                      : ws.filter((id) => v.includes(warehouses.find((w) => w.id === id)?.officeId ?? ""))
                  );
                  setPage(1);
                }}
                showAllByDefault
              />

              <ChipSelect
                id="f-wh"
                label="Warehouse (Location)"
                options={officeWarehouses.map((w) => ({ value: w.id, label: w.name }))}
                value={warehouseIds}
                onChange={(v) => {
                  setWarehouseIds(v);
                  setPage(1);
                }}
                showAllByDefault
              />

              <ChipSelect
                id="f-type"
                label="Item Type"
                options={itemTypes.map((t) => ({ value: t, label: t }))}
                value={itemTypeSel}
                onChange={(v) => {
                  setItemTypeSel(v);
                  setCategory("");
                  setSubCategory("");
                  setMinorCategory("");
                }}
                showAllByDefault
              />

              <div>
                <label className={labelCls} htmlFor="f-cat">
                  Item Category
                </label>
                <div className="relative">
                  <select
                    id="f-cat"
                    value={category}
                    onChange={(e) => {
                      setCategory(e.target.value);
                      setSubCategory("");
                      setMinorCategory("");
                    }}
                    className={`${field} pr-7 appearance-none cursor-pointer`}
                  >
                    <option value="">Item Category</option>
                    {categories.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-muted" />
                </div>
              </div>

              <div>
                <label className={labelCls} htmlFor="f-sub">
                  Sub Category
                </label>
                <div className="relative">
                  <select
                    id="f-sub"
                    value={subCategory}
                    onChange={(e) => {
                      setSubCategory(e.target.value);
                      setMinorCategory("");
                    }}
                    disabled={!category}
                    className={`${field} pr-7 appearance-none cursor-pointer`}
                  >
                    <option value="">Select Sub Category</option>
                    {subCategories.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-muted" />
                </div>
              </div>

              {/* Row 2 */}
              <div>
                <label className={labelCls} htmlFor="f-minor">
                  Minor Category
                </label>
                <div className="relative">
                  <select
                    id="f-minor"
                    value={minorCategory}
                    onChange={(e) => setMinorCategory(e.target.value)}
                    disabled={!subCategory}
                    className={`${field} pr-7 appearance-none cursor-pointer`}
                  >
                    <option value="">Select Minor Category</option>
                    {minorCategories.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-muted" />
                </div>
              </div>

              <div>
                <label className={labelCls} htmlFor="f-sup">
                  Supplier
                </label>
                <div className="relative">
                  <select
                    id="f-sup"
                    value={supplier}
                    onChange={(e) => setSupplier(e.target.value)}
                    className={`${field} pr-7 appearance-none cursor-pointer`}
                  >
                    <option value="">Select/Search Supplier</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.name}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-muted" />
                </div>
              </div>

              <div>
                <label className={labelCls} htmlFor="f-from">
                  From Date
                </label>
                <DateInput id="f-from" value={fromDate} onChange={setFromDate} className={field} />
              </div>

              <div>
                <label className={labelCls} htmlFor="f-to">
                  To Date
                </label>
                <DateInput id="f-to" value={toDate} onChange={setToDate} className={field} />
              </div>

              <div className="flex flex-wrap items-center gap-3 min-h-8 self-end lg:col-span-2">
                <label className="flex items-center gap-1.5 cursor-pointer text-xs font-medium text-ink whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={netWeight}
                    onChange={(e) => setNetWeight(e.target.checked)}
                    className="size-3.5 rounded border-line text-blue-600 focus:ring-blue-500"
                  />
                  <span>Net Weight</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer text-xs font-medium text-ink whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={withoutZero}
                    onChange={(e) => {
                      setWithoutZero(e.target.checked);
                      setPage(1);
                    }}
                    className="size-3.5 rounded border-line text-blue-600 focus:ring-blue-500"
                  />
                  <span>Without Zero Stock</span>
                </label>
                <button
                  type="button"
                  onClick={apply}
                  disabled={!fromDate || !toDate || fromDate > toDate || loading}
                  className="h-8 px-5 rounded-md bg-blue-600 text-white font-semibold text-xs hover:bg-blue-700 disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-1.5 shadow-2xs"
                >
                  {loading && <Spinner className="size-3.5" />} View
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="hidden text-center print:block">
        <h2 className="text-lg font-bold">{applied.view}</h2>
        <p className="text-xs">
          From {dmy(applied.from)} to {dmy(applied.to)}
        </p>
      </div>

      {view.note && (
        <p className="rounded-md border border-line bg-surface px-3 py-1.5 text-xs text-ink-muted print:hidden shrink-0">
          {view.note}
        </p>
      )}
      {error && (
        <p className="rounded-md border border-rose-200 dark:border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-700 dark:text-rose-300 shrink-0">
          {error}
        </p>
      )}

      {/* ── Table White Card ── */}
      <div className="relative overflow-hidden rounded-lg border border-line/80 bg-surface shadow-2xs flex-1 min-h-0 flex flex-col print:block">
        {colMenuOpen && (
          <div className="absolute right-2 top-9 z-30 w-52 max-h-72 overflow-auto rounded-lg border border-line bg-surface p-2 shadow-lg text-xs print:hidden">
            <div className="mb-1.5 flex items-center justify-between border-b border-line pb-1 font-semibold text-ink">
              <span>Show Columns</span>
              <button
                type="button"
                onClick={() => setColMenuOpen(false)}
                className="text-ink-muted hover:text-ink"
              >
                <X className="size-3.5" />
              </button>
            </div>
            {columns.map((c) => (
              <label key={c.key} className="flex items-center gap-2 py-1 cursor-pointer hover:bg-control rounded px-1">
                <input
                  type="checkbox"
                  checked={!hiddenCols.includes(c.key)}
                  onChange={() => toggleCol(c.key)}
                  className="size-3.5 rounded border-line text-blue-600"
                />
                <span className="truncate">{c.label}</span>
              </label>
            ))}
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-auto print:overflow-visible [&_thead]:sticky [&_thead]:top-0 [&_thead]:z-10">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-[#edf3fb] dark:bg-blue-950/40 text-left text-[12.5px] font-semibold text-slate-700 dark:text-blue-100 border-b border-line">
                <th className="px-2.5 py-2 border-r border-line/60 w-10 text-left whitespace-nowrap">
                  SL
                </th>
                {visibleColumns.map((c) => (
                  <th
                    key={c.key}
                    onClick={() => toggleSort(c.key)}
                    className={`px-2.5 py-2 border-r border-line/60 whitespace-nowrap cursor-pointer select-none hover:bg-blue-100/60 dark:hover:bg-blue-900/30 ${
                      isRight(c) ? "text-right" : "text-left"
                    }`}
                  >
                    <span className={`inline-flex items-center gap-1 ${isRight(c) ? "flex-row-reverse" : ""}`}>
                      <span>{c.label}</span>
                      <ChevronsUpDown
                        className={`size-3 shrink-0 ${
                          sortCol === c.key ? "text-blue-600" : "text-slate-400"
                        }`}
                      />
                    </span>
                  </th>
                ))}
                <th className="px-2 py-2 w-9 text-center print:hidden">
                  <button
                    type="button"
                    onClick={() => setColMenuOpen((o) => !o)}
                    title="Toggle Columns"
                    className="inline-flex size-6 items-center justify-center rounded text-blue-600 hover:bg-blue-100/70 dark:text-blue-400"
                  >
                    <Columns3 className="size-3.5" />
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={visibleColumns.length + 2} className="py-10 text-center">
                    <Spinner label="Loading report…" />
                  </td>
                </tr>
              )}
              {!loading && !sortedRows.length && (
                <tr>
                  <td colSpan={visibleColumns.length + 2} className="py-10 text-center text-ink-faint">
                    {hasWarehouse ? "No items found in the selected warehouse." : "No data found"}
                  </td>
                </tr>
              )}
              {!loading &&
                body.map(({ row, subtotal }, i) =>
                  subtotal ? (
                    <tr key={`s${i}`} className="bg-control/60 font-semibold border-b border-line/60">
                      <td className="px-2.5 py-1.5 border-r border-line/40" />
                      {visibleColumns.map((c, ci) => (
                        <td
                          key={c.key}
                          className={`px-2.5 py-1.5 border-r border-line/40 whitespace-nowrap ${
                            isRight(c) ? "text-right tabular-nums" : ""
                          }`}
                        >
                          {ci === 0 ? subtotal : c.total ? fmt(row[c.key] ?? 0, c.format) : ""}
                        </td>
                      ))}
                      <td className="print:hidden" />
                    </tr>
                  ) : (
                    <tr key={`r${i}`} className="align-middle hover:bg-[#f8fbff] dark:hover:bg-blue-950/20 border-b border-line/60">
                      <td className="px-2.5 py-1.5 text-ink-muted border-r border-line/40 whitespace-nowrap">
                        {(current - 1) * perPage + body.slice(0, i).filter((b) => !b.subtotal).length + 1}
                      </td>
                      {visibleColumns.map((c) => (
                        <td
                          key={c.key}
                          className={`px-2.5 py-1.5 border-r border-line/40 whitespace-nowrap ${
                            isRight(c) ? "text-right tabular-nums" : ""
                          } ${c.key === "itemCode" ? "font-mono text-[12.5px] text-ink-muted" : ""}`}
                        >
                          {c.key === "itemName" ? (
                            <span className="inline-flex items-center gap-1.5 font-medium text-ink">
                              {row.tracking === "BATCH" && (
                                <span title="Batch Item" className="inline-flex items-center text-amber-500 shrink-0">
                                  <LayoutGrid className="size-3.5" />
                                </span>
                              )}
                              <span>{fmt(row[c.key], c.format)}</span>
                            </span>
                          ) : c.key === "closingQty" && typeof row.itemId === "string" && row.itemId ? (
                            <button
                              type="button"
                              onClick={() => openItemDetails(row)}
                              title="View item transaction details"
                              className="font-medium text-ink underline decoration-slate-500/80 underline-offset-2 hover:text-blue-600 hover:decoration-blue-600 cursor-pointer tabular-nums"
                            >
                              {fmt(row[c.key], c.format)}
                            </button>
                          ) : (
                            fmt(row[c.key], c.format)
                          )}
                        </td>
                      ))}
                      <td className="print:hidden" />
                    </tr>
                  )
                )}
            </tbody>
            {!loading && sortedRows.length > 0 && firstTotal >= 0 && (
              <tfoot className="sticky bottom-0 z-10">
                <tr className="border-t-2 border-line bg-surface font-semibold text-xs">
                  <td
                    colSpan={firstTotal + 1}
                    className="px-2.5 py-2 text-right font-bold text-ink border-r border-line/40 whitespace-nowrap"
                  >
                    Grand Total
                  </td>
                  {visibleColumns.slice(firstTotal).map((c) => {
                    const isOut = c.key === "outQty";
                    const val = totals[c.key];
                    const displayVal =
                      isOut && val && Number(val) > 0
                        ? `-${fmt(val, c.format)}`
                        : c.total
                        ? fmt(val, c.format)
                        : "";
                    return (
                      <td
                        key={c.key}
                        className={`border-r border-line/40 px-2.5 py-2 font-bold ${
                          isRight(c) ? "whitespace-nowrap text-right tabular-nums" : ""
                        }`}
                      >
                        {displayVal}
                      </td>
                    );
                  })}
                  <td className="print:hidden" />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* ── Bottom Pagination Bar ── */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5 text-xs text-ink-muted print:hidden shrink-0">
        <div className="flex items-center gap-2.5">
          <select
            value={perPage}
            onChange={(e) => {
              setPerPage(Number(e.target.value));
              setPage(1);
            }}
            className="h-7 rounded-md border border-line bg-surface px-2 text-xs text-ink shadow-2xs focus:outline-none focus:ring-1 focus:ring-blue-500"
          >
            {[25, 50, 100, 200].map((n) => (
              <option key={n} value={n}>
                {n} / page
              </option>
            ))}
          </select>
          <span>
            Showing {sortedRows.length ? (current - 1) * perPage + 1 : 0}–
            {Math.min(current * perPage, sortedRows.length)} of {sortedRows.length}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Previous page"
            disabled={current <= 1}
            onClick={() => setPage(current - 1)}
            className="size-7 rounded-md border border-line bg-surface text-ink-muted shadow-2xs hover:bg-control disabled:opacity-40 flex items-center justify-center transition-colors"
          >
            <ChevronLeft className="size-3.5" />
          </button>
          {getPageNumbers().map((p, idx) =>
            p === "..." ? (
              <span key={`dots-${idx}`} className="size-7 flex items-center justify-center text-ink-faint">
                ...
              </span>
            ) : (
              <button
                key={p}
                type="button"
                onClick={() => setPage(p)}
                className={`size-7 rounded-md text-xs font-semibold flex items-center justify-center transition-colors shadow-2xs ${
                  p === current
                    ? "bg-blue-600 text-white"
                    : "border border-line bg-surface text-ink hover:bg-control"
                }`}
              >
                {p}
              </button>
            )
          )}
          <button
            type="button"
            aria-label="Next page"
            disabled={current >= pages}
            onClick={() => setPage(current + 1)}
            className="size-7 rounded-md border border-line bg-surface text-ink-muted shadow-2xs hover:bg-control disabled:opacity-40 flex items-center justify-center transition-colors"
          >
            <ChevronRight className="size-3.5" />
          </button>
        </div>
      </div>

      {detailTarget && (
        <ItemDetailsModal
          target={detailTarget}
          from={applied.from}
          to={applied.to}
          canExport={perms.export}
          onClose={() => setDetailTarget(null)}
        />
      )}
    </div>
  );
}

type DetailColKey = keyof Pick<
  ItemDetailLine,
  "date" | "reference" | "office" | "warehouse" | "transactionType" | "inQty" | "outQty" | "unitCost" | "balance"
>;

const DETAIL_COLS: { key: DetailColKey; label: string; align?: "right" }[] = [
  { key: "date", label: "Date" },
  { key: "reference", label: "Reference" },
  { key: "office", label: "Office" },
  { key: "warehouse", label: "Warehouse" },
  { key: "transactionType", label: "Transaction Type" },
  { key: "inQty", label: "In Quantity", align: "right" },
  { key: "outQty", label: "Out Quantity", align: "right" },
  { key: "unitCost", label: "Unit Cost", align: "right" },
  { key: "balance", label: "Balance ( QTY )", align: "right" },
];

const fmtQty2 = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 3 });
const fmtCost4 = (n: number) => n.toFixed(4);

const escHtml = (v: string) =>
  v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function ItemDetailsModal({
  target,
  from,
  to,
  canExport,
  onClose,
}: {
  target: {
    itemId: string;
    itemCode: string;
    itemName: string;
    uom: string;
    warehouseIds?: string[];
    officeIds?: string[];
  };
  from: string;
  to: string;
  canExport: boolean;
  onClose: () => void;
}) {
  const [sortCol, setSortCol] = useState<DetailColKey | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [hiddenCols, setHiddenCols] = useState<DetailColKey[]>([]);
  const [colMenuOpen, setColMenuOpen] = useState(false);

  const whKey = (target.warehouseIds ?? []).slice().sort().join(",") || "all";
  const offKey = (target.officeIds ?? []).slice().sort().join(",") || "all";

  const resource = useResource<ItemStockDetails>(
    `inventory-item-details-${target.itemId}-${from}-${to}-${whKey}-${offKey}`,
    () =>
      inventoryApi.itemDetails({
        from,
        to,
        itemId: target.itemId,
        warehouseIds: target.warehouseIds,
        officeIds: target.officeIds,
      }),
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const data = resource.data;
  const itemCode = data?.itemCode || target.itemCode;
  const itemName = data?.itemName || target.itemName;
  const uom = data?.uom || target.uom;

  const visibleCols = useMemo(
    () => DETAIL_COLS.filter((c) => !hiddenCols.includes(c.key)),
    [hiddenCols],
  );

  const rows = useMemo(() => {
    const list = data?.rows ?? [];
    if (!sortCol) return list;
    const numeric = sortCol === "inQty" || sortCol === "outQty" || sortCol === "unitCost" || sortCol === "balance";
    return [...list].sort((a, b) => {
      if (numeric) {
        const diff = Number(a[sortCol]) - Number(b[sortCol]);
        return sortDir === "asc" ? diff : -diff;
      }
      const diff = String(a[sortCol] ?? "").localeCompare(String(b[sortCol] ?? ""));
      return sortDir === "asc" ? diff : -diff;
    });
  }, [data?.rows, sortCol, sortDir]);

  const toggleSort = (key: DetailColKey) => {
    if (sortCol === key) {
      if (sortDir === "asc") setSortDir("desc");
      else {
        setSortCol(null);
        setSortDir("asc");
      }
    } else {
      setSortCol(key);
      setSortDir("asc");
    }
  };

  const toggleCol = (key: DetailColKey) => {
    setHiddenCols((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  const cellText = (row: ItemDetailLine, key: DetailColKey) => {
    if (key === "date") return dmy(row.date);
    if (key === "inQty") return fmtQty2(row.inQty);
    if (key === "outQty") return fmtQty2(row.outQty);
    if (key === "unitCost") return fmtCost4(row.unitCost);
    if (key === "balance") return fmtQty2(row.balance);
    return row[key] || "";
  };

  const exportExcel = () => {
    if (!data) return;
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const csvLines = [
      [`Item Code: ${itemCode}`, `Item Name: ${itemName}`, `UoM: ${uom}`, `Period: ${dmy(from)} to ${dmy(to)}`].map(esc).join(","),
      "",
      DETAIL_COLS.map((c) => c.label).map(esc).join(","),
      ...rows.map((r) => DETAIL_COLS.map((c) => cellText(r, c.key)).map(esc).join(",")),
      [
        "",
        "",
        "",
        "",
        "Total",
        fmtQty2(data.totalInQty),
        fmtQty2(data.totalOutQty),
        "Closing Balance",
        fmtQty2(data.closingQty),
      ]
        .map(esc)
        .join(","),
    ];
    const url = URL.createObjectURL(new Blob([csvLines.join("\n")], { type: "text/csv;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), {
      href: url,
      download: `item_details_${(itemCode || "item").replace(/[^\w-]+/g, "_")}_${to}.csv`,
    });
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportPdf = () => {
    if (!data) return;
    const win = window.open("", "_blank", "width=1000,height=720");
    if (!win) return;
    const head = visibleCols.map((c) => `<th style="text-align:${c.align === "right" ? "right" : "left"}">${escHtml(c.label)}</th>`).join("");
    const bodyHtml = rows
      .map(
        (r) =>
          `<tr>${visibleCols
            .map((c) => `<td style="text-align:${c.align === "right" ? "right" : "left"}">${escHtml(cellText(r, c.key))}</td>`)
            .join("")}</tr>`,
      )
      .join("");
    const footerHtml = `<tr>${visibleCols
      .map((c) => {
        if (c.key === "transactionType") return `<td style="text-align:right;font-weight:700">Total</td>`;
        if (c.key === "inQty") return `<td style="text-align:right;font-weight:700">${escHtml(fmtQty2(data.totalInQty))}</td>`;
        if (c.key === "outQty") return `<td style="text-align:right;font-weight:700">${escHtml(fmtQty2(data.totalOutQty))}</td>`;
        if (c.key === "unitCost") return `<td style="text-align:left;font-weight:700">Closing Balance</td>`;
        if (c.key === "balance") return `<td style="text-align:right;font-weight:700">${escHtml(fmtQty2(data.closingQty))}</td>`;
        return `<td></td>`;
      })
      .join("")}</tr>`;
    win.document.write(`<!doctype html><html><head><title>Item Details - ${escHtml(itemCode)}</title>
      <style>
        ${LETTERHEAD_PRINT_CSS}
        body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; margin: 0; font-size: 12px; }
        .meta { margin-bottom: 14px; font-size: 12px; color: #334155; display: flex; flex-wrap: wrap; gap: 16px; }
        .meta strong { color: #0f172a; }
        table { width: 100%; border-collapse: collapse; }
        th, td { border: 1px solid #dbe4f0; padding: 7px 10px; }
        th { background: #edf3fb; font-weight: 600; color: #334155; }
        tfoot td { background: #f8fafc; border-top: 2px solid #cbd5e1; }
      </style>
    </head><body>
      ${letterheadHtml("Item Details", `${dmy(from)} to ${dmy(to)}`)}
      <div class="meta">
        <span><strong>Item Code :</strong> ${escHtml(itemCode)}</span>
        <span><strong>Item Name :</strong> ${escHtml(itemName)}</span>
        <span><strong>Uom :</strong> ${escHtml(uom)}</span>
        <span><strong>Period :</strong> ${escHtml(dmy(from))} to ${escHtml(dmy(to))}</span>
      </div>
      <table><thead><tr>${head}</tr></thead><tbody>${bodyHtml}</tbody><tfoot>${footerHtml}</tfoot></table>
    </body></html>`);
    win.document.close();
    printWhenReady(win);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="item-details-title"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-3 sm:p-6 backdrop-blur-[1px] print:hidden"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-6xl max-h-[88vh] flex flex-col rounded-xl border border-line/80 bg-surface shadow-2xl overflow-hidden"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-line/70 px-5 py-3.5 shrink-0">
          <h2 id="item-details-title" className="text-[15px] font-bold text-ink">
            Item Details
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close item details"
            className="inline-flex size-7 items-center justify-center rounded-md text-ink-muted hover:bg-control hover:text-ink transition-colors"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 min-h-0 overflow-auto px-5 py-4 space-y-3">
          {/* Top right Excel / PDF buttons */}
          {canExport && (
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={exportExcel}
                disabled={!data || resource.loading}
                className={outlineBtn}
              >
                <FileSpreadsheet className="size-3.5 text-emerald-600" aria-hidden /> Excel
              </button>
              <button
                type="button"
                onClick={exportPdf}
                disabled={!data || resource.loading}
                className={outlineBtn}
              >
                <Printer className="size-3.5 text-ink-muted" aria-hidden /> PDF
              </button>
            </div>
          )}

          {/* Item Metadata Line */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink">
            <span>
              <strong className="font-semibold">Item Code :</strong> {itemCode || "N/A"}
            </span>
            <span>
              <strong className="font-semibold">Item Name :</strong> {itemName || "N/A"}
            </span>
            <span>
              <strong className="font-semibold">Uom :</strong> {uom || "N/A"}
            </span>
          </div>

          {resource.error && (
            <p className="rounded-md border border-rose-200 dark:border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {resource.error.message}
            </p>
          )}

          {/* Detail Table */}
          <div className="relative rounded-lg border border-line/80 bg-surface overflow-hidden">
            {colMenuOpen && (
              <div className="absolute right-2 top-9 z-30 w-48 rounded-lg border border-line bg-surface p-2 shadow-lg text-xs">
                <div className="mb-1.5 flex items-center justify-between border-b border-line pb-1 font-semibold text-ink">
                  <span>Show Columns</span>
                  <button
                    type="button"
                    onClick={() => setColMenuOpen(false)}
                    className="text-ink-muted hover:text-ink"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
                {DETAIL_COLS.map((c) => (
                  <label key={c.key} className="flex items-center gap-2 py-1 cursor-pointer hover:bg-control rounded px-1">
                    <input
                      type="checkbox"
                      checked={!hiddenCols.includes(c.key)}
                      onChange={() => toggleCol(c.key)}
                      className="size-3.5 rounded border-line text-blue-600"
                    />
                    <span className="truncate">{c.label}</span>
                  </label>
                ))}
              </div>
            )}

            <div className="overflow-x-auto max-h-[56vh]">
              <table className="w-full border-collapse text-xs">
                <thead className="sticky top-0 z-10">
                  <tr className="bg-[#edf3fb] dark:bg-blue-950/40 text-[12.5px] font-semibold text-slate-700 dark:text-blue-100 border-b border-line">
                    {visibleCols.map((c) => (
                      <th
                        key={c.key}
                        onClick={() => toggleSort(c.key)}
                        className={`px-3 py-2.5 border-r border-line/60 whitespace-nowrap cursor-pointer select-none hover:bg-blue-100/60 dark:hover:bg-blue-900/30 ${
                          c.align === "right" ? "text-right" : "text-left"
                        }`}
                      >
                        <span className={`inline-flex items-center gap-1.5 ${c.align === "right" ? "flex-row-reverse" : ""}`}>
                          <span>{c.label}</span>
                          <ChevronsUpDown
                            className={`size-3 shrink-0 ${sortCol === c.key ? "text-blue-600" : "text-slate-400"}`}
                          />
                        </span>
                      </th>
                    ))}
                    <th className="px-2 py-2.5 w-9 text-center">
                      <button
                        type="button"
                        onClick={() => setColMenuOpen((o) => !o)}
                        title="Toggle Columns"
                        className="inline-flex size-6 items-center justify-center rounded text-blue-600 hover:bg-blue-100/70 dark:text-blue-400"
                      >
                        <Columns3 className="size-3.5" />
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {resource.loading && (
                    <tr>
                      <td colSpan={visibleCols.length + 1} className="py-10 text-center">
                        <Spinner label="Loading item details…" />
                      </td>
                    </tr>
                  )}
                  {!resource.loading && rows.length === 0 && (
                    <tr>
                      <td colSpan={visibleCols.length + 1} className="py-10 text-center text-ink-faint">
                        No transactions found for this item in the selected period.
                      </td>
                    </tr>
                  )}
                  {!resource.loading &&
                    rows.map((r, idx) => (
                      <tr
                        key={`${r.date}-${r.reference}-${r.transactionType}-${idx}`}
                        className="border-b border-line/60 hover:bg-[#f8fbff] dark:hover:bg-blue-950/20"
                      >
                        {visibleCols.map((c) => (
                          <td
                            key={c.key}
                            className={`px-3 py-2.5 border-r border-line/40 whitespace-nowrap ${
                              c.align === "right" ? "text-right tabular-nums" : "text-left"
                            } ${r.isOpening ? "text-ink" : "text-ink"}`}
                          >
                            {cellText(r, c.key)}
                          </td>
                        ))}
                        <td />
                      </tr>
                    ))}
                </tbody>
                {!resource.loading && data && rows.length > 0 && (
                  <tfoot>
                    <tr className="border-t border-line bg-surface font-bold text-ink">
                      {visibleCols.map((c) => {
                        if (c.key === "transactionType") {
                          return (
                            <td key={c.key} className="px-3 py-3 text-right border-r border-line/40 whitespace-nowrap">
                              Total
                            </td>
                          );
                        }
                        if (c.key === "inQty") {
                          return (
                            <td key={c.key} className="px-3 py-3 text-right tabular-nums border-r border-line/40 whitespace-nowrap">
                              {fmtQty2(data.totalInQty)}
                            </td>
                          );
                        }
                        if (c.key === "outQty") {
                          return (
                            <td key={c.key} className="px-3 py-3 text-right tabular-nums border-r border-line/40 whitespace-nowrap">
                              {fmtQty2(data.totalOutQty)}
                            </td>
                          );
                        }
                        if (c.key === "unitCost") {
                          return (
                            <td key={c.key} className="px-3 py-3 text-left leading-tight border-r border-line/40">
                              Closing
                              <br />
                              Balance
                            </td>
                          );
                        }
                        if (c.key === "balance") {
                          return (
                            <td key={c.key} className="px-3 py-3 text-right tabular-nums border-r border-line/40 whitespace-nowrap">
                              {fmtQty2(data.closingQty)}
                            </td>
                          );
                        }
                        return <td key={c.key} className="px-3 py-3" />;
                      })}
                      <td />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Interactive searchable multi-select with chips (× removes one); empty selection means All when allowAll is true. */
function ChipSelect({
  id,
  label,
  options,
  value,
  onChange,
  disabled = false,
  disabledHint,
  showAllByDefault = false,
  allowAll = true,
  required = false,
  placeholder = "Select…",
}: {
  id: string;
  label: string;
  options: { value: string; label: string }[];
  value: string[];
  onChange: (value: string[]) => void;
  disabled?: boolean;
  disabledHint?: string;
  showAllByDefault?: boolean;
  allowAll?: boolean;
  required?: boolean;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const nameOf = (v: string) => options.find((o) => o.value === v)?.label ?? v;
  const filtered = query.trim()
    ? options.filter((o) => o.label.toLowerCase().includes(query.trim().toLowerCase()))
    : options;

  const toggleOption = (val: string) => {
    if (value.includes(val)) {
      onChange(value.filter((x) => x !== val));
    } else {
      onChange([...value, val]);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <label className={labelCls} htmlFor={id}>
        {label}
        {required && <span className="text-rose-600"> *</span>}
      </label>
      <div
        id={id}
        role="combobox"
        aria-controls={`${id}-listbox`}
        aria-expanded={open}
        aria-haspopup="listbox"
        tabIndex={disabled ? -1 : 0}
        onClick={() => {
          if (!disabled) setOpen((o) => !o);
        }}
        onKeyDown={(e) => {
          if (!disabled && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            setOpen((o) => !o);
          }
        }}
        className={`relative flex min-h-8 flex-wrap items-center gap-1 rounded border border-line bg-surface px-2 py-0.5 pr-7 transition ${
          open ? "ring-1 ring-blue-500 border-blue-500" : ""
        } ${disabled ? "cursor-not-allowed bg-control opacity-60" : "cursor-pointer hover:border-line-strong"}`}
      >
        {value.length === 0 && showAllByDefault && allowAll && !disabled && (
          <span className="inline-flex items-center gap-1 rounded bg-control px-1.5 py-0.5 text-[12px] text-ink">
            <span>All</span>
            <button
              type="button"
              aria-label={`Select specific ${label}`}
              onClick={(e) => {
                e.stopPropagation();
                setOpen(true);
              }}
              className="text-ink-muted hover:text-ink"
            >
              <X className="size-3" />
            </button>
          </span>
        )}
        {value.length === 0 && (!showAllByDefault || !allowAll || disabled) && (
          <span className="text-xs text-ink-faint">{disabled ? disabledHint ?? placeholder : placeholder}</span>
        )}
        {value.map((v) => (
          <span
            key={v}
            className="inline-flex max-w-full items-center gap-1 rounded bg-blue-50 dark:bg-blue-950/60 border border-blue-200/70 dark:border-blue-800 px-1.5 py-0.5 text-[11.5px] font-medium text-blue-700 dark:text-blue-200"
          >
            <span className="truncate max-w-[110px]">{nameOf(v)}</span>
            <button
              type="button"
              aria-label={`Remove ${nameOf(v)}`}
              onClick={(e) => {
                e.stopPropagation();
                onChange(value.filter((x) => x !== v));
              }}
              className="text-blue-600/80 hover:text-blue-800 dark:text-blue-300"
            >
              <X className="size-3" />
            </button>
          </span>
        ))}
        <ChevronDown
          className={`pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 size-3.5 text-ink-muted transition-transform ${
            open ? "rotate-180" : ""
          }`}
        />
      </div>

      {open && !disabled && (
        <div
          id={`${id}-listbox`}
          role="listbox"
          className="absolute left-0 right-0 z-50 mt-1 rounded-md border border-line bg-surface shadow-lg overflow-hidden min-w-[200px]"
        >
          {options.length > 5 && (
            <div className="p-1.5 border-b border-line/70">
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onClick={(e) => e.stopPropagation()}
                placeholder={`Search ${label}...`}
                className="w-full h-7 rounded border border-line bg-canvas px-2 text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
          )}

          <div className="max-h-56 overflow-y-auto py-1 text-xs">
            {allowAll && (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onChange([]);
                    setOpen(false);
                    setQuery("");
                  }}
                  className={`w-full flex items-center justify-between px-2.5 py-1.5 text-left hover:bg-blue-50/70 dark:hover:bg-slate-800 ${
                    value.length === 0 ? "bg-blue-50/60 dark:bg-blue-950/40 font-semibold text-blue-700 dark:text-blue-300" : "text-ink"
                  }`}
                >
                  <span>All ({options.length})</span>
                  {value.length === 0 && <Check className="size-3.5 text-blue-600" />}
                </button>

                <div className="my-1 border-t border-line/60" />
              </>
            )}

            {filtered.length === 0 ? (
              <div className="px-2.5 py-3 text-center text-ink-faint">No options found</div>
            ) : (
              filtered.map((o) => {
                const selected = value.includes(o.value);
                return (
                  <button
                    key={o.value}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleOption(o.value);
                    }}
                    className={`w-full flex items-center gap-2 px-2.5 py-1.5 text-left hover:bg-blue-50/70 dark:hover:bg-slate-800 ${
                      selected ? "bg-blue-50/40 dark:bg-blue-950/30 font-medium text-blue-700 dark:text-blue-300" : "text-ink"
                    }`}
                  >
                    <span
                      className={`size-3.5 shrink-0 rounded border flex items-center justify-center ${
                        selected
                          ? "bg-blue-600 border-blue-600 text-white"
                          : "border-line-strong bg-surface"
                      }`}
                    >
                      {selected && <Check className="size-2.5 stroke-[3]" />}
                    </span>
                    <span className="truncate">{o.label}</span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
