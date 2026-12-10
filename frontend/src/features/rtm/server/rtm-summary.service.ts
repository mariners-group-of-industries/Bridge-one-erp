import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { DATE, dateRange, distributorInOffice, num, r2, r3, selectedOffice, unitIds } from "./common";
import { daysOf } from "./date-wise-sales.service";
import { areaUnder } from "./retail-order.service";
import { outletInScope } from "./sr-scope";

/**
 * RTM Summary Report (as on Managerium's RTM Sales Reports): per distributor, From – To,
 * the retail orders, deliveries, returns, net sales and outlet collections on the outlets of
 * the area (National › … › Market), all optional, as are Item and Distributor.
 *
 *  - Outlets: the distributor's active, approved outlets in the area; Ordered Outlets: those
 *    that ordered in the period.
 *  - Order / Delivery / Return: qty (paid, free goods left out) and value. Values are after
 *    discounts: a delivery's discount is spread over its lines by value, an order line's
 *    own discount is taken off it.
 *  - Net Sales = Delivery − Return; Collection: outlet collections.
 *
 * With an Item picked, qty and value are that item's lines and Collection is left out (a
 * collection is not per item). A signed-in SR sees only their own Base Points.
 */

const opt = (v: unknown) => (v === "" || v === null ? undefined : v);
const optUuid = z.preprocess(opt, z.guid().optional());

const reportSchema = z
  .object({
    from: z.string().regex(DATE, "Pick the From Date."),
    to: z.string().regex(DATE, "Pick the To Date."),
    itemId: optUuid,
    distributorId: optUuid,
    aboveId: optUuid,
    basePointId: optUuid,
    routeId: optUuid,
    marketId: optUuid,
  })
  .refine((f) => f.from <= f.to, { message: "To Date must be on or after From Date.", path: ["to"] });

export interface RtmSummaryRow {
  distributorId: string;
  code: string;
  name: string;
  customerGroup: string | null;
  outlets: number;
  orderedOutlets: number;
  orders: number;
  orderQty: number;
  orderValue: number;
  deliveries: number;
  deliveryQty: number;
  deliveryValue: number;
  returnQty: number;
  returnValue: number;
  netSales: number;
  collection: number;
}

