import { Prisma } from "@/generated/prisma/client";
import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { fromDbDate, toDbDate } from "@/features/sales/lib/dates";
import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { type PosAppliedPromotion } from "../schemas/pos.schema";
import { formatSalePaymentLabel, saleMethodBreakdown } from "../lib/payment-splits";
import { LOG_TYPE_LABELS } from "./pos-activity.service";
import { dueLedgerForUnit, getRawPosConfig } from "./pos-config.service";
import { dhakaDayEnd, dhakaDayStart } from "../lib/dhaka-date";
import { getRecipeVariance, getReorderSuggestions } from "./pos-inventory-smart.service";
import { getSettlementReconciliation } from "./pos-payment-gateway.service";

/**
 * POS reports, one per report type of each tab (the iPOS report list). Every report
 * returns columns and rows, so the page renders, exports and prints them the same way.
 */

export type ColumnKind = "text" | "number" | "money" | "percent";
export interface ReportColumn {
  key: string;
  label: string;
  kind: ColumnKind;
  /** Left out of the totals row (rates, ranks, averages). */
  noTotal?: boolean;
}
export type ReportRow = Record<string, string | number>;
export interface ReportResult {
  columns: ReportColumn[];
  rows: ReportRow[];
  totals: Record<string, number>;
  /** Shown above the table, e.g. when the ERP has no data of that kind. */
  note?: string;
}

export const POS_REPORT_TABS = ["POS_SALES_REPORT", "INVENTORY_REPORT", "VAT_REPORT", "DISCOUNT_REPORT", "DATA_LOG_REPORT", "MIS_REPORT"] as const;
export type PosReportTab = (typeof POS_REPORT_TABS)[number];

export const REPORT_TYPES: Record<PosReportTab, { id: string; label: string }[]> = {
  POS_SALES_REPORT: [
    { id: "NET_PROFIT_LOSS", label: "Net Profit/Loss Report" },
    { id: "EXCHANGE_RETURN", label: "Sales Exchange/Return Report" },
    { id: "PAYMENT_BY_COUNTER", label: "Payment Report By Counter" },
    { id: "PAYMENT", label: "Payment Report" },
    { id: "CUSTOMER_ANALYSIS", label: "Customer Analysis" },
    { id: "DISCOUNT_WISE_SALES", label: "Discount Wise Sales Analysis" },
    { id: "SALES_ANALYSIS", label: "Sales Analysis Report" },
    { id: "MOVEMENT", label: "Movement Report" },
    { id: "INVENTORY_MOVEMENT_ANALYSIS", label: "Inventory Movement Analysis" },
    { id: "SALES_GROWTH", label: "Sales Growth Analysis" },
    { id: "CUSTOMER_EVENT", label: "Customer Event Report" },
    { id: "HOURLY_SALES", label: "Hourly Sales Report" },
    { id: "POS_DECLARATIONS", label: "POS Declarations" },
    { id: "POINT_OFFER_ANALYSIS", label: "Point Offer Analysis" },
    { id: "VOUCHER_ANALYSIS", label: "Voucher Analysis Report" },
    { id: "CUSTOMER_ANALYSIS_SUMMARY", label: "Customer Analysis Summary" },
    { id: "BLUETOOTH_CUSTOMER", label: "Bluetooth Registered Customer" },
    { id: "SALES_PERSON", label: "Sales Person Analysis" },
    { id: "CUSTOMER_CREDIT", label: "Customer Credit Report" },
    { id: "DAILY_SALES_COLLECTION", label: "Daily Sales And Collection Summary" },
    { id: "ITEM_PERFORMANCE", label: "Item Performance Analytics" },
    { id: "CUSTOMER_SLAB", label: "Sales Contribution by Customer Slab" },
    { id: "SERVICE_ORDER", label: "Service Order Report" },
    { id: "FOOD_COST_MARGIN", label: "Dish Recipe Food Cost & Margin" },
    { id: "CHANNEL_PERFORMANCE", label: "Order Channel & Delivery Commission" },
    { id: "WAITER_PERFORMANCE", label: "Waiter & Staff Performance" },
    { id: "KITCHEN_PERFORMANCE", label: "Kitchen Prep Time & Late Tokens" },
    { id: "KITCHEN_DISH_TIMES", label: "Kitchen Time by Dish" },
    { id: "GIFT_CARDS", label: "Gift Cards & Store Credit" },
    { id: "SETTLEMENT_RECONCILIATION", label: "Payment Settlement Reconciliation" },
    { id: "INVOICE", label: "Invoice Report" },
  ],
  INVENTORY_REPORT: [
    { id: "ITEM_HISTORY", label: "Item History" },
    { id: "RECIPE_VARIANCE", label: "Recipe Consumption & Wastage Variance" },
    { id: "REORDER_SUGGESTION", label: "Low Stock Reorder Suggestions" },
    { id: "SELLING_PRICE_UPDATE", label: "Selling Price Update" },
    { id: "SUPPLIER_PARTNER", label: "Supplier Analysis Report(Partner)" },
    { id: "SUPPLIER_INTERNAL", label: "Supplier Analysis Report(Internal)" },
    { id: "ITEM_DISPOSAL", label: "Item Disposal Report" },
    { id: "STOCK_ADJUSTMENT", label: "Stock Adjustment Report" },
    { id: "MONTH_ADJUSTMENT", label: "Month Wise Stock Adjustment Summary" },
    { id: "MONTH_DISPOSAL", label: "Month Wise Item Disposal Summary" },
    { id: "STOCK_ANALYSIS", label: "Stock Analysis Report" },
    { id: "AUDIT_ITEM", label: "Audit Item Information" },
    { id: "AUDIT_SUMMARY", label: "Audit Summary Report" },
    { id: "ADJUSTMENT_ANALYSIS", label: "Adjustment Analysis Report" },
    { id: "PARTNER_CONTRIBUTION", label: "Partner Contribution Balance Report" },
    { id: "CATEGORY_ANALYSIS", label: "Category Sub-Category Analysis Report" },
    { id: "EXPIRY", label: "Expiry Report" },
  ],
  VAT_REPORT: [
    { id: "VAT_CODE", label: "VAT Code Wise VAT Report" },
    { id: "DATE_SUMMARY", label: "Date Wise VAT Summary" },
    { id: "DEPARTMENT", label: "VAT Report Department Wise" },
    { id: "CATEGORY", label: "Category Wise" },
    { id: "SUB_CATEGORY", label: "Sub Category Wise" },
    { id: "PURCHASE_SUPPLIER", label: "Purchase Report (Supplier Wise Summary)" },
    { id: "MONTHLY", label: "Vat Monthly Summary Report" },
    { id: "DETAILS_INVOICE", label: "Vat Details Invoice Report" },
  ],
  DISCOUNT_REPORT: [
    { id: "PRODUCT_DISCOUNT", label: "Product Discount" },
    { id: "OFFER_DISCOUNT", label: "Offer & Discount" },
  ],
  DATA_LOG_REPORT: [
    { id: "HOLD_DELETE", label: "Hold Delete" },
    { id: "EXCHANGE_ITEM", label: "Exchange Item" },
    { id: "RETURN_ITEM", label: "Return Item" },
    { id: "SALES_PAGE_CLEAR", label: "Sales Page Clear" },
    { id: "DELETE_ITEM", label: "Delete Item" },
  ],
  MIS_REPORT: [
    { id: "OUTLET_SALES", label: "Outlet wise Sales Data" },
    { id: "OUTLET_DEPARTMENT", label: "Outlet wise Sales Data with Department" },
    { id: "OUTLET_CUSTOMER_COUNT", label: "Outlet wise Customer Count" },
    { id: "OUTLET_BASKET", label: "Outlet wise Average Basket Value" },
    { id: "OUTLET_SUB_DEPARTMENT", label: "Outlet wise Sales Data with Sub Department" },
  ],
};

export const DATA_LOG_VIEW_BY = ["USER", "ITEM", "COUNTER", "CUSTOMER"] as const;

export interface ReportQuery {
  tab: PosReportTab;
  type: string;
  from: string;
  to: string;
  businessUnitId?: string;
  counterId?: string;
  /** Data Log: list the entries, or group them by user / item / counter / customer. */
  viewBy?: (typeof DATA_LOG_VIEW_BY)[number] | "DETAIL";
}

// ── helpers ──────────────────────────────────────────────────────────────────

const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const num = (v: unknown) => Number(v ?? 0) || 0;
const pct = (part: number, whole: number) => (whole > 0 ? r2((part / whole) * 100) : 0);

const col = (key: string, label: string, kind: ColumnKind = "text", noTotal = false): ReportColumn => ({ key, label, kind, noTotal });

function result(columns: ReportColumn[], rows: ReportRow[], note?: string): ReportResult {
  const totals: Record<string, number> = {};
  for (const c of columns) {
    if ((c.kind === "money" || c.kind === "number") && !c.noTotal) {
      totals[c.key] = r2(rows.reduce((t, r) => t + num(r[c.key]), 0));
    }
  }
  return { columns, rows, totals, note };
}

function groupBy<T, V>(list: T[], key: (t: T) => string, init: () => V, add: (acc: V, t: T) => void): Map<string, V> {
  const map = new Map<string, V>();
  for (const t of list) {
    const k = key(t);
    let acc = map.get(k);
    if (!acc) {
      acc = init();
      map.set(k, acc);
    }
    add(acc, t);
  }
  return map;
}


/** Wall-clock parts in Bangladesh time. */
function dhaka(d: Date) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), time: `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}` };
}

function unavailable(what: string): ReportResult {
  return result([col("info", "Information")], [], `${what} This report fills in once that data is recorded in the ERP.`);
}

// ── data ─────────────────────────────────────────────────────────────────────

const saleInclude = {
  counter: { select: { id: true, name: true, warehouse: { select: { name: true, office: { select: { name: true } } } } } },
  lines: {
    include: {
      item: {
        select: {
          id: true,
          code: true,
          name: true,
          uom: true,
          barcode: true,
          purchasePrice: true,
          category: { select: { name: true, parent: { select: { name: true, parent: { select: { name: true } } } } } },
        },
      },
    },
  },
} satisfies Prisma.PosSaleInclude;
type Sale = Prisma.PosSaleGetPayload<{ include: typeof saleInclude }>;
type Line = Sale["lines"][number];

interface StoredPromotions {
  applied?: PosAppliedPromotion[];
  specialDiscount?: number;
  manualDiscount?: number;
  voucherAmount?: number;
  pointsRedeemed?: number;
  pointsAmount?: number;
  pointsEarned?: number;
  amountDue?: number;
  orderType?: string;
  recipeCost?: number;
  stockCost?: number;
  costByItem?: Record<string, number>;
  exemptItemIds?: string[];
}
const promoOf = (s: Sale): StoredPromotions => (s.promotions && typeof s.promotions === "object" && !Array.isArray(s.promotions) ? (s.promotions as StoredPromotions) : {});

/** Department (top category), category and sub-category of an item. */
function categoryPath(item: Line["item"]) {
  const c = item.category;
  if (!c) return { department: "Uncategorised", category: "Uncategorised", subCategory: "-" };
  const chain = [c.name, c.parent?.name, c.parent?.parent?.name].filter((x): x is string => !!x).reverse();
  return { department: chain[0], category: chain[1] ?? chain[0], subCategory: chain[2] ?? (chain.length >= 2 ? c.name : "-") };
}

