import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { DATE, DISTRIBUTOR, dateRange, inOffice, num, r2, selectedOffice, toDbDate, unitIds } from "./common";
import { daysOf } from "./date-wise-sales.service";
import { areaUnder, pricedItems } from "./retail-order.service";
import { outletInScope } from "./sr-scope";

/**
 * Primary Vs Secondary Report (as on Managerium's RTM Sales Reports): per distributor of the
 * office, From – To, what the company sold to the distributor (Primary, Sales module) next to
 * what the distributor sold to outlets (Secondary, RTM). Area (National › … › Market) is
 * optional: it keeps the distributors serving it (Base Point there, or an outlet there) and
 * narrows the secondary figures to its outlets.
 *
 * PRIMARY
 *  - Lifting Target: none is kept yet (Target Setup's distributor targets are IMS targets): 0.
 *  - Requisition Value: Sales Orders of the period sent for approval or beyond (not Draft or
 *    Cancelled); Order: those Approved or Completed; (%) = Order ÷ Requisition.
 *  - Delivery: submitted Sales Deliveries (invoice total); (%) = Delivery ÷ Order.
 *  - UnDelivered Value: the period's approved orders less what has been delivered against them.
 *  - Deposite: submitted Sales Collections; (%) = Deposite ÷ Delivery.
 *  - As of Due: the customer's balance on To Date (deliveries − returns − collections, plus
 *    journals against the customer such as the opening balance); Last Month Due: the same
 *    the day before From Date.
 *  - Scope Of Requisition: Credit Limit (Customer Profile) − As of Due.
 *  - Lifting Return Amount: submitted Sales Returns.
 *  - Transfer Amount: Distributor Stock Transfers issued in the period, in − out, at TP.
 *
 * SECONDARY
 *  - Ims Target: Distributor Wise Value targets (Target Setup) of the months From – To touches.
 *  - IMS: deliveries to outlets − posted returns (after discounts); (%) = IMS ÷ Ims Target.
 *  - Retail Order Value, Outlet Collection; Closing Stock Value: stock on To Date × TP.
 */

const opt = (v: unknown) => (v === "" || v === null ? undefined : v);
const optUuid = z.preprocess(opt, z.guid().optional());

const reportSchema = z
  .object({
    from: z.string().regex(DATE, "Pick the From Date."),
    to: z.string().regex(DATE, "Pick the To Date."),
    aboveId: optUuid,
    basePointId: optUuid,
    routeId: optUuid,
    marketId: optUuid,
  })
  .refine((f) => f.from <= f.to, { message: "To Date must be on or after From Date.", path: ["to"] });

export interface PrimarySecondaryRow {
  distributorId: string;
  code: string;
  name: string;
  liftingTarget: number;
  requisition: number;
  order: number;
  orderPct: number | null;
  delivery: number;
  deliveryPct: number | null;
  undelivered: number;
  deposit: number;
  depositPct: number | null;
  scope: number;
  asOfDue: number;
  lastMonthDue: number;
  liftingReturn: number;
  transfer: number;
  imsTarget: number;
  ims: number;
  imsPct: number | null;
  retailOrder: number;
  outletCollection: number;
  closingStock: number;
}

const REQUISITION = ["PENDING_APPROVAL", "APPROVED", "COMPLETED"] as const;
const ORDERED = new Set(["APPROVED", "COMPLETED"]);
const pct = (part: number, whole: number) => (whole > 0 ? r2((part / whole) * 100) : null);
/** Vouchers posted from sales documents: already counted through the documents. */
const SALES_SOURCES = ["SALES_DELIVERY", "SALES_RETURN", "SALES_COLLECTION"];

