import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { DATE, dateRange, distributorInOffice, num, r2, r3, selectedOffice, unitIds } from "./common";
import { daysOf } from "./date-wise-sales.service";
import { inSerialOrder } from "./item-serial-order";
import { areaUnder } from "./retail-order.service";
import { outletInScope } from "./sr-scope";

/**
 * Item Wise Order Status Report (as on Managerium's RTM Sales Reports): per item, the retail
 * orders of From – To split by where they stand. National › … › Market narrows it.
 *
 *  - Orders: how many orders carry the item; Order Qty: paid quantity on all of them.
 *  - Pending / Approved / Completed / Rejected / Cancelled: that quantity by the order's status.
 *  - Delivered Qty: delivered against the orders; Undelivered Qty: Pending + Approved +
 *    Completed less delivered; Order Value: the live orders' value (not Rejected or
 *    Cancelled) after line discounts. Free goods are left out.
 *
 * A signed-in SR sees only their own Base Points.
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

export interface ItemOrderStatusRow {
  itemId: string;
  itemCode: string;
  itemName: string;
  uom: string;
  orders: number;
  orderQty: number;
  pending: number;
  approved: number;
  completed: number;
  rejected: number;
  cancelled: number;
  delivered: number;
  undelivered: number;
  orderValue: number;
}

const DEAD = new Set(["REJECTED", "CANCELLED"]);

export async function itemOrderStatusReport(actor: Actor, raw: unknown): Promise<ItemOrderStatusRow[]> {
  const f = reportSchema.parse(raw);
  if (!selectedOffice()) throw badRequest("Select the office.");
  if (daysOf(f.from, f.to).length > 366) throw badRequest("Pick at most one year.");
  const units = await unitIds(actor);
  const picked = f.marketId || f.routeId || f.basePointId || f.aboveId;
  const under = picked ? (await areaUnder(actor, f)).under : undefined;

  const orders = await db().rtmOrder.findMany({
    where: {
      businessUnitId: { in: units },
      ...distributorInOffice(),
      orderDate: dateRange(f.from, f.to),
      AND: [under ? { outlet: { areas: { some: { nodeId: { in: under } } } } } : {}, await outletInScope(actor)],
    } as Prisma.RtmOrderWhereInput,
    select: { id: true, status: true, lines: { where: { isFree: false }, select: { itemId: true, qty: true, deliveredQty: true, amount: true, discount: true } } },
  });

  type Acc = Omit<ItemOrderStatusRow, "itemId" | "itemCode" | "itemName" | "uom" | "orders"> & { orders: Set<string> };
  const acc = new Map<string, Acc>();
  for (const o of orders)
    for (const l of o.lines) {
      const a =
        acc.get(l.itemId) ??
        acc.set(l.itemId, { orders: new Set(), orderQty: 0, pending: 0, approved: 0, completed: 0, rejected: 0, cancelled: 0, delivered: 0, undelivered: 0, orderValue: 0 }).get(l.itemId)!;
      const q = num(l.qty);
      a.orders.add(o.id);
      a.orderQty += q;
      a.delivered += num(l.deliveredQty);
      if (o.status === "PENDING") a.pending += q;
      else if (o.status === "APPROVED") a.approved += q;
      else if (o.status === "COMPLETED") a.completed += q;
      else if (o.status === "REJECTED") a.rejected += q;
      else if (o.status === "CANCELLED") a.cancelled += q;
      if (!DEAD.has(o.status)) {
        a.undelivered += Math.max(0, q - num(l.deliveredQty));
        a.orderValue += num(l.amount) - num(l.discount);
      }
    }
  if (!acc.size) return [];

  const items = await inSerialOrder(await db().item.findMany({ where: { id: { in: [...acc.keys()] } }, select: { id: true, code: true, name: true, uom: true } }), units);
  return items.map((i) => {
    const a = acc.get(i.id)!;
    return {
      itemId: i.id,
      itemCode: i.code,
      itemName: i.name,
      uom: i.uom,
      orders: a.orders.size,
      orderQty: r3(a.orderQty),
      pending: r3(a.pending),
      approved: r3(a.approved),
      completed: r3(a.completed),
      rejected: r3(a.rejected),
      cancelled: r3(a.cancelled),
      delivered: r3(a.delivered),
      undelivered: r3(a.undelivered),
      orderValue: r2(a.orderValue),
    };
  });
}