const customerKey = (s: Sale) => (s.customerMobile?.trim() || s.customerName?.trim() || "").toLowerCase();
const customerLabel = (s: Sale) => [s.customerName?.trim(), s.customerMobile?.trim()].filter(Boolean).join(" · ") || "Walk-in";
const outletOf = (s: Sale) => s.counter.warehouse.office.name;
const paidBy = (s: Sale) => formatSalePaymentLabel(s);

function lineCost(s: Sale, l: Line, fallback: number): number {
  const snapshot = promoOf(s).costByItem?.[l.itemId];
  if (snapshot === undefined) return fallback;
  const qty = s.lines.filter((line) => line.itemId === l.itemId).reduce((sum, line) => sum + num(line.qty), 0);
  return qty > 0 ? snapshot * num(l.qty) / qty : 0;
}

/** VAT of one line: the sale's VAT shared by line amount, none on VAT-discounted lines. */
function lineVat(s: Sale, l: Line): number {
  const exempt = new Set(promoOf(s).exemptItemIds ?? []);
  if (exempt.has(l.itemId)) return 0;
  const base = s.lines.filter((x) => !exempt.has(x.itemId)).reduce((t, x) => t + num(x.amount), 0);
  return base > 0 ? (num(l.amount) / base) * num(s.vatAmount) : 0;
}

/** Bill discount shared by line amount. */
function lineBillDiscount(s: Sale, l: Line): number {
  const sub = num(s.subtotal);
  return sub > 0 ? (num(l.amount) / sub) * num(s.discount) : 0;
}

class ReportContext {
  private salesP?: Promise<Sale[]>;
  constructor(
    readonly unitIds: string[],
    readonly q: ReportQuery,
  ) {}

  sales(): Promise<Sale[]> {
    this.salesP ??= db().posSale.findMany({
      where: {
        businessUnitId: { in: this.unitIds },
        saleDate: { gte: toDbDate(this.q.from), lte: toDbDate(this.q.to) },
        ...(this.q.counterId ? { counterId: this.q.counterId } : {}),
      },
      include: saleInclude,
      orderBy: { soldAt: "asc" },
      take: 20000,
    });
    return this.salesP;
  }

  async completed(): Promise<Sale[]> {
    return (await this.sales()).filter((s) => s.status === "COMPLETED");
  }

  async counterWarehouses(): Promise<string[]> {
    const counters = await db().posCounter.findMany({
      where: { businessUnitId: { in: this.unitIds }, ...(this.q.counterId ? { id: this.q.counterId } : {}) },
      select: { warehouseId: true },
    });
    return [...new Set(counters.map((c) => c.warehouseId))];
  }

  async setupRecords(kind: string) {
    const rows = await db().posSetupRecord.findMany({ where: { businessUnitId: { in: this.unitIds }, kind }, orderBy: [{ sortOrder: "asc" }] });
    return rows.map((r) => ({ key: r.recordKey, data: (r.data ?? {}) as Record<string, unknown> }));
  }
}

// ── POS sales reports ────────────────────────────────────────────────────────

async function itemSalesRows(ctx: ReportContext) {
  const sales = await ctx.completed();
  const lines = sales.flatMap((s) => s.lines.map((l) => ({ s, l })));
  return groupBy(
    lines,
    ({ l }) => l.itemId,
    () => ({ code: "", name: "", category: "", uom: "", qty: 0, gross: 0, discount: 0, net: 0, vat: 0, cost: 0, invoices: new Set<string>() }),
    (acc, { s, l }) => {
      acc.code = l.item.code;
      acc.name = l.item.name;
      acc.category = categoryPath(l.item).category;
      acc.uom = l.item.uom;
      acc.qty += num(l.qty);
      acc.gross += num(l.qty) * num(l.rate);
      const billDisc = lineBillDiscount(s, l);
      acc.discount += num(l.discount) + billDisc;
      acc.net += num(l.amount) - billDisc;
      acc.vat += lineVat(s, l);
      acc.cost += lineCost(s, l, num(l.qty) * num(l.item.purchasePrice));
      acc.invoices.add(s.id);
    },
  );
}