/** Each customer's balance on `day`: sales documents and other journals against the customer. */
async function duesOn(units: string[], ids: string[], day: string) {
  const asOf = toDbDate(day);
  const scope = { businessUnitId: { in: units }, customerId: { in: ids }, status: "SUBMITTED" as const };
  const [delivered, returned, collected, journals] = await Promise.all([
    db().salesDelivery.groupBy({ by: ["customerId"], where: { ...scope, deletedAt: null, deliveryDate: { lte: asOf } }, _sum: { totalAmount: true } }),
    db().salesReturn.groupBy({ by: ["customerId"], where: { ...scope, returnDate: { lte: asOf } }, _sum: { totalAmount: true } }),
    db().salesCollection.groupBy({ by: ["customerId"], where: { ...scope, collectionDate: { lte: asOf } }, _sum: { amount: true } }),
    db().journalVoucherLine.groupBy({
      by: ["partnerId"],
      where: { partnerType: "CUSTOMER", partnerId: { in: ids }, voucher: { status: "POSTED", transactionDate: { lte: asOf }, OR: [{ sourceType: null }, { sourceType: { notIn: SALES_SOURCES } }] } },
      _sum: { debit: true, credit: true },
    }),
  ]);
  const due = new Map<string, number>();
  const add = (id: string, n: number) => due.set(id, (due.get(id) ?? 0) + n);
  for (const r of delivered) add(r.customerId, num(r._sum.totalAmount));
  for (const r of returned) add(r.customerId, -num(r._sum.totalAmount));
  for (const r of collected) add(r.customerId, -num(r._sum.amount));
  for (const r of journals) add(r.partnerId!, num(r._sum.debit) - num(r._sum.credit));
  return due;
}