export async function rtmSummaryReport(actor: Actor, raw: unknown): Promise<{ rows: RtmSummaryRow[]; withCollection: boolean }> {
  const f = reportSchema.parse(raw);
  if (!selectedOffice()) throw badRequest("Select the office.");
  if (daysOf(f.from, f.to).length > 366) throw badRequest("Pick at most one year.");
  const units = await unitIds(actor);
  const picked = f.marketId || f.routeId || f.basePointId || f.aboveId;
  const under = picked ? (await areaUnder(actor, f)).under : undefined;
  const inArea = under ? { areas: { some: { nodeId: { in: under } } } } : {};
  const scope = await outletInScope(actor);
  const period = dateRange(f.from, f.to);

  const where = {
    businessUnitId: { in: units },
    ...distributorInOffice(),
    ...(f.distributorId ? { distributorId: f.distributorId } : {}),
    ...(f.itemId ? { lines: { some: { itemId: f.itemId } } } : {}),
    AND: [{ outlet: inArea }, scope],
  };
  const lineWhere = f.itemId ? { itemId: f.itemId } : {};
  const distributor = { select: { code: true, name: true, customerGroup: { select: { name: true } } } };

  const [orders, deliveries, returns, collections, outlets] = await Promise.all([
    db().rtmOrder.findMany({
      where: { ...where, status: { not: "CANCELLED" }, orderDate: period } as Prisma.RtmOrderWhereInput,
      select: { distributorId: true, outletId: true, total: true, distributor, lines: { where: lineWhere, select: { qty: true, amount: true, discount: true, isFree: true } } },
    }),
    db().rtmDelivery.findMany({
      where: { ...where, status: { not: "CANCELLED" }, deliveryDate: period } as Prisma.RtmDeliveryWhereInput,
      select: { distributorId: true, subtotal: true, total: true, distributor, lines: { where: lineWhere, select: { qty: true, rate: true, amount: true } } },
    }),
    db().rtmReturn.findMany({
      where: { ...where, status: "COMPLETED", returnDate: period } as Prisma.RtmReturnWhereInput,
      select: { distributorId: true, total: true, distributor, lines: { where: lineWhere, select: { qty: true, amount: true } } },
    }),
    f.itemId
      ? Promise.resolve([])
      : db().rtmCollection.findMany({
          where: { businessUnitId: { in: units }, ...distributorInOffice(), ...(f.distributorId ? { distributorId: f.distributorId } : {}), AND: [{ outlet: inArea }, scope], status: { not: "CANCELLED" }, collectionDate: period } as Prisma.RtmCollectionWhereInput,
          select: { distributorId: true, amount: true, distributor },
        }),
    db().rtmOutlet.groupBy({
      by: ["distributorId"],
      where: { businessUnitId: { in: units }, isActive: true, approvalStatus: "APPROVED", ...distributorInOffice(), ...(f.distributorId ? { distributorId: f.distributorId } : {}), AND: [inArea, scope.outlet ?? {}] } as Prisma.RtmOutletWhereInput,
      _count: { _all: true },
    }),
  ]);

  type Acc = Omit<RtmSummaryRow, "orderedOutlets" | "netSales"> & { ordered: Set<string> };
  const rows = new Map<string, Acc>();
  const row = (id: string, d: { code: string; name: string; customerGroup: { name: string } | null }) =>
    rows.get(id) ??
    rows
      .set(id, { distributorId: id, code: d.code, name: d.name, customerGroup: d.customerGroup?.name ?? null, outlets: 0, orders: 0, orderQty: 0, orderValue: 0, deliveries: 0, deliveryQty: 0, deliveryValue: 0, returnQty: 0, returnValue: 0, collection: 0, ordered: new Set() })
      .get(id)!;

  for (const o of orders) {
    const r = row(o.distributorId, o.distributor);
    r.orders += 1;
    r.ordered.add(o.outletId);
    r.orderQty += o.lines.filter((l) => !l.isFree).reduce((t, l) => t + num(l.qty), 0);
    r.orderValue += f.itemId ? o.lines.reduce((t, l) => t + num(l.amount) - num(l.discount), 0) : num(o.total);
  }
  for (const d of deliveries) {
    const r = row(d.distributorId, d.distributor);
    r.deliveries += 1;
    r.deliveryQty += d.lines.filter((l) => num(l.rate) > 0).reduce((t, l) => t + num(l.qty), 0);
    // An item's lines: their share of the delivery's total after discounts.
    r.deliveryValue += f.itemId ? d.lines.reduce((t, l) => t + (num(d.subtotal) > 0 ? (num(l.amount) * num(d.total)) / num(d.subtotal) : num(l.amount)), 0) : num(d.total);
  }
  for (const x of returns) {
    const r = row(x.distributorId, x.distributor);
    r.returnQty += x.lines.reduce((t, l) => t + num(l.qty), 0);
    r.returnValue += f.itemId ? x.lines.reduce((t, l) => t + num(l.amount), 0) : num(x.total);
  }
  for (const c of collections) row(c.distributorId, c.distributor).collection += num(c.amount);

  // Outlet counts, also for distributors with no document in the period.
  const counts = new Map(outlets.map((o) => [o.distributorId, o._count._all]));
  const missing = [...counts.keys()].filter((id) => !rows.has(id));
  if (missing.length)
    for (const d of await db().customer.findMany({ where: { id: { in: missing } }, select: { id: true, ...distributor.select } })) row(d.id, d);
  for (const [id, n] of counts) rows.get(id)!.outlets = n;

  return {
    withCollection: !f.itemId,
    rows: [...rows.values()]
      .map(({ ordered, ...r }) => ({
        ...r,
        orderedOutlets: ordered.size,
        orderQty: r3(r.orderQty),
        orderValue: r2(r.orderValue),
        deliveryQty: r3(r.deliveryQty),
        deliveryValue: r2(r.deliveryValue),
        returnQty: r3(r.returnQty),
        returnValue: r2(r.returnValue),
        netSales: r2(r.deliveryValue - r.returnValue),
        collection: r2(r.collection),
      }))
      .sort((a, b) => b.netSales - a.netSales || a.name.localeCompare(b.name)),
  };
}
