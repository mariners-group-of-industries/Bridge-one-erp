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
 * Item Wise Order & Delivery Report (as on Managerium's RTM Sales Reports): per item, From –
 * To, what outlets ordered and what was delivered and returned. National › … › Market,
 * Distributor and Item are optional; "Distributor Wise" and "Outlet Wise" split each item's
 * row by distributor and / or outlet.
 *
 *  - Order Qty / Value: paid lines of the period's retail orders (value after the line's
 *    discount); Free Qty: offer goods on them; Pending Qty: ordered less delivered on them.
 *  - Delivery Qty / Value: paid lines of the period's deliveries (value after the delivery's
 *    discounts, spread over its lines by value); Return Qty / Value: posted returns.
 *  - Net Qty / Value: Delivery − Return.
 *
 * A signed-in SR sees only their own Base Points.
 */

const opt = (v: unknown) => (v === "" || v === null ? undefined : v);
const optUuid = z.preprocess(opt, z.guid().optional());
const flag = z.preprocess((v) => v === "true" || v === true, z.boolean());

const reportSchema = z
  .object({
    from: z.string().regex(DATE, "Pick the From Date."),
    to: z.string().regex(DATE, "Pick the To Date."),
    itemId: optUuid,
    distributorId: optUuid,
    distributorWise: flag,
    outletWise: flag,
    aboveId: optUuid,
    basePointId: optUuid,
    routeId: optUuid,
    marketId: optUuid,
  })
  .refine((f) => f.from <= f.to, { message: "To Date must be on or after From Date.", path: ["to"] });

export interface ItemOrderDeliveryRow {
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

type Party = { distributor: { name: string }; outlet: { id: string; code: string; name: string }; distributorId: string };

export async function itemOrderDeliveryReport(actor: Actor, raw: unknown): Promise<ItemOrderDeliveryRow[]> {
  const f = reportSchema.parse(raw);
  if (!selectedOffice()) throw badRequest("Select the office.");
  if (daysOf(f.from, f.to).length > 366) throw badRequest("Pick at most one year.");
  const units = await unitIds(actor);
  const picked = f.marketId || f.routeId || f.basePointId || f.aboveId;
  const under = picked ? (await areaUnder(actor, f)).under : undefined;
  const period = dateRange(f.from, f.to);
  const where = {
    businessUnitId: { in: units },
    ...distributorInOffice(),
    ...(f.distributorId ? { distributorId: f.distributorId } : {}),
    ...(f.itemId ? { lines: { some: { itemId: f.itemId } } } : {}),
    AND: [under ? { outlet: { areas: { some: { nodeId: { in: under } } } } } : {}, await outletInScope(actor)],
  };
  const lineWhere = f.itemId ? { itemId: f.itemId } : {};
  const party = { distributorId: true, distributor: { select: { name: true } }, outlet: { select: { id: true, code: true, name: true } } } as const;

  const [orders, deliveries, returns] = await Promise.all([
    db().rtmOrder.findMany({
      where: { ...where, status: { not: "CANCELLED" }, orderDate: period } as Prisma.RtmOrderWhereInput,
      select: { ...party, lines: { where: lineWhere, select: { itemId: true, qty: true, deliveredQty: true, amount: true, discount: true, isFree: true } } },
    }),
    db().rtmDelivery.findMany({
      where: { ...where, status: { not: "CANCELLED" }, deliveryDate: period } as Prisma.RtmDeliveryWhereInput,
      select: { ...party, subtotal: true, total: true, lines: { where: lineWhere, select: { itemId: true, qty: true, rate: true, amount: true } } },
    }),
    db().rtmReturn.findMany({
      where: { ...where, status: "COMPLETED", returnDate: period } as Prisma.RtmReturnWhereInput,
      select: { ...party, lines: { where: lineWhere, select: { itemId: true, qty: true, amount: true } } },
    }),
  ]);

  type Acc = Omit<ItemOrderDeliveryRow, "itemCode" | "itemName" | "uom" | "netQty" | "netValue"> & { itemId: string };
  const rows = new Map<string, Acc>();
  const row = (d: Party, itemId: string) => {
    const key = [itemId, f.distributorWise || f.outletWise ? d.distributorId : "", f.outletWise ? d.outlet.id : ""].join(":");
    return (
      rows.get(key) ??
      rows
        .set(key, {
          key,
          itemId,
          distributor: f.distributorWise || f.outletWise ? d.distributor.name : null,
          outletCode: f.outletWise ? d.outlet.code : null,
          outlet: f.outletWise ? d.outlet.name : null,
          orderQty: 0,
          freeQty: 0,
          orderValue: 0,
          pendingQty: 0,
          deliveryQty: 0,
          deliveryValue: 0,
          returnQty: 0,
          returnValue: 0,
        })
        .get(key)!
    );
  };
  for (const o of orders)
    for (const l of o.lines) {
      const r = row(o, l.itemId);
      if (l.isFree) r.freeQty += num(l.qty);
      else {
        r.orderQty += num(l.qty);
        r.orderValue += num(l.amount) - num(l.discount);
        r.pendingQty += Math.max(0, num(l.qty) - num(l.deliveredQty));
      }
    }
  for (const d of deliveries)
    for (const l of d.lines) {
      if (num(l.rate) <= 0) continue; // free goods
      const r = row(d, l.itemId);
      r.deliveryQty += num(l.qty);
      r.deliveryValue += num(d.subtotal) > 0 ? (num(l.amount) * num(d.total)) / num(d.subtotal) : num(l.amount);
    }
  for (const x of returns)
    for (const l of x.lines) {
      const r = row(x, l.itemId);
      r.returnQty += num(l.qty);
      r.returnValue += num(l.amount);
    }

  const ids = [...new Set([...rows.values()].map((r) => r.itemId))];
  const items = ids.length ? await inSerialOrder(await db().item.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, name: true, uom: true } }), units) : [];
  const order = new Map(items.map((i, n) => [i.id, n]));
  const itemOf = new Map(items.map((i) => [i.id, i]));
  return [...rows.values()]
    .sort((a, b) => (order.get(a.itemId) ?? 0) - (order.get(b.itemId) ?? 0) || (a.distributor ?? "").localeCompare(b.distributor ?? "") || (a.outlet ?? "").localeCompare(b.outlet ?? ""))
    .map(({ itemId, ...r }) => ({
      ...r,
      itemCode: itemOf.get(itemId)?.code ?? "",
      itemName: itemOf.get(itemId)?.name ?? "",
      uom: itemOf.get(itemId)?.uom ?? "",
      orderQty: r3(r.orderQty),
      freeQty: r3(r.freeQty),
      orderValue: r2(r.orderValue),
      pendingQty: r3(r.pendingQty),
      deliveryQty: r3(r.deliveryQty),
      deliveryValue: r2(r.deliveryValue),
      returnQty: r3(r.returnQty),
      returnValue: r2(r.returnValue),
      netQty: r3(r.deliveryQty - r.returnQty),
      netValue: r2(r.deliveryValue - r.returnValue),
    }));
}