export async function primarySecondaryReport(actor: Actor, raw: unknown): Promise<PrimarySecondaryRow[]> {
  const f = reportSchema.parse(raw);
  if (!selectedOffice()) throw badRequest("Select the office.");
  const days = daysOf(f.from, f.to);
  if (days.length > 366) throw badRequest("Pick at most one year.");
  const units = await unitIds(actor);
  const picked = f.marketId || f.routeId || f.basePointId || f.aboveId;
  const under = picked ? (await areaUnder(actor, f)).under : undefined;
  const months = [...new Set(days.map((d) => d.slice(0, 7)))];
  const period = dateRange(f.from, f.to);
  const dayBefore = new Date(Date.parse(`${f.from}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

  const distributors = await db().customer.findMany({
    where: {
      AND: [
        DISTRIBUTOR,
        { businessUnitId: { in: units }, ...inOffice() },
        ...(under ? [{ OR: [{ basePointId: { in: under } }, { rtmOutlets: { some: { areas: { some: { nodeId: { in: under } } } } } }] }] : []),
      ],
    },
    select: { id: true, code: true, name: true, creditLimit: true },
    orderBy: { name: "asc" },
  });
  if (!distributors.length) return [];
  const ids = distributors.map((d) => d.id);
  const live = { businessUnitId: { in: units }, customerId: { in: ids }, status: "SUBMITTED" as const };
  // Secondary documents: the distributors' outlets in the area (and a signed-in SR's own Base Points).
  const rtmWhere = { businessUnitId: { in: units }, distributorId: { in: ids }, AND: [under ? { outlet: { areas: { some: { nodeId: { in: under } } } } } : {}, await outletInScope(actor)] };

  const [orders, deliveries, deposits, returns, asOfDue, lastMonthDue, transfers, imsTargets, rtmDeliveries, rtmReturns, rtmOrders, rtmCollections, stock, priced] = await Promise.all([
    db().salesOrder.findMany({
      where: { businessUnitId: { in: units }, customerId: { in: ids }, status: { in: [...REQUISITION] }, orderDate: period },
      select: { customerId: true, status: true, salesTotal: true, deliveries: { where: { status: "SUBMITTED", deletedAt: null }, select: { totalAmount: true } } },
    }),
    db().salesDelivery.groupBy({ by: ["customerId"], where: { ...live, deletedAt: null, deliveryDate: period }, _sum: { totalAmount: true } }),
    db().salesCollection.groupBy({ by: ["customerId"], where: { ...live, collectionDate: period }, _sum: { amount: true } }),
    db().salesReturn.groupBy({ by: ["customerId"], where: { ...live, returnDate: period }, _sum: { totalAmount: true } }),
    duesOn(units, ids, f.to),
    duesOn(units, ids, dayBefore),
    db().rtmStockTransfer.findMany({
      where: { businessUnitId: { in: units }, issuedAt: { not: null }, requestDate: period, OR: [{ fromDistributorId: { in: ids } }, { toDistributorId: { in: ids } }] },
      select: { fromDistributorId: true, toDistributorId: true, lines: { select: { itemId: true, issuedQty: true } } },
    }),
    db().rtmTarget.groupBy({ by: ["distributorId"], where: { businessUnitId: { in: units }, distributorId: { in: ids }, employeeId: null, routeNodeId: null, itemId: null, month: { in: months } }, _sum: { targetValue: true } }),
    db().rtmDelivery.groupBy({ by: ["distributorId"], where: { ...rtmWhere, status: { not: "CANCELLED" }, deliveryDate: period } as Prisma.RtmDeliveryWhereInput, _sum: { total: true } }),
    db().rtmReturn.groupBy({ by: ["distributorId"], where: { ...rtmWhere, status: "COMPLETED", returnDate: period } as Prisma.RtmReturnWhereInput, _sum: { total: true } }),
    db().rtmOrder.groupBy({ by: ["distributorId"], where: { ...rtmWhere, status: { not: "CANCELLED" }, orderDate: period } as Prisma.RtmOrderWhereInput, _sum: { total: true } }),
    db().rtmCollection.groupBy({ by: ["distributorId"], where: { ...rtmWhere, status: { not: "CANCELLED" }, collectionDate: period } as Prisma.RtmCollectionWhereInput, _sum: { amount: true } }),
    db().rtmStockEntry.groupBy({ by: ["distributorId", "itemId"], where: { distributorId: { in: ids }, postingDate: { lte: toDbDate(f.to) } }, _sum: { qty: true } }),
    pricedItems(db(), units, f.to),
  ]);

  const tp = new Map(priced.map((i) => [i.id, i.tp]));
  const sumBy = <K extends string>(rows: ({ [k in K]: string | null } & { _sum: Record<string, unknown> })[], key: K, field: string) =>
    new Map(rows.map((r) => [r[key] as string, num(r._sum[field])]));
  const delivered = sumBy(deliveries, "customerId", "totalAmount");
  const deposited = sumBy(deposits, "customerId", "amount");
  const returned = sumBy(returns, "customerId", "totalAmount");
  const target = sumBy(imsTargets, "distributorId", "targetValue");
  const imsOut = sumBy(rtmDeliveries, "distributorId", "total");
  const imsBack = sumBy(rtmReturns, "distributorId", "total");
  const retail = sumBy(rtmOrders, "distributorId", "total");
  const collected = sumBy(rtmCollections, "distributorId", "amount");

  const primary = new Map<string, { requisition: number; order: number; undelivered: number }>();
  for (const o of orders) {
    const p = primary.get(o.customerId) ?? { requisition: 0, order: 0, undelivered: 0 };
    p.requisition += num(o.salesTotal);
    if (ORDERED.has(o.status)) {
      p.order += num(o.salesTotal);
      p.undelivered += Math.max(0, num(o.salesTotal) - o.deliveries.reduce((t, d) => t + num(d.totalAmount), 0));
    }
    primary.set(o.customerId, p);
  }
  const transfer = new Map<string, number>();
  for (const t of transfers) {
    const value = t.lines.reduce((s, l) => s + num(l.issuedQty) * (tp.get(l.itemId) ?? 0), 0);
    transfer.set(t.toDistributorId, (transfer.get(t.toDistributorId) ?? 0) + value);
    transfer.set(t.fromDistributorId, (transfer.get(t.fromDistributorId) ?? 0) - value);
  }
  const closing = new Map<string, number>();
  for (const s of stock) closing.set(s.distributorId, (closing.get(s.distributorId) ?? 0) + num(s._sum.qty) * (tp.get(s.itemId) ?? 0));

  return distributors.map((d) => {
    const p = primary.get(d.id) ?? { requisition: 0, order: 0, undelivered: 0 };
    const delivery = delivered.get(d.id) ?? 0;
    const deposit = deposited.get(d.id) ?? 0;
    const due = asOfDue.get(d.id) ?? 0;
    const imsTarget = target.get(d.id) ?? 0;
    const ims = (imsOut.get(d.id) ?? 0) - (imsBack.get(d.id) ?? 0);
    return {
      distributorId: d.id,
      code: d.code,
      name: d.name,
      liftingTarget: 0,
      requisition: r2(p.requisition),
      order: r2(p.order),
      orderPct: pct(p.order, p.requisition),
      delivery: r2(delivery),
      deliveryPct: pct(delivery, p.order),
      undelivered: r2(p.undelivered),
      deposit: r2(deposit),
      depositPct: pct(deposit, delivery),
      scope: r2(num(d.creditLimit) - due),
      asOfDue: r2(due),
      lastMonthDue: r2(lastMonthDue.get(d.id) ?? 0),
      liftingReturn: r2(returned.get(d.id) ?? 0),
      transfer: r2(transfer.get(d.id) ?? 0),
      imsTarget: r2(imsTarget),
      ims: r2(ims),
      imsPct: pct(ims, imsTarget),
      retailOrder: r2(retail.get(d.id) ?? 0),
      outletCollection: r2(collected.get(d.id) ?? 0),
      closingStock: r2(closing.get(d.id) ?? 0),
    };
  });
}