async function salesReport(ctx: ReportContext, type: string): Promise<ReportResult> {
  switch (type) {
    case "NET_PROFIT_LOSS": {
      const rows = [...(await itemSalesRows(ctx)).values()]
        .map((a) => ({ code: a.code, name: a.name, category: a.category, qty: r3(a.qty), sales: r2(a.net), cost: r2(a.cost), profit: r2(a.net - a.cost), margin: pct(a.net - a.cost, a.net) }))
        .sort((x, y) => y.profit - x.profit);
      return result(
        [col("code", "Item Code"), col("name", "Item Name"), col("category", "Category"), col("qty", "Qty", "number"), col("sales", "Net Sales", "money"), col("cost", "Cost (purchase price)", "money"), col("profit", "Profit/Loss", "money"), col("margin", "Margin %", "percent")],
        rows,
        "Cost is captured when sold; older bills use the current item purchase price.",
      );
    }
    case "EXCHANGE_RETURN": {
      const voided = (await ctx.sales()).filter((s) => s.status === "VOIDED");
      const credits = await db().posSaleReturn.findMany({
        where: {
          businessUnitId: { in: ctx.unitIds },
          ...(ctx.q.counterId ? { counterId: ctx.q.counterId } : {}),
          returnDate: { gte: toDbDate(ctx.q.from), lte: toDbDate(ctx.q.to) },
        },
        select: {
          number: true,
          createdAt: true,
          refundAmount: true,
          refundMethod: true,
          reason: true,
          createdBy: true,
          counterId: true,
          lines: { select: { qty: true } },
          sale: { select: { number: true, customerName: true, customerMobile: true } },
        },
      });
      const counterNames = new Map(
        (await db().posCounter.findMany({ where: { id: { in: [...new Set(credits.map((c) => c.counterId))] } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]),
      );
      return result(
        [col("date", "Date"), col("kind", "Type"), col("number", "Invoice"), col("creditNote", "Credit Note"), col("counter", "Counter"), col("customer", "Customer"), col("qty", "Qty", "number"), col("amount", "Amount", "money"), col("refund", "Refund By"), col("reason", "Reason"), col("by", "Returned By")],
        [
          ...voided.map((s) => ({
            date: s.voidedAt ? dhaka(s.voidedAt).time : fromDbDate(s.saleDate),
            kind: "Void",
            number: s.number,
            creditNote: "",
            counter: s.counter.name,
            customer: customerLabel(s),
            qty: r3(s.lines.reduce((t, l) => t + num(l.qty), 0)),
            amount: num(s.total),
            refund: "",
            reason: s.voidReason ?? "",
            by: s.voidedBy ?? "",
          })),
          ...credits.map((c) => ({
            date: dhaka(c.createdAt).time,
            kind: "Part return",
            number: c.sale.number,
            creditNote: c.number,
            counter: counterNames.get(c.counterId) ?? "",
            customer: c.sale.customerName || c.sale.customerMobile || "Walk-in",
            qty: r3(c.lines.reduce((t, l) => t + num(l.qty), 0)),
            amount: num(c.refundAmount),
            refund: c.refundMethod === "VOUCHER" ? "Store credit" : c.refundMethod === "DUE" ? "Due reduced" : c.refundMethod,
            reason: c.reason,
            by: c.createdBy,
          })),
        ].sort((a, b) => String(a.date).localeCompare(String(b.date))),
        "A voided sale returns all its items to stock. A part return (credit note) refunds its share of the bill; cooked food is not restocked.",
      );
    }
    case "GIFT_CARDS": {
      const cards = await db().posGiftCard.findMany({
        where: { businessUnitId: { in: ctx.unitIds } },
        select: { code: true, initialValue: true, balance: true, status: true, customerName: true, customerMobile: true, expiresOn: true, createdAt: true },
        orderBy: { createdAt: "desc" },
      });
      return result(
        [col("code", "Card"), col("customer", "Customer"), col("issued", "Issued"), col("expires", "Expires"), col("status", "Status"), col("initial", "Value", "money"), col("used", "Spent", "money"), col("balance", "Balance (Owed)", "money")],
        cards.map((c) => ({
          code: c.code,
          customer: c.customerName || c.customerMobile || "",
          issued: dhaka(c.createdAt).date,
          expires: c.expiresOn ? fromDbDate(c.expiresOn) : "",
          status: c.status,
          initial: num(c.initialValue),
          used: r2(num(c.initialValue) - num(c.balance)),
          balance: num(c.balance),
        })),
        "All gift cards and store credit of the unit (not limited to the dates). The balance is owed to card holders.",
      );
    }
    case "PAYMENT_BY_COUNTER":
    case "PAYMENT": {
      const sales = await ctx.completed();
      const byCounter = type === "PAYMENT_BY_COUNTER";
      const g = groupBy(
        sales,
        (s) => (byCounter ? `${s.counter.name}|${paidBy(s)}` : paidBy(s)),
        () => ({ counter: "", method: "", invoices: 0, total: 0, voucher: 0, points: 0, collected: 0 }),
        (a, s) => {
          const p = promoOf(s);
          a.counter = s.counter.name;
          a.method = paidBy(s);
          a.invoices += 1;
          a.total += num(s.total);
          a.voucher += num(p.voucherAmount);
          a.points += num(p.pointsAmount);
          a.collected += p.amountDue === undefined ? num(s.total) : num(p.amountDue);
        },
      );
      return result(
        [
          ...(byCounter ? [col("counter", "Counter")] : []),
          col("method", "Payment Method"),
          col("invoices", "Invoices", "number"),
          col("total", "Bill Total", "money"),
          col("voucher", "Paid by Voucher", "money"),
          col("points", "Paid by Points", "money"),
          col("collected", "Collected", "money"),
        ],
        [...g.values()].map((a) => ({ ...a, total: r2(a.total), voucher: r2(a.voucher), points: r2(a.points), collected: r2(a.collected) })),
      );
    }
    case "CUSTOMER_ANALYSIS": {
      const sales = (await ctx.completed()).filter((s) => customerKey(s));
      const g = groupBy(
        sales,
        customerKey,
        () => ({ customer: "", visits: 0, qty: 0, amount: 0, first: "", last: "" }),
        (a, s) => {
          const at = dhaka(s.soldAt).time;
          a.customer = customerLabel(s);
          a.visits += 1;
          a.qty += s.lines.reduce((t, l) => t + num(l.qty), 0);
          a.amount += num(s.total);
          a.first = a.first && a.first < at ? a.first : at;
          a.last = a.last > at ? a.last : at;
        },
      );
      return result(
        [col("customer", "Customer"), col("visits", "Visits", "number"), col("qty", "Items", "number"), col("amount", "Amount", "money"), col("avg", "Average Bill", "money", true), col("first", "First Visit"), col("last", "Last Visit")],
        [...g.values()].sort((x, y) => y.amount - x.amount).map((a) => ({ ...a, qty: r3(a.qty), amount: r2(a.amount), avg: r2(a.amount / a.visits) })),
        "Customers are told apart by mobile number (or name); walk-in sales are left out.",
      );
    }
    case "DISCOUNT_WISE_SALES": {
      const sales = await ctx.completed();
      const rows: { name: string; kind: string; invoices: Set<string>; sales: number; discount: number }[] = [];
      const add = (name: string, kind: string, s: Sale, discount: number) => {
        let r = rows.find((x) => x.name === name && x.kind === kind);
        if (!r) rows.push((r = { name, kind, invoices: new Set(), sales: 0, discount: 0 }));
        if (!r.invoices.has(s.id)) r.sales += num(s.total);
        r.invoices.add(s.id);
        r.discount += discount;
      };
      for (const s of sales) {
        const p = promoOf(s);
        for (const a of p.applied ?? []) if (a.kind === "PRODUCT_DISCOUNT" || a.kind === "SPECIAL_DISCOUNT") add(a.name, a.kind === "PRODUCT_DISCOUNT" ? "Product discount" : "Special discount", s, num(a.amount));
        const manual = num(p.manualDiscount ?? (p.applied ? 0 : s.discount));
        const lineManual = s.lines.reduce((t, l) => t + num(l.discount), 0) - (p.applied ?? []).filter((a) => a.kind === "PRODUCT_DISCOUNT").reduce((t, a) => t + num(a.amount), 0);
        if (manual > 0) add("Cashier invoice discount", "Manual", s, manual);
        if (lineManual > 0.004) add("Cashier line discount", "Manual", s, lineManual);
      }
      return result(
        [col("name", "Discount / Offer"), col("kind", "Type"), col("invoices", "Invoices", "number"), col("sales", "Sales", "money"), col("discount", "Discount Given", "money")],
        rows.map((r) => ({ name: r.name, kind: r.kind, invoices: r.invoices.size, sales: r2(r.sales), discount: r2(r.discount) })).sort((x, y) => y.discount - x.discount),
      );
    }
    case "SALES_ANALYSIS": {
      const rows = [...(await itemSalesRows(ctx)).values()]
        .map((a) => ({ code: a.code, name: a.name, category: a.category, uom: a.uom, qty: r3(a.qty), gross: r2(a.gross), discount: r2(a.discount), net: r2(a.net), vat: r2(a.vat), total: r2(a.net + a.vat), invoices: a.invoices.size }))
        .sort((x, y) => y.net - x.net);
      return result(
        [col("code", "Item Code"), col("name", "Item Name"), col("category", "Category"), col("uom", "UoM"), col("qty", "Qty", "number"), col("gross", "Gross", "money"), col("discount", "Discount", "money"), col("net", "Net Sales", "money"), col("vat", "VAT", "money"), col("total", "Total", "money"), col("invoices", "Invoices", "number")],
        rows,
      );
    }
    case "MOVEMENT":
    case "INVENTORY_MOVEMENT_ANALYSIS":
      return movementReport(ctx, type === "INVENTORY_MOVEMENT_ANALYSIS");
    case "SALES_GROWTH": {
      const days = Math.round((Date.parse(ctx.q.to) - Date.parse(ctx.q.from)) / 86400000) + 1;
      const prevTo = new Date(Date.parse(ctx.q.from) - 86400000).toISOString().slice(0, 10);
      const prevFrom = new Date(Date.parse(ctx.q.from) - days * 86400000).toISOString().slice(0, 10);
      const prev = await db().posSale.findMany({
        where: { businessUnitId: { in: ctx.unitIds }, status: "COMPLETED", saleDate: { gte: toDbDate(prevFrom), lte: toDbDate(prevTo) }, ...(ctx.q.counterId ? { counterId: ctx.q.counterId } : {}) },
        select: { counterId: true, total: true, counter: { select: { name: true } } },
      });
      const cur = await ctx.completed();
      const names = new Map<string, string>();
      const curBy = new Map<string, { amount: number; invoices: number }>();
      const prevBy = new Map<string, { amount: number; invoices: number }>();
      for (const s of cur) {
        names.set(s.counterId, s.counter.name);
        const a = curBy.get(s.counterId) ?? { amount: 0, invoices: 0 };
        a.amount += num(s.total);
        a.invoices += 1;
        curBy.set(s.counterId, a);
      }
      for (const s of prev) {
        names.set(s.counterId, s.counter.name);
        const a = prevBy.get(s.counterId) ?? { amount: 0, invoices: 0 };
        a.amount += num(s.total);
        a.invoices += 1;
        prevBy.set(s.counterId, a);
      }
      return result(
        [col("counter", "Counter"), col("prevInvoices", "Invoices (previous)", "number"), col("prevAmount", `Sales ${prevFrom} – ${prevTo}`, "money"), col("invoices", "Invoices (this period)", "number"), col("amount", "Sales this period", "money"), col("growth", "Growth", "money"), col("growthPct", "Growth %", "percent")],
        [...names].map(([id, counter]) => {
          const c = curBy.get(id) ?? { amount: 0, invoices: 0 };
          const p = prevBy.get(id) ?? { amount: 0, invoices: 0 };
          return { counter, prevInvoices: p.invoices, prevAmount: r2(p.amount), invoices: c.invoices, amount: r2(c.amount), growth: r2(c.amount - p.amount), growthPct: p.amount > 0 ? pct(c.amount - p.amount, p.amount) : 0 };
        }),
        `Compared with the ${days} day(s) before the chosen period.`,
      );
    }
    case "CUSTOMER_EVENT":
      return unavailable("The ERP keeps no customer birthdays or anniversaries for POS customers.");
    case "HOURLY_SALES": {
      const g = groupBy(
        await ctx.completed(),
        (s) => String(dhaka(s.soldAt).hour).padStart(2, "0"),
        () => ({ invoices: 0, qty: 0, amount: 0 }),
        (a, s) => {
          a.invoices += 1;
          a.qty += s.lines.reduce((t, l) => t + num(l.qty), 0);
          a.amount += num(s.total);
        },
      );
      return result(
        [col("hour", "Hour"), col("invoices", "Invoices", "number"), col("qty", "Items", "number"), col("amount", "Sales", "money"), col("avg", "Average Bill", "money", true)],
        [...g].sort(([a], [b]) => a.localeCompare(b)).map(([h, a]) => ({ hour: `${h}:00 – ${h}:59`, invoices: a.invoices, qty: r3(a.qty), amount: r2(a.amount), avg: r2(a.amount / a.invoices) })),
      );
    }
    case "POS_DECLARATIONS": {
      const g = groupBy(
        await ctx.completed(),
        (s) => `${dhaka(s.soldAt).date}|${s.counter.name}|${s.createdBy}`,
        () => ({ date: "", counter: "", cashier: "", invoices: 0, CASH: 0, CARD: 0, MFS: 0, VOUCHER: 0, DUE: 0, total: 0 }),
        (a, s) => {
          const p = promoOf(s);
          a.date = dhaka(s.soldAt).date;
          a.counter = s.counter.name;
          a.cashier = s.createdBy;
          a.invoices += 1;
          const b = saleMethodBreakdown(s);
          a.CASH += b.CASH;
          a.CARD += b.CARD;
          a.MFS += b.MFS;
          a.VOUCHER += b.VOUCHER + num(p.voucherAmount) + num(p.pointsAmount);
          a.DUE += b.DUE;
          a.total += num(s.total);
        },
      );
      return result(
        [col("date", "Date"), col("counter", "Counter"), col("cashier", "Cashier"), col("invoices", "Invoices", "number"), col("CASH", "Cash to Declare", "money"), col("CARD", "Card", "money"), col("MFS", "MFS", "money"), col("VOUCHER", "Voucher / Points", "money"), col("DUE", "Due / Credit", "money"), col("total", "Bill Total", "money")],
        [...g.values()].map((a) => ({ ...a, CASH: r2(a.CASH), CARD: r2(a.CARD), MFS: r2(a.MFS), VOUCHER: r2(a.VOUCHER), DUE: r2(a.DUE), total: r2(a.total) })),
        "What each cashier collected per day and counter: the cash column is what the cash drawer should hold.",
      );
    }
    case "POINT_OFFER_ANALYSIS": {
      const sales = await ctx.completed();
      const g = new Map<string, { offer: string; earnedInvoices: number; earned: number; redeemedInvoices: number; redeemed: number; redeemedValue: number; customers: Set<string> }>();
      for (const s of sales) {
        for (const a of promoOf(s).applied ?? []) {
          if (a.kind !== "POINTS_EARNED" && a.kind !== "POINTS_REDEEMED") continue;
          const r = g.get(a.recordId) ?? { offer: a.name, earnedInvoices: 0, earned: 0, redeemedInvoices: 0, redeemed: 0, redeemedValue: 0, customers: new Set<string>() };
          if (a.kind === "POINTS_EARNED") {
            r.earnedInvoices += 1;
            r.earned += num(a.points);
          } else {
            r.redeemedInvoices += 1;
            r.redeemed += num(a.points);
            r.redeemedValue += num(a.amount);
          }
          if (customerKey(s)) r.customers.add(customerKey(s));
          g.set(a.recordId, r);
        }
      }
      return result(
        [col("offer", "Point Offer"), col("customers", "Customers", "number"), col("earnedInvoices", "Invoices Earning", "number"), col("earned", "Points Earned", "number"), col("redeemedInvoices", "Invoices Redeeming", "number"), col("redeemed", "Points Redeemed", "number"), col("redeemedValue", "Redeemed Value", "money")],
        [...g.values()].map((r) => ({ ...r, customers: r.customers.size, redeemedValue: r2(r.redeemedValue) })),
      );
    }
    case "VOUCHER_ANALYSIS": {
      const [sales, vouchers] = await Promise.all([ctx.completed(), ctx.setupRecords("VOUCHER")]);
      const used = new Map<string, { uses: number; amount: number }>();
      for (const s of sales)
        for (const a of promoOf(s).applied ?? [])
          if (a.kind === "VOUCHER") {
            const u = used.get(a.recordId) ?? { uses: 0, amount: 0 };
            u.uses += 1;
            u.amount += num(a.amount);
            used.set(a.recordId, u);
          }
      return result(
        [col("code", "Voucher Code"), col("type", "Type"), col("amount", "Voucher Amount", "money"), col("count", "Uses Allowed", "number"), col("usesInPeriod", "Used in Period", "number"), col("amountInPeriod", "Redeemed in Period", "money"), col("usedTotal", "Redeemed Overall", "money"), col("pending", "Balance", "money"), col("expiry", "Expiry"), col("status", "Status")],
        vouchers.map((v) => {
          const u = used.get(v.key) ?? { uses: 0, amount: 0 };
          return {
            code: String(v.data.voucherCode ?? ""),
            type: String(v.data.voucherType ?? ""),
            amount: num(v.data.amount),
            count: num(v.data.count),
            usesInPeriod: u.uses,
            amountInPeriod: r2(u.amount),
            usedTotal: num(v.data.usedAmount),
            pending: v.data.pendingAmount === undefined ? num(v.data.amount) : num(v.data.pendingAmount),
            expiry: String(v.data.expiryDate ?? ""),
            status: String(v.data.status ?? ""),
          };
        }),
      );
    }
    case "CUSTOMER_ANALYSIS_SUMMARY": {
      const sales = await ctx.completed();
      const known = sales.filter((s) => customerKey(s));
      const firstSeen = known.length
        ? await db().posSale.groupBy({
            by: ["customerMobile"],
            where: { businessUnitId: { in: ctx.unitIds }, status: "COMPLETED", customerMobile: { in: [...new Set(known.map((s) => s.customerMobile).filter((m): m is string => !!m))] } },
            _min: { saleDate: true },
          })
        : [];
      const newCustomers = new Set(firstSeen.filter((f) => f._min.saleDate && fromDbDate(f._min.saleDate) >= ctx.q.from).map((f) => f.customerMobile));
      const customers = new Set(known.map(customerKey));
      const repeat = [...groupBy(known, customerKey, () => ({ n: 0 }), (a) => (a.n += 1)).values()].filter((a) => a.n > 1).length;
      const total = sales.reduce((t, s) => t + num(s.total), 0);
      const knownTotal = known.reduce((t, s) => t + num(s.total), 0);
      const rows: ReportRow[] = [
        { measure: "Invoices", value: sales.length },
        { measure: "Invoices with a customer", value: known.length },
        { measure: "Walk-in invoices", value: sales.length - known.length },
        { measure: "Customers", value: customers.size },
        { measure: "New customers (first purchase in the period, by mobile)", value: newCustomers.size },
        { measure: "Repeat customers (2+ visits in the period)", value: repeat },
        { measure: "Sales to known customers", value: r2(knownTotal) },
        { measure: "Share of sales to known customers %", value: pct(knownTotal, total) },
        { measure: "Average bill (all)", value: sales.length ? r2(total / sales.length) : 0 },
      ];
      return result([col("measure", "Measure"), col("value", "Value", "number", true)], rows);
    }
    case "BLUETOOTH_CUSTOMER":
      return unavailable("No Bluetooth customer registration is recorded by the ERP terminal.");
    case "SALES_PERSON": {
      const g = groupBy(
        await ctx.completed(),
        (s) => s.createdBy,
        () => ({ person: "", invoices: 0, qty: 0, discount: 0, amount: 0 }),
        (a, s) => {
          a.person = s.createdBy;
          a.invoices += 1;
          a.qty += s.lines.reduce((t, l) => t + num(l.qty), 0);
          a.discount += num(s.discount) + s.lines.reduce((t, l) => t + num(l.discount), 0);
          a.amount += num(s.total);
        },
      );
      const total = [...g.values()].reduce((t, a) => t + a.amount, 0);
      return result(
        [col("person", "Sales Person (cashier)"), col("invoices", "Invoices", "number"), col("qty", "Items", "number"), col("discount", "Discount Given", "money"), col("amount", "Sales", "money"), col("avg", "Average Bill", "money", true), col("share", "Share %", "percent")],
        [...g.values()].sort((x, y) => y.amount - x.amount).map((a) => ({ ...a, qty: r3(a.qty), discount: r2(a.discount), amount: r2(a.amount), avg: r2(a.amount / a.invoices), share: pct(a.amount, total) })),
      );
    }
    case "CUSTOMER_CREDIT": {
      // Due / Credit given in the period, beside each customer's outstanding balance today.
      const key = (v: string) => v.replace(/\s+/g, "").toLowerCase();
      const period = new Map<string, { bills: number; due: number }>();
      for (const s of await ctx.completed()) {
        const due = saleMethodBreakdown(s).DUE;
        if (due <= 0.004) continue;
        const k = key(s.customerMobile?.trim() || s.customerName?.trim() || "");
        if (!k) continue;
        const cur = period.get(k) ?? { bills: 0, due: 0 };
        cur.bills += 1;
        cur.due += due;
        period.set(k, cur);
      }
      const ledger = (await Promise.all(ctx.unitIds.map((id) => dueLedgerForUnit(id)))).flat();
      return result(
        [
          col("name", "Customer"),
          col("mobile", "Mobile"),
          col("bills", "Due Bills (period)", "number"),
          col("periodDue", "Due Given (period)", "money"),
          col("dueTotal", "Total Due Given", "money"),
          col("collected", "Total Collected", "money"),
          col("balance", "Outstanding", "money"),
          col("lastSale", "Last Due Bill"),
        ],
        ledger
          .filter((c) => c.balance > 0.004 || period.has(key(c.mobile)))
          .map((c) => {
            const p = period.get(key(c.mobile));
            return {
              name: c.name,
              mobile: /\d/.test(c.mobile) ? c.mobile : "",
              bills: p?.bills ?? 0,
              periodDue: r2(p?.due ?? 0),
              dueTotal: r2(c.dueTotal),
              collected: r2(c.collectedTotal),
              balance: r2(c.balance),
              lastSale: dhaka(new Date(c.lastSaleAt)).time,
            };
          }),
        ctx.q.counterId ? "Balances are per business unit (all counters); the period columns follow the counter filter." : undefined,
      );
    }
    case "DAILY_SALES_COLLECTION": {
      const g = groupBy(
        await ctx.sales(),
        (s) => fromDbDate(s.saleDate),
        () => ({ invoices: 0, voided: 0, gross: 0, discount: 0, vat: 0, total: 0, cash: 0, card: 0, mfs: 0, voucher: 0, due: 0 }),
        (a, s) => {
          if (s.status !== "COMPLETED") {
            a.voided += 1;
            return;
          }
          const p = promoOf(s);
          a.invoices += 1;
          a.gross += num(s.subtotal) + s.lines.reduce((t, l) => t + num(l.discount), 0);
          a.discount += num(s.discount) + s.lines.reduce((t, l) => t + num(l.discount), 0);
          a.vat += num(s.vatAmount);
          a.total += num(s.total);
          const b = saleMethodBreakdown(s);
          a.cash += b.CASH;
          a.card += b.CARD;
          a.mfs += b.MFS;
          a.voucher += b.VOUCHER + num(p.voucherAmount) + num(p.pointsAmount);
          a.due += b.DUE;
        },
      );
      return result(
        [col("date", "Date"), col("invoices", "Invoices", "number"), col("voided", "Voided", "number"), col("gross", "Gross", "money"), col("discount", "Discount", "money"), col("vat", "VAT", "money"), col("total", "Net Sales", "money"), col("cash", "Cash", "money"), col("card", "Card", "money"), col("mfs", "MFS", "money"), col("voucher", "Voucher / Points", "money"), col("due", "Due / Credit", "money")],
        [...g].sort(([a], [b]) => a.localeCompare(b)).map(([date, a]) => ({ date, invoices: a.invoices, voided: a.voided, gross: r2(a.gross), discount: r2(a.discount), vat: r2(a.vat), total: r2(a.total), cash: r2(a.cash), card: r2(a.card), mfs: r2(a.mfs), voucher: r2(a.voucher), due: r2(a.due) })),
      );
    }
    case "ITEM_PERFORMANCE": {
      const list = [...(await itemSalesRows(ctx)).values()].sort((x, y) => y.net - x.net);
      const total = list.reduce((t, a) => t + a.net, 0);
      let running = 0;
      return result(
        [col("rank", "Rank", "number", true), col("code", "Item Code"), col("name", "Item Name"), col("category", "Category"), col("qty", "Qty", "number"), col("net", "Net Sales", "money"), col("avgPrice", "Avg. Price", "money", true), col("invoices", "Invoices", "number"), col("share", "Share %", "percent"), col("abc", "ABC Class")],
        list.map((a, i) => {
          running += a.net;
          const cumulative = pct(running, total);
          return { rank: i + 1, code: a.code, name: a.name, category: a.category, qty: r3(a.qty), net: r2(a.net), avgPrice: a.qty > 0 ? r2(a.net / a.qty) : 0, invoices: a.invoices.size, share: pct(a.net, total), abc: cumulative <= 80 ? "A" : cumulative <= 95 ? "B" : "C" };
        }),
        "ABC: items making the first 80% of sales are A, the next 15% B, the rest C.",
      );
    }
    case "CUSTOMER_SLAB": {
      const slabs = [0, 500, 1000, 2000, 5000, 10000, Infinity];
      const sales = await ctx.completed();
      const total = sales.reduce((t, s) => t + num(s.total), 0);
      return result(
        [col("slab", "Bill Amount Slab"), col("invoices", "Invoices", "number"), col("customers", "Customers", "number"), col("amount", "Sales", "money"), col("share", "Contribution %", "percent")],
        slabs.slice(0, -1).map((lo, i) => {
          const hi = slabs[i + 1];
          const inSlab = sales.filter((s) => num(s.total) >= lo && num(s.total) < hi);
          const amount = inSlab.reduce((t, s) => t + num(s.total), 0);
          return { slab: hi === Infinity ? `${lo.toLocaleString()} and above` : `${lo.toLocaleString()} – ${(hi - 0.01).toLocaleString()}`, invoices: inSlab.length, customers: new Set(inSlab.map(customerKey).filter(Boolean)).size, amount: r2(amount), share: pct(amount, total) };
        }),
      );
    }
    case "SERVICE_ORDER": {
      const sales = (await ctx.completed()).filter((s) => s.tableRef);
      return result(
        [col("date", "Date"), col("number", "Invoice"), col("table", "Table"), col("counter", "Counter"), col("customer", "Customer"), col("waiter", "Served By"), col("qty", "Items", "number"), col("amount", "Amount", "money")],
        sales.map((s) => ({ date: dhaka(s.soldAt).time, number: s.number, table: s.tableRef ?? "", counter: s.counter.name, customer: customerLabel(s), waiter: s.createdBy, qty: r3(s.lines.reduce((t, l) => t + num(l.qty), 0)), amount: num(s.total) })),
        "Table-service sales (sales with a table).",
      );
    }
    case "FOOD_COST_MARGIN": {
      const [sales, recipes, allItems] = await Promise.all([
        ctx.completed(),
        ctx.setupRecords("RECIPE"),
        db().item.findMany({ where: { businessUnitId: { in: ctx.unitIds } }, select: { id: true, purchasePrice: true } }),
      ]);
      const ingPrice = new Map(allItems.map((i) => [i.id, num(i.purchasePrice)]));
      const dishUnitCost = new Map<string, number>();
      for (const r of recipes) {
        const d = (r.data ?? {}) as Record<string, unknown>;
        if (String(d.status ?? "Active").toLowerCase() === "inactive") continue;
        const dishId = typeof d.dishItemId === "string" ? d.dishItemId : "";
        const ings = Array.isArray(d.ingredients) ? d.ingredients : [];
        if (!dishId) continue;
        let cost = 0;
        for (const x of ings) {
          if (!x || typeof x !== "object") continue;
          const row = x as { itemId?: unknown; qty?: unknown; unitCost?: unknown };
          const id = typeof row.itemId === "string" ? row.itemId : "";
          const qty = num(row.qty);
          cost += qty * (ingPrice.get(id) ?? num(row.unitCost));
        }
        dishUnitCost.set(dishId, r2(cost));
      }
      const g = new Map<string, { code: string; name: string; category: string; qty: number; net: number; cost: number }>();
      for (const s of sales) {
        for (const l of s.lines) {
          const cur = g.get(l.itemId) ?? {
            code: l.item.code,
            name: l.item.name,
            category: categoryPath(l.item).category,
            qty: 0,
            net: 0,
            cost: 0,
          };
          const q = num(l.qty);
          const unitCost = dishUnitCost.get(l.itemId) ?? num(l.item.purchasePrice);
          cur.qty += q;
          cur.net += num(l.amount) - lineBillDiscount(s, l);
          cur.cost += lineCost(s, l, q * unitCost);
          g.set(l.itemId, cur);
        }
      }
      const rows = [...g.values()]
        .map((a) => {
          const profit = r2(a.net - a.cost);
          return {
            code: a.code,
            name: a.name,
            category: a.category,
            qty: r3(a.qty),
            sales: r2(a.net),
            cost: r2(a.cost),
            profit,
            foodCostPct: pct(a.cost, a.net),
            marginPct: pct(profit, a.net),
          };
        })
        .sort((a, b) => b.profit - a.profit);
      return result(
        [
          col("code", "Code"),
          col("name", "Dish"),
          col("category", "Category"),
          col("qty", "Qty Sold", "number"),
          col("sales", "Net Sales", "money"),
          col("cost", "Recipe Cost", "money"),
          col("profit", "Gross Profit", "money"),
          col("foodCostPct", "Food Cost %", "percent", true),
          col("marginPct", "Margin %", "percent", true),
        ],
        rows,
        "Calculated from POS Setup › Dish Recipes when configured, otherwise item purchase price.",
      );
    }
    case "CHANNEL_PERFORMANCE": {
      const [sales, cfgs] = await Promise.all([ctx.completed(), ctx.setupRecords("POS_CONFIG")]);
      const cfg = (cfgs[0] ?? {}) as { foodpandaCommissionPct?: number; pathaoCommissionPct?: number };
      const fpPct = Math.max(0, Math.min(100, num(cfg.foodpandaCommissionPct ?? 22)));
      const ptPct = Math.max(0, Math.min(100, num(cfg.pathaoCommissionPct ?? 18)));
      const labelOf = (ot: string) =>
        ({ DINE_IN: "Dine in", PICKUP: "Pick up", DELIVERY: "Own Delivery", FOODPANDA: "Foodpanda", PATHAO: "Pathao Food" }[ot] ?? ot);
      const detect = (s: Sale) => {
        const p = promoOf(s).orderType;
        if (p) return p;
        const ref = (s.tableRef ?? "").toLowerCase();
        if (ref.includes("foodpanda")) return "FOODPANDA";
        if (ref.includes("pathao")) return "PATHAO";
        if (ref.includes("delivery")) return "DELIVERY";
        if (ref.includes("pick")) return "PICKUP";
        return "DINE_IN";
      };
      const g = new Map<string, { channel: string; bills: number; gross: number; commission: number; net: number }>();
      for (const s of sales) {
        const ot = detect(s);
        const cur = g.get(ot) ?? { channel: labelOf(ot), bills: 0, gross: 0, commission: 0, net: 0 };
        const total = num(s.total);
        const rate = ot === "FOODPANDA" ? fpPct : ot === "PATHAO" ? ptPct : 0;
        const comm = r2((total * rate) / 100);
        cur.bills += 1;
        cur.gross += total;
        cur.commission += comm;
        cur.net += total - comm;
        g.set(ot, cur);
      }
      return result(
        [
          col("channel", "Order Channel"),
          col("bills", "Bills", "number"),
          col("gross", "Gross Sales", "money"),
          col("commission", "Platform Commission", "money"),
          col("net", "Net Revenue", "money"),
        ],
        [...g.values()].map((r) => ({ ...r, gross: r2(r.gross), commission: r2(r.commission), net: r2(r.net) })).sort((a, b) => b.gross - a.gross),
      );
    }
    case "WAITER_PERFORMANCE": {
      const fromAt = dhakaDayStart(ctx.q.from);
      const toAt = new Date(dhakaDayEnd(ctx.q.to).getTime() - 1);
      const [orders, sales] = await Promise.all([
        db().posOrder.findMany({
          where: {
            businessUnitId: { in: ctx.unitIds },
            ...(ctx.q.counterId ? { counterId: ctx.q.counterId } : {}),
            createdAt: { gte: fromAt, lte: toAt },
          },
          select: { id: true, createdBy: true, status: true, saleId: true, tickets: { select: { id: true } } },
        }),
        ctx.completed(),
      ]);
      const saleById = new Map(sales.map((s) => [s.id, num(s.total)]));
      const staff = new Map<string, { staff: string; orders: number; kots: number; billed: number; sales: number }>();
      for (const o of orders) {
        const who = o.createdBy || "Staff";
        const cur = staff.get(who) ?? { staff: who, orders: 0, kots: 0, billed: 0, sales: 0 };
        if (o.status !== "CANCELLED") {
          cur.orders += 1;
          cur.kots += o.tickets.length;
        }
        if (o.saleId && saleById.has(o.saleId)) {
          cur.billed += 1;
          cur.sales += saleById.get(o.saleId) ?? 0;
        }
        staff.set(who, cur);
      }
      return result(
        [
          col("staff", "Waiter / Staff"),
          col("orders", "Orders Taken", "number"),
          col("kots", "KOTs Sent", "number"),
          col("billed", "Billed Orders", "number"),
          col("sales", "Total Sales", "money"),
          col("avgTicket", "Avg Ticket", "money", true),
        ],
        [...staff.values()]
          .map((r) => ({ ...r, sales: r2(r.sales), avgTicket: r.billed > 0 ? r2(r.sales / r.billed) : 0 }))
          .sort((a, b) => b.sales - a.sales),
      );
    }
    case "KITCHEN_PERFORMANCE":
    case "KITCHEN_DISH_TIMES": {
      // Kitchen tokens made in the period, with their Queued → Preparing → Ready → Served times.
      const fromAt = dhakaDayStart(ctx.q.from);
      const toAt = new Date(dhakaDayEnd(ctx.q.to).getTime() - 1);
      const tickets = await db().posKitchenTicket.findMany({
        where: {
          businessUnitId: { in: ctx.unitIds },
          ...(ctx.q.counterId ? { counterId: ctx.q.counterId } : {}),
          createdAt: { gte: fromAt, lte: toAt },
          status: { not: "CANCELLED" },
        },
        select: {
          businessUnitId: true,
          createdAt: true,
          startedAt: true,
          readyAt: true,
          servedAt: true,
          lines: { select: { itemId: true, qty: true } },
        },
      });
      // A token not ready within its unit's limit (POS setup, default 20 min) is late.
      const limits = new Map(await Promise.all(ctx.unitIds.map(async (id) => [id, (await getRawPosConfig(db(), id)).kitchenLateMinutes] as const)));
      const mins = (a: Date | null, b: Date | null) => (a && b && b >= a ? (b.getTime() - a.getTime()) / 60000 : null);
      const avg = (xs: number[]) => (xs.length ? r2(xs.reduce((t, x) => t + x, 0) / xs.length) : 0);
      const limitList = [...new Set(limits.values())];
      const LATE_MIN = limitList.length === 1 ? String(limitList[0]) : limitList.length ? `${Math.min(...limitList)}–${Math.max(...limitList)}` : "20";
      // Not ready yet counts as late once it is older than the limit.
      const isLate = (t: (typeof tickets)[number]) => {
        const limit = limits.get(t.businessUnitId) ?? 20;
        const ready = mins(t.createdAt, t.readyAt);
        return ready != null ? ready > limit : Date.now() - t.createdAt.getTime() > limit * 60000;
      };

      if (type === "KITCHEN_PERFORMANCE") {
        const days = new Map<string, { date: string; tokens: number; wait: number[]; cook: number[]; ready: number[]; pickup: number[]; late: number }>();
        for (const t of tickets) {
          const date = dhaka(t.createdAt).date;
          const d = days.get(date) ?? { date, tokens: 0, wait: [], cook: [], ready: [], pickup: [], late: 0 };
          d.tokens += 1;
          const w = mins(t.createdAt, t.startedAt);
          const c = mins(t.startedAt, t.readyAt);
          const r = mins(t.createdAt, t.readyAt);
          const p = mins(t.readyAt, t.servedAt);
          if (w != null) d.wait.push(w);
          if (c != null) d.cook.push(c);
          if (r != null) d.ready.push(r);
          if (p != null) d.pickup.push(p);
          if (isLate(t)) d.late += 1;
          days.set(date, d);
        }
        return result(
          [
            col("date", "Date"),
            col("tokens", "Tokens", "number"),
            col("avgWait", "Avg Wait to Start (min)", "number", true),
            col("avgCook", "Avg Cooking (min)", "number", true),
            col("avgReady", "Avg Order → Ready (min)", "number", true),
            col("avgPickup", "Avg Ready → Served (min)", "number", true),
            col("late", `Late (> ${LATE_MIN} min)`, "number"),
            col("latePct", "Late %", "number", true),
          ],
          [...days.values()]
            .sort((a, b) => a.date.localeCompare(b.date))
            .map((d) => ({
              date: d.date,
              tokens: d.tokens,
              avgWait: avg(d.wait),
              avgCook: avg(d.cook),
              avgReady: avg(d.ready),
              avgPickup: avg(d.pickup),
              late: d.late,
              latePct: d.tokens ? r2((d.late / d.tokens) * 100) : 0,
            })),
          `Times come from the Kitchen screen buttons (Start, Ready, Served). Tokens never marked Ready are counted late after ${LATE_MIN} min.`,
        );
      }

      // Per dish: how long the tokens that carried it took to be ready.
      const itemIds = [...new Set(tickets.flatMap((t) => t.lines.map((l) => l.itemId)))];
      const items = await db().item.findMany({ where: { id: { in: itemIds } }, select: { id: true, code: true, name: true } });
      const itemById = new Map(items.map((i) => [i.id, i]));
      const dishes = new Map<string, { qty: number; tokens: number; ready: number[]; late: number }>();
      for (const t of tickets) {
        const r = mins(t.createdAt, t.readyAt);
        const late = isLate(t);
        for (const itemId of new Set(t.lines.map((l) => l.itemId))) {
          const d = dishes.get(itemId) ?? { qty: 0, tokens: 0, ready: [], late: 0 };
          d.tokens += 1;
          d.qty += t.lines.filter((l) => l.itemId === itemId).reduce((s, l) => s + num(l.qty), 0);
          if (r != null) d.ready.push(r);
          if (late) d.late += 1;
          dishes.set(itemId, d);
        }
      }
      return result(
        [
          col("code", "Code"),
          col("item", "Dish"),
          col("qty", "Qty Sent", "number"),
          col("tokens", "Tokens", "number"),
          col("avgReady", "Avg Order → Ready (min)", "number", true),
          col("maxReady", "Slowest (min)", "number", true),
          col("late", `Late Tokens (> ${LATE_MIN} min)`, "number"),
        ],
        [...dishes]
          .map(([itemId, d]) => ({
            code: itemById.get(itemId)?.code ?? "",
            item: itemById.get(itemId)?.name ?? "Deleted item",
            qty: r2(d.qty),
            tokens: d.tokens,
            avgReady: avg(d.ready),
            maxReady: d.ready.length ? r2(Math.max(...d.ready)) : 0,
            late: d.late,
          }))
          .sort((a, b) => b.avgReady - a.avgReady),
        "A dish shares its token's time with the other dishes on the same token. Slowest dishes are listed first.",
      );
    }
    case "INVOICE": {
      const sales = await ctx.sales();
      return result(
        [col("date", "Date"), col("number", "Invoice"), col("counter", "Counter"), col("customer", "Customer"), col("cashier", "Cashier"), col("subtotal", "Subtotal", "money"), col("discount", "Discount", "money"), col("vat", "VAT", "money"), col("total", "Total", "money"), col("payment", "Payment"), col("status", "Status")],
        sales.map((s) => ({ date: dhaka(s.soldAt).time, number: s.number, counter: s.counter.name, customer: customerLabel(s), cashier: s.createdBy, subtotal: num(s.subtotal), discount: num(s.discount), vat: num(s.vatAmount), total: num(s.total), payment: paidBy(s), status: s.status === "VOIDED" ? "Voided" : "Completed" })),
      );
    }
  }
  throw badRequest("Unknown report type.");
}

async function movementReport(ctx: ReportContext, byCategory: boolean): Promise<ReportResult> {
  const warehouses = await ctx.counterWarehouses();
  if (warehouses.length === 0) return result([col("info", "Information")], [], "No counter warehouse to report on.");
  const rows = await db().$queryRaw<{ itemId: string; opening: number; inQty: number; outQty: number; sold: number }[]>(Prisma.sql`
    SELECT "itemId",
           COALESCE(SUM(CASE WHEN "postingDate" < ${toDbDate(ctx.q.from)} THEN "qty" ELSE 0 END), 0)::float8 AS opening,
           COALESCE(SUM(CASE WHEN "postingDate" BETWEEN ${toDbDate(ctx.q.from)} AND ${toDbDate(ctx.q.to)} AND "qty" > 0 THEN "qty" ELSE 0 END), 0)::float8 AS "inQty",
           COALESCE(SUM(CASE WHEN "postingDate" BETWEEN ${toDbDate(ctx.q.from)} AND ${toDbDate(ctx.q.to)} AND "qty" < 0 THEN -"qty" ELSE 0 END), 0)::float8 AS "outQty",
           COALESCE(SUM(CASE WHEN "postingDate" BETWEEN ${toDbDate(ctx.q.from)} AND ${toDbDate(ctx.q.to)} AND "source" = 'POS_SALE' THEN -"qty" ELSE 0 END), 0)::float8 AS sold
      FROM "stock_entries"
     WHERE "warehouseId" IN (${Prisma.join(warehouses.map((w) => Prisma.sql`${w}::uuid`))}) AND "postingDate" <= ${toDbDate(ctx.q.to)}
     GROUP BY "itemId"`);
  const items = new Map(
    (
      await db().item.findMany({
        where: { id: { in: rows.map((r) => r.itemId) } },
        select: { id: true, code: true, name: true, uom: true, purchasePrice: true, category: { select: { name: true, parent: { select: { name: true, parent: { select: { name: true } } } } } } },
      })
    ).map((i) => [i.id, i]),
  );
  const perItem = rows
    .filter((r) => items.has(r.itemId))
    .map((r) => {
      const i = items.get(r.itemId)!;
      const closing = r.opening + r.inQty - r.outQty;
      return { item: i, category: categoryPath(i as unknown as Line["item"]).category, opening: r.opening, inQty: r.inQty, outQty: r.outQty, sold: r.sold, closing, value: closing * num(i.purchasePrice) };
    });
  if (!byCategory) {
    return result(
      [col("code", "Item Code"), col("name", "Item Name"), col("category", "Category"), col("uom", "UoM"), col("opening", "Opening", "number"), col("inQty", "In", "number"), col("outQty", "Out", "number"), col("sold", "of which Sold", "number"), col("closing", "Closing", "number"), col("value", "Closing Value (cost)", "money")],
      perItem.map((r) => ({ code: r.item.code, name: r.item.name, category: r.category, uom: r.item.uom, opening: r3(r.opening), inQty: r3(r.inQty), outQty: r3(r.outQty), sold: r3(r.sold), closing: r3(r.closing), value: r2(r.value) })),
      "Stock of the counters' warehouses.",
    );
  }
  const g = groupBy(perItem, (r) => r.category, () => ({ items: 0, opening: 0, inQty: 0, outQty: 0, sold: 0, closing: 0, value: 0 }), (a, r) => {
    a.items += 1;
    a.opening += r.opening;
    a.inQty += r.inQty;
    a.outQty += r.outQty;
    a.sold += r.sold;
    a.closing += r.closing;
    a.value += r.value;
  });
  return result(
    [col("category", "Category"), col("items", "Items", "number"), col("opening", "Opening", "number"), col("inQty", "In", "number"), col("outQty", "Out", "number"), col("sold", "Sold", "number"), col("closing", "Closing", "number"), col("value", "Closing Value (cost)", "money"), col("turnover", "Sell-through %", "percent")],
    [...g].map(([category, a]) => ({ category, items: a.items, opening: r3(a.opening), inQty: r3(a.inQty), outQty: r3(a.outQty), sold: r3(a.sold), closing: r3(a.closing), value: r2(a.value), turnover: pct(a.sold, a.opening + a.inQty) })),
  );
}

// ── Inventory reports ────────────────────────────────────────────────────────

async function stockEntries(ctx: ReportContext, where: Prisma.StockEntryWhereInput) {
  const warehouses = await ctx.counterWarehouses();
  return db().stockEntry.findMany({
    where: { warehouseId: { in: warehouses }, postingDate: { gte: toDbDate(ctx.q.from), lte: toDbDate(ctx.q.to) }, ...where },
    include: { item: { select: { code: true, name: true, uom: true, purchasePrice: true } }, warehouse: { select: { name: true } } },
    orderBy: [{ postingDate: "asc" }, { createdAt: "asc" }],
    take: 20000,
  });
}

const SOURCE_LABEL: Record<string, string> = {
  OPENING: "Opening",
  ADJUSTMENT: "Adjustment",
  SALES_DELIVERY: "Sales delivery",
  SALES_RETURN: "Sales return",
  PRODUCTION_CONSUMPTION: "Production use",
  PRODUCTION_OUTPUT: "Production output",
  PURCHASE_RECEIPT: "Purchase receipt",
  PURCHASE_RETURN: "Purchase return",
  TRANSFER_OUT: "Transfer out",
  TRANSFER_IN: "Transfer in",
  STORE_ISSUE: "Store issue",
  CONVERSION_OUT: "Conversion out",
  CONVERSION_IN: "Conversion in",
  POS_SALE: "POS sale",
  POS_RETURN: "POS return",
};

async function inventoryReport(ctx: ReportContext, type: string): Promise<ReportResult> {
  switch (type) {
    case "ITEM_HISTORY": {
      const entries = await stockEntries(ctx, {});
      return result(
        [col("date", "Date"), col("warehouse", "Warehouse"), col("code", "Item Code"), col("name", "Item Name"), col("movement", "Movement"), col("inQty", "In", "number"), col("outQty", "Out", "number"), col("remarks", "Reference"), col("by", "By")],
        entries.map((e) => ({ date: fromDbDate(e.postingDate), warehouse: e.warehouse.name, code: e.item.code, name: e.item.name, movement: SOURCE_LABEL[e.source] ?? e.source, inQty: num(e.qty) > 0 ? r3(num(e.qty)) : 0, outQty: num(e.qty) < 0 ? r3(-num(e.qty)) : 0, remarks: e.remarks ?? "", by: e.createdBy })),
      );
    }
    case "SELLING_PRICE_UPDATE": {
      const recs = await ctx.setupRecords("SELLING_PRICE_UPDATE");
      return result(
        [col("date", "Date"), col("code", "Update No."), col("office", "Office"), col("warehouse", "Warehouse"), col("user", "User"), col("status", "Status")],
        recs
          .map((r) => ({ date: String(r.data.createDate ?? ""), code: String(r.data.code ?? ""), office: String(r.data.officeName ?? ""), warehouse: String(r.data.warehouseName ?? ""), user: String(r.data.userName ?? ""), status: String(r.data.status ?? "") }))
          .filter((r) => !r.date || (r.date >= ctx.q.from && r.date <= ctx.q.to)),
      );
    }
    case "SUPPLIER_PARTNER":
    case "SUPPLIER_INTERNAL": {
      const internal = type === "SUPPLIER_INTERNAL";
      const receipts = await db().goodsReceipt.findMany({
        where: {
          businessUnitId: { in: ctx.unitIds },
          status: { not: "CANCELLED" },
          receiveDate: { gte: toDbDate(ctx.q.from), lte: toDbDate(ctx.q.to) },
          supplier: internal ? { type: { equals: "INTERNAL", mode: "insensitive" } } : { type: { not: "INTERNAL" } },
        },
        select: { supplier: { select: { code: true, name: true } }, lines: { select: { itemId: true, acceptedQty: true, lineTotal: true } } },
      });
      const sales = await ctx.completed();
      const soldBy = new Map<string, { qty: number; amount: number }>();
      for (const s of sales) for (const l of s.lines) {
        const a = soldBy.get(l.itemId) ?? { qty: 0, amount: 0 };
        a.qty += num(l.qty);
        a.amount += num(l.amount);
        soldBy.set(l.itemId, a);
      }
      const g = groupBy(receipts, (r) => r.supplier.code, () => ({ supplier: "", receipts: 0, items: new Set<string>(), receivedQty: 0, purchase: 0 }), (a, r) => {
        a.supplier = `${r.supplier.code} · ${r.supplier.name}`;
        a.receipts += 1;
        for (const l of r.lines) {
          if (l.itemId) a.items.add(l.itemId);
          a.receivedQty += num(l.acceptedQty);
          a.purchase += num(l.lineTotal);
        }
      });
      return result(
        [col("supplier", "Supplier"), col("receipts", "Receipts", "number"), col("items", "Items", "number"), col("receivedQty", "Received Qty", "number"), col("purchase", "Purchase Value", "money"), col("soldQty", "Sold at POS (qty)", "number"), col("sales", "POS Sales of those items", "money")],
        [...g.values()].map((a) => {
          let soldQty = 0;
          let sales = 0;
          for (const id of a.items) {
            soldQty += soldBy.get(id)?.qty ?? 0;
            sales += soldBy.get(id)?.amount ?? 0;
          }
          return { supplier: a.supplier, receipts: a.receipts, items: a.items.size, receivedQty: r3(a.receivedQty), purchase: r2(a.purchase), soldQty: r3(soldQty), sales: r2(sales) };
        }),
        internal ? "Suppliers whose type is INTERNAL." : "Suppliers other than INTERNAL ones.",
      );
    }
    case "ITEM_DISPOSAL":
    case "STOCK_ADJUSTMENT": {
      const disposal = type === "ITEM_DISPOSAL";
      const entries = await stockEntries(ctx, { source: "ADJUSTMENT", ...(disposal ? { qty: { lt: 0 } } : {}) });
      return result(
        [col("date", "Date"), col("warehouse", "Warehouse"), col("code", "Item Code"), col("name", "Item Name"), col("qty", disposal ? "Disposed Qty" : "Adjusted Qty", "number"), col("value", "Value (cost)", "money"), col("remarks", "Reason"), col("by", "By")],
        entries.map((e) => ({ date: fromDbDate(e.postingDate), warehouse: e.warehouse.name, code: e.item.code, name: e.item.name, qty: r3(disposal ? -num(e.qty) : num(e.qty)), value: r2(Math.abs(num(e.qty)) * num(e.item.purchasePrice) * (disposal || num(e.qty) >= 0 ? 1 : -1)), remarks: e.remarks ?? "", by: e.createdBy })),
        disposal ? "Disposals are stock adjustments that reduced stock." : undefined,
      );
    }
    case "MONTH_ADJUSTMENT":
    case "MONTH_DISPOSAL": {
      const disposal = type === "MONTH_DISPOSAL";
      const entries = await stockEntries(ctx, { source: "ADJUSTMENT", ...(disposal ? { qty: { lt: 0 } } : {}) });
      const g = groupBy(entries, (e) => fromDbDate(e.postingDate).slice(0, 7), () => ({ entries: 0, plus: 0, minus: 0, value: 0 }), (a, e) => {
        a.entries += 1;
        if (num(e.qty) > 0) a.plus += num(e.qty);
        else a.minus += -num(e.qty);
        a.value += num(e.qty) * num(e.item.purchasePrice);
      });
      return result(
        [col("month", "Month"), col("entries", "Entries", "number"), ...(disposal ? [] : [col("plus", "Qty Added", "number")]), col("minus", disposal ? "Qty Disposed" : "Qty Removed", "number"), col("value", "Net Value (cost)", "money")],
        [...g].sort(([a], [b]) => a.localeCompare(b)).map(([month, a]) => ({ month, entries: a.entries, plus: r3(a.plus), minus: r3(a.minus), value: r2(a.value) })),
      );
    }
    case "STOCK_ANALYSIS": {
      const warehouses = await ctx.counterWarehouses();
      const stock = warehouses.length
        ? await db().stockEntry.groupBy({ by: ["itemId"], where: { warehouseId: { in: warehouses }, postingDate: { lte: toDbDate(ctx.q.to) } }, _sum: { qty: true } })
        : [];
      const items = await db().item.findMany({ where: { id: { in: stock.map((s) => s.itemId) } }, select: { id: true, code: true, name: true, uom: true, salesRate: true, purchasePrice: true, category: { select: { name: true } } } });
      const sold = new Map<string, number>();
      for (const s of await ctx.completed()) for (const l of s.lines) sold.set(l.itemId, (sold.get(l.itemId) ?? 0) + num(l.qty));
      const days = Math.max(1, Math.round((Date.parse(ctx.q.to) - Date.parse(ctx.q.from)) / 86400000) + 1);
      const qtyOf = new Map(stock.map((s) => [s.itemId, num(s._sum.qty)]));
      return result(
        [col("code", "Item Code"), col("name", "Item Name"), col("category", "Category"), col("uom", "UoM"), col("stock", "Stock", "number"), col("costValue", "Value at Cost", "money"), col("salesValue", "Value at Sales Price", "money"), col("sold", "Sold in Period", "number"), col("daysCover", "Days of Stock", "number", true), col("state", "State")],
        items.map((i) => {
          const q = qtyOf.get(i.id) ?? 0;
          const perDay = (sold.get(i.id) ?? 0) / days;
          return { code: i.code, name: i.name, category: i.category?.name ?? "Uncategorised", uom: i.uom, stock: r3(q), costValue: r2(q * num(i.purchasePrice)), salesValue: r2(q * num(i.salesRate)), sold: r3(sold.get(i.id) ?? 0), daysCover: perDay > 0 ? Math.round(q / perDay) : 0, state: q <= 0 ? "Out of stock" : perDay === 0 ? "Not moving" : q / perDay < 7 ? "Low (under a week)" : "OK" };
        }),
        "Stock of the counters' warehouses on the To date.",
      );
    }
    case "AUDIT_ITEM":
    case "AUDIT_SUMMARY":
      return unavailable("No stock audit (physical count) is recorded for POS warehouses.");
    case "ADJUSTMENT_ANALYSIS": {
      const entries = await stockEntries(ctx, { source: "ADJUSTMENT" });
      const g = groupBy(entries, (e) => e.itemId, () => ({ code: "", name: "", count: 0, plus: 0, minus: 0, value: 0 }), (a, e) => {
        a.code = e.item.code;
        a.name = e.item.name;
        a.count += 1;
        if (num(e.qty) > 0) a.plus += num(e.qty);
        else a.minus += -num(e.qty);
        a.value += num(e.qty) * num(e.item.purchasePrice);
      });
      return result(
        [col("code", "Item Code"), col("name", "Item Name"), col("count", "Adjustments", "number"), col("plus", "Qty Added", "number"), col("minus", "Qty Removed", "number"), col("net", "Net Qty", "number"), col("value", "Net Value (cost)", "money")],
        [...g.values()].map((a) => ({ ...a, plus: r3(a.plus), minus: r3(a.minus), net: r3(a.plus - a.minus), value: r2(a.value) })).sort((x, y) => x.value - y.value),
      );
    }
    case "PARTNER_CONTRIBUTION":
      return unavailable("The ERP keeps no consignment (partner) balances for POS.");
    case "CATEGORY_ANALYSIS": {
      const g = groupBy(
        (await ctx.completed()).flatMap((s) => s.lines.map((l) => ({ s, l }))),
        ({ l }) => {
          const c = categoryPath(l.item);
          return `${c.category}|${c.subCategory}`;
        },
        () => ({ category: "", subCategory: "", items: new Set<string>(), qty: 0, net: 0, cost: 0 }),
        (a, { s, l }) => {
          const c = categoryPath(l.item);
          a.category = c.category;
          a.subCategory = c.subCategory;
          a.items.add(l.itemId);
          a.qty += num(l.qty);
          a.net += num(l.amount) - lineBillDiscount(s, l);
          a.cost += num(l.qty) * num(l.item.purchasePrice);
        },
      );
      const total = [...g.values()].reduce((t, a) => t + a.net, 0);
      return result(
        [col("category", "Category"), col("subCategory", "Sub-Category"), col("items", "Items Sold", "number"), col("qty", "Qty", "number"), col("net", "Net Sales", "money"), col("cost", "Cost", "money"), col("margin", "Margin %", "percent"), col("share", "Share %", "percent")],
        [...g.values()].map((a) => ({ category: a.category, subCategory: a.subCategory, items: a.items.size, qty: r3(a.qty), net: r2(a.net), cost: r2(a.cost), margin: pct(a.net - a.cost, a.net), share: pct(a.net, total) })).sort((x, y) => y.net - x.net),
      );
    }
    case "EXPIRY": {
      const batches = await db().productionEntryBatch.findMany({
        where: { expiryDate: { gte: new Date(`${ctx.q.from}T00:00:00Z`), lte: new Date(`${ctx.q.to}T23:59:59Z`) }, entry: { businessUnitId: { in: ctx.unitIds } } },
        select: { batchNo: true, mfgDate: true, expiryDate: true, qty: true, entry: { select: { item: { select: { code: true, name: true, uom: true } } } } },
        orderBy: { expiryDate: "asc" },
        take: 5000,
      });
      return result(
        [col("expiry", "Expiry Date"), col("batch", "Batch / Lot"), col("code", "Item Code"), col("name", "Item Name"), col("mfg", "Mfg. Date"), col("qty", "Batch Qty", "number"), col("uom", "UoM")],
        batches.map((b) => ({ expiry: b.expiryDate.toISOString().slice(0, 10), batch: b.batchNo, code: b.entry.item.code, name: b.entry.item.name, mfg: b.mfgDate.toISOString().slice(0, 10), qty: r3(num(b.qty)), uom: b.entry.item.uom })),
        "Batches (from production) that expire in the chosen period.",
      );
    }
  }
  throw badRequest("Unknown report type.");
}

// ── VAT reports ──────────────────────────────────────────────────────────────

async function vatReport(ctx: ReportContext, type: string): Promise<ReportResult> {
  if (type === "PURCHASE_SUPPLIER") {
    const orders = await db().purchaseOrder.findMany({
      where: { businessUnitId: { in: ctx.unitIds }, status: { notIn: ["DRAFT", "CANCELLED"] }, orderDate: { gte: toDbDate(ctx.q.from), lte: toDbDate(ctx.q.to) } },
      select: { subtotal: true, totalDiscount: true, totalTax: true, totalAmount: true, supplier: { select: { code: true, name: true, taxNumber: true } } },
    });
    const g = groupBy(orders, (o) => o.supplier.code, () => ({ supplier: "", bin: "", orders: 0, value: 0, discount: 0, vat: 0, total: 0 }), (a, o) => {
      a.supplier = `${o.supplier.code} · ${o.supplier.name}`;
      a.bin = o.supplier.taxNumber ?? "";
      a.orders += 1;
      a.value += num(o.subtotal);
      a.discount += num(o.totalDiscount);
      a.vat += num(o.totalTax);
      a.total += num(o.totalAmount);
    });
    return result(
      [col("supplier", "Supplier"), col("bin", "BIN / Tax No."), col("orders", "Orders", "number"), col("value", "Value", "money"), col("discount", "Discount", "money"), col("vat", "Input VAT", "money"), col("total", "Total", "money")],
      [...g.values()].map((a) => ({ ...a, value: r2(a.value), discount: r2(a.discount), vat: r2(a.vat), total: r2(a.total) })),
      "Purchase orders of the period (not draft or cancelled).",
    );
  }

  const sales = await ctx.completed();
  if (type === "DETAILS_INVOICE") {
    return result(
      [col("date", "Date"), col("number", "Invoice (Mushak 6.3)"), col("customer", "Customer"), col("taxable", "Taxable Value", "money"), col("rate", "VAT %", "percent"), col("vat", "VAT", "money"), col("exempt", "VAT-free Lines", "money"), col("total", "Total", "money")],
      sales.map((s) => {
        const exempt = new Set(promoOf(s).exemptItemIds ?? []);
        return {
          date: dhaka(s.soldAt).time,
          number: s.number,
          customer: customerLabel(s),
          taxable: r2(num(s.subtotal) - num(s.discount)),
          rate: num(s.vatPercent),
          vat: num(s.vatAmount),
          exempt: r2(s.lines.filter((l) => exempt.has(l.itemId)).reduce((t, l) => t + num(l.amount), 0)),
          total: num(s.total),
        };
      }),
    );
  }
  if (type === "VAT_CODE" || type === "DATE_SUMMARY" || type === "MONTHLY") {
    const key = (s: Sale) => (type === "VAT_CODE" ? `${num(s.vatPercent)}%` : type === "DATE_SUMMARY" ? fromDbDate(s.saleDate) : fromDbDate(s.saleDate).slice(0, 7));
    const g = groupBy(sales, key, () => ({ invoices: 0, taxable: 0, vat: 0, total: 0 }), (a, s) => {
      a.invoices += 1;
      a.taxable += num(s.subtotal) - num(s.discount);
      a.vat += num(s.vatAmount);
      a.total += num(s.total);
    });
    const label = type === "VAT_CODE" ? "VAT Rate" : type === "DATE_SUMMARY" ? "Date" : "Month";
    return result(
      [col("key", label), col("invoices", "Invoices", "number"), col("taxable", "Taxable Value", "money"), col("vat", "VAT", "money"), col("total", "Total incl. VAT", "money")],
      [...g].sort(([a], [b]) => a.localeCompare(b)).map(([k, a]) => ({ key: k, invoices: a.invoices, taxable: r2(a.taxable), vat: r2(a.vat), total: r2(a.total) })),
    );
  }
  // Department / category / sub-category: line amounts with their share of VAT.
  const level = type === "DEPARTMENT" ? "department" : type === "CATEGORY" ? "category" : "subCategory";
  const g = groupBy(
    sales.flatMap((s) => s.lines.map((l) => ({ s, l }))),
    ({ l }) => categoryPath(l.item)[level],
    () => ({ qty: 0, taxable: 0, vat: 0 }),
    (a, { s, l }) => {
      a.qty += num(l.qty);
      a.taxable += num(l.amount) - lineBillDiscount(s, l);
      a.vat += lineVat(s, l);
    },
  );
  const label = level === "department" ? "Department" : level === "category" ? "Category" : "Sub Category";
  return result(
    [col("key", label), col("qty", "Qty", "number"), col("taxable", "Taxable Value", "money"), col("vat", "VAT", "money"), col("total", "Total incl. VAT", "money")],
    [...g].map(([k, a]) => ({ key: k, qty: r3(a.qty), taxable: r2(a.taxable), vat: r2(a.vat), total: r2(a.taxable + a.vat) })).sort((x, y) => y.total - x.total),
    "An invoice's VAT is shared over its lines by amount (VAT-free lines get none).",
  );
}

// ── Discount reports ─────────────────────────────────────────────────────────

async function discountReport(ctx: ReportContext, type: string): Promise<ReportResult> {
  const sales = await ctx.completed();
  if (type === "PRODUCT_DISCOUNT") {
    const offers = await ctx.setupRecords("PRODUCT_DISCOUNT");
    const offerItems = new Map<string, string>(); // itemId -> offer name
    for (const o of offers) for (const it of (Array.isArray(o.data.items) ? o.data.items : []) as { itemId?: string }[]) if (it.itemId) offerItems.set(it.itemId, String(o.data.offerName ?? ""));
    const rows: ReportRow[] = [];
    for (const s of sales) {
      const productTotal = (promoOf(s).applied ?? []).filter((a) => a.kind === "PRODUCT_DISCOUNT");
      if (productTotal.length === 0) continue;
      for (const l of s.lines) {
        if (num(l.discount) <= 0) continue;
        rows.push({ date: dhaka(s.soldAt).time, number: s.number, code: l.item.code, name: l.item.name, offer: offerItems.get(l.itemId) ?? productTotal[0].name, qty: r3(num(l.qty)), rate: num(l.rate), discount: num(l.discount), net: num(l.amount) });
      }
    }
    return result(
      [col("date", "Date"), col("number", "Invoice"), col("code", "Item Code"), col("name", "Item Name"), col("offer", "Offer"), col("qty", "Qty", "number"), col("rate", "Price", "money", true), col("discount", "Discount", "money"), col("net", "Net", "money")],
      rows,
    );
  }
  return result(
    [col("date", "Date"), col("number", "Invoice"), col("customer", "Customer"), col("offers", "Offers Applied"), col("product", "Product Discount", "money"), col("special", "Special Discount", "money"), col("manual", "Cashier Discount", "money"), col("voucher", "Voucher", "money"), col("points", "Points", "money"), col("total", "Bill Total", "money")],
    sales
      .map((s) => {
        const p = promoOf(s);
        const applied = p.applied ?? [];
        const product = applied.filter((a) => a.kind === "PRODUCT_DISCOUNT").reduce((t, a) => t + num(a.amount), 0);
        const lineManual = s.lines.reduce((t, l) => t + num(l.discount), 0) - product;
        const manual = num(p.manualDiscount ?? (p.applied ? 0 : s.discount)) + Math.max(0, lineManual);
        return {
          date: dhaka(s.soldAt).time,
          number: s.number,
          customer: customerLabel(s),
          offers: applied.filter((a) => a.kind !== "POINTS_EARNED").map((a) => a.name).join(", "),
          product: r2(product),
          special: num(p.specialDiscount),
          manual: r2(manual),
          voucher: num(p.voucherAmount),
          points: num(p.pointsAmount),
          total: num(s.total),
        };
      })
      .filter((r) => r.product + r.special + r.manual + r.voucher + r.points > 0),
  );
}

// ── Data log ─────────────────────────────────────────────────────────────────

async function dataLogReport(ctx: ReportContext, type: string): Promise<ReportResult> {
  const types = type === "RETURN_ITEM" ? ["RETURN_ITEM", "SALE_VOID"] : [type];
  const logs = await db().posActivityLog.findMany({
    where: {
      businessUnitId: { in: ctx.unitIds },
      type: { in: types },
      createdAt: { gte: new Date(`${ctx.q.from}T00:00:00+06:00`), lte: new Date(`${ctx.q.to}T23:59:59.999+06:00`) },
      ...(ctx.q.counterId ? { counterId: ctx.q.counterId } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 20000,
  });
  const counters = new Map((await db().posCounter.findMany({ where: { businessUnitId: { in: ctx.unitIds } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
  const viewBy = ctx.q.viewBy ?? "DETAIL";
  if (viewBy === "DETAIL") {
    return result(
      [col("time", "Time"), col("type", "Log Type"), col("counter", "Counter"), col("user", "User"), col("item", "Item"), col("customer", "Customer"), col("reference", "Reference"), col("qty", "Qty", "number"), col("amount", "Amount", "money"), col("reason", "Reason")],
      logs.map((l) => ({ time: dhaka(l.createdAt).time, type: LOG_TYPE_LABELS[l.type] ?? l.type, counter: l.counterId ? counters.get(l.counterId) ?? "" : "", user: l.actor, item: l.itemName ?? (l.type === "SALES_PAGE_CLEAR" ? "(whole cart)" : ""), customer: l.customer ?? "", reference: l.reference ?? "", qty: r3(num(l.qty)), amount: num(l.amount), reason: l.reason ?? "" })),
    );
  }
  const keyOf = (l: (typeof logs)[number]) =>
    viewBy === "USER" ? l.actor : viewBy === "ITEM" ? l.itemName ?? "(whole cart)" : viewBy === "COUNTER" ? (l.counterId ? counters.get(l.counterId) ?? "" : "") : l.customer ?? "Walk-in";
  const g = groupBy(logs, keyOf, () => ({ entries: 0, qty: 0, amount: 0, last: "" }), (a, l) => {
    a.entries += 1;
    a.qty += num(l.qty);
    a.amount += num(l.amount);
    const t = dhaka(l.createdAt).time;
    if (t > a.last) a.last = t;
  });
  const label = { USER: "User", ITEM: "Item", COUNTER: "Counter", CUSTOMER: "Customer" }[viewBy];
  return result(
    [col("key", label), col("entries", "Entries", "number"), col("qty", "Qty", "number"), col("amount", "Amount", "money"), col("last", "Last")],
    [...g].map(([key, a]) => ({ key, entries: a.entries, qty: r3(a.qty), amount: r2(a.amount), last: a.last })).sort((x, y) => y.entries - x.entries),
  );
}

// ── MIS ──────────────────────────────────────────────────────────────────────

async function misReport(ctx: ReportContext, type: string): Promise<ReportResult> {
  const sales = await ctx.completed();
  if (type === "OUTLET_DEPARTMENT" || type === "OUTLET_SUB_DEPARTMENT") {
    const level = type === "OUTLET_DEPARTMENT" ? "department" : "subCategory";
    const g = groupBy(
      sales.flatMap((s) => s.lines.map((l) => ({ s, l }))),
      ({ s, l }) => `${outletOf(s)}|${categoryPath(l.item)[level]}`,
      () => ({ outlet: "", group: "", invoices: new Set<string>(), qty: 0, net: 0, vat: 0 }),
      (a, { s, l }) => {
        a.outlet = outletOf(s);
        a.group = categoryPath(l.item)[level];
        a.invoices.add(s.id);
        a.qty += num(l.qty);
        a.net += num(l.amount) - lineBillDiscount(s, l);
        a.vat += lineVat(s, l);
      },
    );
    return result(
      [col("outlet", "Outlet"), col("group", level === "department" ? "Department" : "Sub Department"), col("invoices", "Invoices", "number"), col("qty", "Qty", "number"), col("net", "Net Sales", "money"), col("vat", "VAT", "money"), col("total", "Total", "money")],
      [...g.values()].map((a) => ({ outlet: a.outlet, group: a.group, invoices: a.invoices.size, qty: r3(a.qty), net: r2(a.net), vat: r2(a.vat), total: r2(a.net + a.vat) })).sort((x, y) => x.outlet.localeCompare(y.outlet) || y.total - x.total),
    );
  }
  const g = groupBy(sales, outletOf, () => ({ invoices: 0, customers: new Set<string>(), walkIns: 0, qty: 0, gross: 0, discount: 0, vat: 0, total: 0 }), (a, s) => {
    a.invoices += 1;
    if (customerKey(s)) a.customers.add(customerKey(s));
    else a.walkIns += 1;
    a.qty += s.lines.reduce((t, l) => t + num(l.qty), 0);
    a.gross += num(s.subtotal);
    a.discount += num(s.discount);
    a.vat += num(s.vatAmount);
    a.total += num(s.total);
  });
  const rows = [...g].map(([outlet, a]) => ({ outlet, ...a, customers: a.customers.size }));
  if (type === "OUTLET_CUSTOMER_COUNT") {
    return result(
      [col("outlet", "Outlet"), col("invoices", "Invoices", "number"), col("customers", "Named Customers", "number"), col("walkIns", "Walk-in Invoices", "number")],
      rows.map((r) => ({ outlet: r.outlet, invoices: r.invoices, customers: r.customers, walkIns: r.walkIns })),
    );
  }
  if (type === "OUTLET_BASKET") {
    return result(
      [col("outlet", "Outlet"), col("invoices", "Invoices", "number"), col("total", "Sales", "money"), col("basket", "Average Basket Value", "money", true), col("items", "Average Items per Bill", "number", true)],
      rows.map((r) => ({ outlet: r.outlet, invoices: r.invoices, total: r2(r.total), basket: r2(r.total / r.invoices), items: r2(r.qty / r.invoices) })),
    );
  }
  return result(
    [col("outlet", "Outlet"), col("invoices", "Invoices", "number"), col("qty", "Items", "number"), col("gross", "Gross", "money"), col("discount", "Discount", "money"), col("vat", "VAT", "money"), col("total", "Net Sales", "money")],
    rows.map((r) => ({ outlet: r.outlet, invoices: r.invoices, qty: r3(r.qty), gross: r2(r.gross), discount: r2(r.discount), vat: r2(r.vat), total: r2(r.total) })),
  );
}

// ── entry ────────────────────────────────────────────────────────────────────

export async function runPosReport(actor: Actor, q: ReportQuery): Promise<ReportResult> {
  if (!REPORT_TYPES[q.tab]?.some((t) => t.id === q.type)) throw badRequest("Choose a report type.");
  if (q.tab === "POS_SALES_REPORT" && q.type === "SETTLEMENT_RECONCILIATION") {
    const rec = await getSettlementReconciliation(actor, q.businessUnitId ?? null, q.from, q.to);
    return result(
      [col("provider", "Provider"), col("reference", "Reference"), col("saleNumber", "Sale"), col("status", "Status"), col("amount", "Gross", "money"), col("fee", "Fee", "money"), col("netAmount", "Net Settled", "money")],
      rec.transactions.map((t) => ({
        provider: t.provider,
        reference: t.reference,
        saleNumber: t.saleNumber ?? "—",
        status: t.status,
        amount: t.amount,
        fee: t.fee,
        netAmount: t.netAmount,
      })),
      `Recorded Card: ৳${rec.recordedCard.toLocaleString()} · Recorded MFS: ৳${rec.recordedMfs.toLocaleString()} · Settled: ৳${rec.settledGross.toLocaleString()} · Variance: ৳${rec.difference.toLocaleString()}`,
    );
  }
  if (q.tab === "INVENTORY_REPORT" && q.type === "RECIPE_VARIANCE") {
    const rows = await getRecipeVariance(actor, q.businessUnitId ?? null, q.from, q.to);
    return result(
      [col("ingredientName", "Ingredient"), col("uom", "Unit"), col("theoreticalQty", "Recipe Usage", "number"), col("wastedQty", "Wasted Qty", "number"), col("estimatedCost", "Est. Cost", "money")],
      rows.map((r) => ({ ingredientName: r.ingredientName, uom: r.uom, theoreticalQty: r.theoreticalQty, wastedQty: r.wastedQty, estimatedCost: r.estimatedCost })),
    );
  }
  if (q.tab === "INVENTORY_REPORT" && q.type === "REORDER_SUGGESTION") {
    const rows = await getReorderSuggestions(actor, q.businessUnitId ?? null);
    return result(
      [col("itemCode", "Code"), col("itemName", "Item"), col("uom", "Unit"), col("onHand", "On Hand", "number"), col("dailyRunRate", "Daily Avg", "number"), col("daysLeft", "Days Left", "number", true), col("suggestedReorderQty", "Suggested Reorder", "number")],
      rows.map((r) => ({
        itemCode: r.itemCode,
        itemName: r.itemName,
        uom: r.uom,
        onHand: r.onHand,
        dailyRunRate: r.dailyRunRate,
        daysLeft: r.daysLeft ?? 0,
        suggestedReorderQty: r.suggestedReorderQty,
      })),
    );
  }
  const unitIds = await scopedBusinessUnitIds(actor, q.businessUnitId);
  const ctx = new ReportContext(unitIds, q);
  switch (q.tab) {
    case "POS_SALES_REPORT":
      return salesReport(ctx, q.type);
    case "INVENTORY_REPORT":
      return inventoryReport(ctx, q.type);
    case "VAT_REPORT":
      return vatReport(ctx, q.type);
    case "DISCOUNT_REPORT":
      return discountReport(ctx, q.type);
    case "DATA_LOG_REPORT":
      return dataLogReport(ctx, q.type);
    case "MIS_REPORT":
      return misReport(ctx, q.type);
  }
}
