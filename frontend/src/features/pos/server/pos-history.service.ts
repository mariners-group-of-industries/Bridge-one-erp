import type { Prisma } from "@/generated/prisma/client";
import { badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { fromDbDate, toDbDate } from "@/features/sales/lib/dates";
import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { LOG_TYPE_LABELS } from "./pos-activity.service";
import type { ReportColumn, ReportResult, ReportRow } from "./pos-report-engine";

const num = (v: unknown) => Number(v ?? 0) || 0;
const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const col = (key: string, label: string, kind: ReportColumn["kind"] = "text", noTotal = false): ReportColumn => ({ key, label, kind, noTotal });

function withTotals(columns: ReportColumn[], rows: ReportRow[], note?: string): ReportResult {
  const totals: Record<string, number> = {};
  for (const c of columns) if ((c.kind === "money" || c.kind === "number") && !c.noTotal) totals[c.key] = r2(rows.reduce((t, r) => t + num(r[c.key]), 0));
  return { columns, rows, totals, note };
}

// ── POS Purchase Report ──────────────────────────────────────────────────────

export const PURCHASE_BASES = ["PURCHASE_ORDER", "PURCHASE_RECEIVED", "PURCHASE_RETURN"] as const;
export type PurchaseBasis = (typeof PURCHASE_BASES)[number];

export interface PurchaseReportQuery {
  basedOn: PurchaseBasis;
  view: "DOCUMENT" | "ITEM";
  from: string;
  to: string;
  businessUnitId?: string;
}

/** Purchases of the POS outlets: orders, goods received or returns, per document or per item. */
export async function posPurchaseReport(actor: Actor, q: PurchaseReportQuery): Promise<ReportResult> {
  const unitIds = await scopedBusinessUnitIds(actor, q.businessUnitId);
  const range = { gte: toDbDate(q.from), lte: toDbDate(q.to) };

  if (q.basedOn === "PURCHASE_ORDER") {
    const orders = await db().purchaseOrder.findMany({
      where: { businessUnitId: { in: unitIds }, orderDate: range, status: { not: "DRAFT" } },
      include: { supplier: { select: { name: true } }, office: { select: { name: true } }, warehouse: { select: { name: true } }, lines: true },
      orderBy: { orderDate: "asc" },
      take: 10000,
    });
    if (q.view === "ITEM") {
      return withTotals(
        [col("date", "Date"), col("number", "PO No."), col("supplier", "Supplier"), col("code", "Item Code"), col("name", "Item Name"), col("uom", "UoM"), col("qty", "Ordered Qty", "number"), col("received", "Received Qty", "number"), col("rate", "Rate", "money", true), col("amount", "Amount", "money")],
        orders.flatMap((o) =>
          o.lines.map((l) => ({ date: fromDbDate(o.orderDate), number: o.number, supplier: o.supplier.name, code: l.itemCode, name: l.itemName, uom: l.uom, qty: r3(num(l.quantity)), received: r3(num(l.receivedQuantity)), rate: num(l.unitPrice), amount: num(l.lineTotal) })),
        ),
      );
    }
    return withTotals(
      [col("date", "Date"), col("number", "PO No."), col("supplier", "Supplier"), col("office", "Office"), col("warehouse", "Warehouse"), col("items", "Items", "number"), col("subtotal", "Subtotal", "money"), col("discount", "Discount", "money"), col("vat", "VAT", "money"), col("total", "Total", "money"), col("status", "Status")],
      orders.map((o) => ({ date: fromDbDate(o.orderDate), number: o.number, supplier: o.supplier.name, office: o.office.name, warehouse: o.warehouse?.name ?? "", items: o.lines.length, subtotal: num(o.subtotal), discount: num(o.totalDiscount), vat: num(o.totalTax), total: num(o.totalAmount), status: o.status.replace(/_/g, " ") })),
    );
  }

  if (q.basedOn === "PURCHASE_RECEIVED") {
    const receipts = await db().goodsReceipt.findMany({
      where: { businessUnitId: { in: unitIds }, receiveDate: range, status: { not: "DRAFT" } },
      include: { supplier: { select: { name: true } }, order: { select: { number: true } }, lines: true },
      orderBy: { receiveDate: "asc" },
      take: 10000,
    });
    if (q.view === "ITEM") {
      return withTotals(
        [col("date", "Date"), col("number", "GRN No."), col("po", "PO No."), col("supplier", "Supplier"), col("code", "Item Code"), col("name", "Item Name"), col("received", "Received", "number"), col("accepted", "Accepted", "number"), col("rejected", "Rejected", "number"), col("rate", "Rate", "money", true), col("amount", "Amount", "money")],
        receipts.flatMap((g) =>
          g.lines.map((l) => ({ date: fromDbDate(g.receiveDate), number: g.number, po: g.order.number, supplier: g.supplier.name, code: l.itemCode, name: l.itemName, received: r3(num(l.receivedQty)), accepted: r3(num(l.acceptedQty)), rejected: r3(num(l.rejectedQty)), rate: num(l.unitPrice), amount: num(l.lineTotal) })),
        ),
      );
    }
    return withTotals(
      [col("date", "Date"), col("number", "GRN No."), col("po", "PO No."), col("supplier", "Supplier"), col("challan", "Challan No."), col("received", "Received Qty", "number"), col("accepted", "Accepted Qty", "number"), col("rejected", "Rejected Qty", "number"), col("amount", "Amount", "money"), col("status", "Status")],
      receipts.map((g) => ({ date: fromDbDate(g.receiveDate), number: g.number, po: g.order.number, supplier: g.supplier.name, challan: g.challanNumber ?? "", received: r3(num(g.totalReceivedQty)), accepted: r3(num(g.totalAcceptedQty)), rejected: r3(num(g.totalRejectedQty)), amount: num(g.totalAmount), status: g.status })),
    );
  }

  const returns = await db().purchaseReturn.findMany({
    where: { businessUnitId: { in: unitIds }, returnDate: range, status: { not: "DRAFT" } },
    include: { supplier: { select: { name: true } }, receipt: { select: { number: true } }, lines: true },
    orderBy: { returnDate: "asc" },
    take: 10000,
  });
  if (q.view === "ITEM") {
    return withTotals(
      [col("date", "Date"), col("number", "Return No."), col("supplier", "Supplier"), col("code", "Item Code"), col("name", "Item Name"), col("qty", "Qty", "number"), col("rate", "Rate", "money", true), col("amount", "Amount", "money"), col("reason", "Reason")],
      returns.flatMap((r) =>
        r.lines.map((l) => ({ date: fromDbDate(r.returnDate), number: r.number, supplier: r.supplier.name, code: l.itemCode, name: l.itemName, qty: r3(num(l.qty)), rate: num(l.unitPrice), amount: num(l.amount), reason: l.reason ?? r.reason ?? "" })),
      ),
    );
  }
  return withTotals(
    [col("date", "Date"), col("number", "Return No."), col("grn", "GRN No."), col("supplier", "Supplier"), col("qty", "Qty", "number"), col("amount", "Amount", "money"), col("reason", "Reason"), col("status", "Status")],
    returns.map((r) => ({ date: fromDbDate(r.returnDate), number: r.number, grn: r.receipt?.number ?? "", supplier: r.supplier.name, qty: r3(num(r.totalQty)), amount: num(r.totalAmount), reason: r.reason ?? "", status: r.status })),
  );
}

// ── Transaction Delete History ───────────────────────────────────────────────

/** Deleted / voided POS transactions (they stay in the database, marked). */
const DELETE_TYPES = ["SALE_VOID", "HOLD_DELETE"];

export interface DeleteHistoryRow {
  id: string;
  date: string;
  transactionCode: string;
  transactionType: string;
  actionBy: string;
  reason: string;
  amount: number;
  saleId: string | null;
}

export async function transactionDeleteHistory(actor: Actor, q: { from: string; to: string; deletedBy?: string }): Promise<{ rows: DeleteHistoryRow[]; users: string[] }> {
  if (q.from > q.to) throw badRequest("Choose a valid date range.");
  const unitIds = await scopedBusinessUnitIds(actor);
  const where: Prisma.PosActivityLogWhereInput = {
    businessUnitId: { in: unitIds },
    type: { in: DELETE_TYPES },
    createdAt: { gte: new Date(`${q.from}T00:00:00+06:00`), lte: new Date(`${q.to}T23:59:59.999+06:00`) },
  };
  const [logs, users] = await Promise.all([
    db().posActivityLog.findMany({ where: { ...where, ...(q.deletedBy ? { actor: q.deletedBy } : {}) }, orderBy: { createdAt: "desc" }, take: 5000 }),
    db().posActivityLog.findMany({ where: { businessUnitId: { in: unitIds }, type: { in: DELETE_TYPES } }, distinct: ["actor"], select: { actor: true }, orderBy: { actor: "asc" } }),
  ]);
  return {
    users: users.map((u) => u.actor),
    rows: logs.map((l) => ({
      id: l.id,
      date: l.createdAt.toISOString(),
      transactionCode: l.reference ?? "",
      transactionType: l.type === "SALE_VOID" ? "POS Sale" : LOG_TYPE_LABELS[l.type] ?? l.type,
      actionBy: l.actor,
      reason: l.reason ?? "",
      amount: num(l.amount),
      saleId: l.saleId,
    })),
  };
}

/** The voided sale behind a delete-history entry. */
export async function deletedSaleDetail(actor: Actor, saleId: string) {
  const unitIds = await scopedBusinessUnitIds(actor);
  const sale = await db().posSale.findFirst({
    where: { id: saleId, businessUnitId: { in: unitIds } },
    include: { counter: { select: { name: true } }, lines: { orderBy: { lineNo: "asc" }, include: { item: { select: { code: true, name: true, uom: true } } } } },
  });
  if (!sale) throw notFound("Sale");
  return {
    number: sale.number,
    soldAt: sale.soldAt.toISOString(),
    counter: sale.counter.name,
    customer: [sale.customerName, sale.customerMobile].filter(Boolean).join(" · ") || "Walk-in",
    createdBy: sale.createdBy,
    status: sale.status,
    voidedBy: sale.voidedBy,
    voidedAt: sale.voidedAt?.toISOString() ?? null,
    voidReason: sale.voidReason,
    subtotal: num(sale.subtotal),
    discount: num(sale.discount),
    vatAmount: num(sale.vatAmount),
    total: num(sale.total),
    lines: sale.lines.map((l) => ({ code: l.item.code, name: l.item.name, uom: l.item.uom, qty: num(l.qty), rate: num(l.rate), discount: num(l.discount), amount: num(l.amount) })),
  };
}
