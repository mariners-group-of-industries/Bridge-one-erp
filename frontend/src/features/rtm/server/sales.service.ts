import { z } from "zod";
import { badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import {
  DATE,
  actorName,
  dateRange,
  documentNumber,
  fromDbDate,
  lockDistributor,
  num,
  postDistributorStock,
  r2,
  r3,
  requireEmployee,
  requireItems,
  requireOutlet,
  toDbDate,
  unitIds,
  distributorInOffice,
  type Client,
  type Tx,
} from "./common";
import { getSettings } from "./masters.service";
import { assertNoOrderYet, priceLines, retailOrderInput } from "./retail-order.service";
import { logOrderVisit } from "./field-day.service";
import { assertMayCreateAsSr, branchFeature } from "./branch-config.service";
import { assertActiveFieldDay, assertOrderable, orderableStock } from "./order-stock";
import { salesForceScope } from "./territory.service";
import { outletInScope } from "./sr-scope";

const optUuid = z.preprocess((v) => (v === "" ? undefined : v), z.guid().optional());
const text = (max: number) => z.string().trim().max(max).optional().transform((v) => v || undefined);

export interface ListFilters {
  from?: string;
  to?: string;
  distributorId?: string;
  outletId?: string;
  status?: string;
  /** Base point, route or market (Sales Territory node): the sales force covering it. */
  nodeId?: string;
  /** Outlets of a base point / route / market (their area in Outlet Setup). */
  outletIds?: string[];
  /** Sales force (employee). */
  srId?: string;
}

/** `srId` condition for a list limited to a sales force (see salesForceScope). */
async function srWhere(actor: Actor, f: ListFilters) {
  const ids = await salesForceScope(actor, f);
  return ids ? { srId: { in: ids } } : {};
}

const linesDto = (lines: { itemId: string; qty: unknown; rate: unknown; amount: unknown; item: { code: string; name: string; uom: string } }[]) =>
  lines.map((l) => ({ itemId: l.itemId, itemCode: l.item.code, itemName: l.item.name, uom: l.item.uom, qty: num(l.qty), rate: num(l.rate), amount: num(l.amount) }));
const itemSelect = { item: { select: { code: true, name: true, uom: true } } } as const;

/** What an outlet owes: deliveries − collections − returns. */
export async function outletBalances(client: Client, outletIds: string[]) {
  const where = { outletId: { in: outletIds }, status: { not: "CANCELLED" as const } };
  const [d, c, r] = await Promise.all([
    client.rtmDelivery.groupBy({ by: ["outletId"], where, _sum: { total: true } }),
    client.rtmCollection.groupBy({ by: ["outletId"], where, _sum: { amount: true } }),
    // A return counts once it is posted (not pending approval or rejected).
    client.rtmReturn.groupBy({ by: ["outletId"], where: { ...where, status: "COMPLETED" }, _sum: { total: true } }),
  ]);
  const balance = new Map(outletIds.map((id) => [id, 0]));
  for (const x of d) balance.set(x.outletId, (balance.get(x.outletId) ?? 0) + num(x._sum.total));
  for (const x of c) balance.set(x.outletId, (balance.get(x.outletId) ?? 0) - num(x._sum.amount));
  for (const x of r) balance.set(x.outletId, (balance.get(x.outletId) ?? 0) - num(x._sum.total));
  for (const [k, v] of balance) balance.set(k, r2(v));
  return balance;
}

async function assertCredit(client: Client, outletId: string, businessUnitId: string, adding: number) {
  if ((await getSettings(businessUnitId, client)).enforceCreditLimit !== "true") return;
  const outlet = await client.rtmOutlet.findUniqueOrThrow({ where: { id: outletId }, select: { name: true, creditLimit: true } });
  if (outlet.creditLimit === null) return;
  const due = (await outletBalances(client, [outletId])).get(outletId) ?? 0;
  if (due + adding > num(outlet.creditLimit) + 0.005) {
    throw badRequest(`${outlet.name} would owe ${r2(due + adding)}, over its credit limit of ${num(outlet.creditLimit)}.`);
  }
}

// ── Retail orders ────────────────────────────────────────────────────────────

const orderInclude = {
  outlet: { select: { name: true, code: true, phone: true } },
  distributor: { select: { name: true } },
  sr: { select: { name: true, employeeCode: true } },
  offer: { select: { name: true } },
  lines: { orderBy: { lineNo: "asc" as const }, include: itemSelect },
  deliveries: { select: { number: true } },
};

export async function listOrders(actor: Actor, f: ListFilters = {}) {
  const units = await unitIds(actor);
  const rows = await db().rtmOrder.findMany({
    where: {
      businessUnitId: { in: units }, ...distributorInOffice(), ...(await outletInScope(actor)),
      ...(f.from || f.to ? { orderDate: dateRange(f.from, f.to) } : {}),
      ...(f.distributorId ? { distributorId: f.distributorId } : {}),
      ...(f.outletId ? { outletId: f.outletId } : {}),
      ...(f.outletIds ? { outletId: { in: f.outletIds } } : {}),
      ...(f.status ? { status: f.status as never } : {}),
      ...(await srWhere(actor, f)),
    },
    include: orderInclude,
    orderBy: [{ orderDate: "desc" }, { createdAt: "desc" }],
    take: 2000,
  });
  return rows.map((o) => {
    const ordered = o.lines.reduce((t, l) => t + num(l.qty), 0);
    const delivered = o.lines.reduce((t, l) => t + num(l.deliveredQty), 0);
    return {
      id: o.id,
      number: o.number,
      orderDate: fromDbDate(o.orderDate),
      outletId: o.outletId,
      outlet: `${o.outlet.code} · ${o.outlet.name}`,
      outletCode: o.outlet.code,
      outletName: o.outlet.name,
      outletPhone: o.outlet.phone,
      distributorId: o.distributorId,
      distributor: o.distributor.name,
      srId: o.srId,
      sr: o.sr?.name ?? null,
      srCode: o.sr?.employeeCode ?? null,
      status: o.status,
      subtotal: num(o.subtotal),
      discount: num(o.discount),
      total: num(o.total),
      offer: o.offer?.name ?? null,
      orderedQty: r3(ordered),
      deliveredQty: r3(delivered),
      deliveries: o.deliveries.map((d) => d.number),
      remarks: o.remarks,
      lines: o.lines.map((l) => ({ ...linesDto([l])[0], lineId: l.id, deliveredQty: num(l.deliveredQty), openQty: r3(num(l.qty) - num(l.deliveredQty)) })),
      updatedAt: o.updatedAt.toISOString(),
    };
  });
}

/**
 * Saves a retail order (Create Retail Order). Rates are the TP in Standard Price
 * Setup on the order date, item offers apply per line and the special discount
 * (if picked) on the whole order; one order per outlet per day.
 */
export async function createOrder(actor: Actor, raw: unknown) {
  const input = retailOrderInput.parse(raw);
  const outlet = await requireOutlet(actor, input.outletId);
  if (!outlet.isActive) throw badRequest("The outlet is inactive.");
  if (outlet.approvalStatus !== "APPROVED") throw badRequest(`${outlet.name} is not approved yet (Outlet Setup).`);
  if (input.srId) await requireEmployee(actor, input.srId);
  // Branch Config switches.
  await assertMayCreateAsSr(actor, outlet.businessUnitId, "retail orders");
  await assertActiveFieldDay(actor, outlet.businessUnitId);
  const checkStock = await branchFeature(outlet.businessUnitId, "stockCheckInSecondarySales");
  const id = await db().$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`rtm-order:${outlet.id}:${input.orderDate}`}))`;
    await assertNoOrderYet(tx, outlet.id, input.orderDate);
    const priced = await priceLines(tx, { businessUnitId: outlet.businessUnitId, date: input.orderDate, outletId: outlet.id, channelId: outlet.channelId, lines: input.lines, specialOfferId: input.specialOfferId });
    if (checkStock) {
      await lockDistributor(tx, outlet.distributorId);
      const names = new Map((await tx.item.findMany({ where: { id: { in: priced.lines.map((l) => l.itemId) } }, select: { id: true, name: true } })).map((i) => [i.id, i.name]));
      assertOrderable(await orderableStock(tx, outlet.distributorId, input.orderDate), priced.lines, names);
    }
    const offerId = priced.special?.id ?? priced.lines.find((l) => l.offerId)?.offerId ?? null;
    const order = await tx.rtmOrder.create({
      data: {
        businessUnitId: outlet.businessUnitId,
        number: await documentNumber(tx, outlet.businessUnitId, outlet.distributorId, "ORDER", input.orderDate),
        orderDate: toDbDate(input.orderDate),
        outletId: outlet.id,
        distributorId: outlet.distributorId,
        srId: input.srId ?? null,
        subtotal: priced.subtotal,
        discount: priced.discount,
        total: priced.total,
        offerId,
        remarks: input.remarks ?? null,
        createdBy: actorName(actor),
        lines: { create: priced.lines.map((l, i) => ({ lineNo: i + 1, itemId: l.itemId, qty: l.qty, rate: l.rate, amount: l.amount, discount: l.discount, isFree: l.isFree })) },
      },
      select: { id: true },
    });
    // The outlet ordered after all: it is no longer "No Order" for the day.
    await tx.rtmNoOrder.deleteMany({ where: { outletId: outlet.id, orderDate: toDbDate(input.orderDate) } });
    return order.id;
  });
  await logOrderVisit(actor, { srId: input.srId, outletId: outlet.id, latitude: input.latitude, longitude: input.longitude, remarks: "Retail order" });
  return (await listOrders(actor, { outletId: outlet.id })).find((o) => o.id === id) ?? null;
}

export async function cancelOrder(actor: Actor, id: string) {
  const units = await unitIds(actor);
  const order = await db().rtmOrder.findFirst({ where: { id, businessUnitId: { in: units }, ...(await outletInScope(actor)) }, include: { lines: true } });
  if (!order) throw notFound("Order");
  if (order.status !== "PENDING" || order.lines.some((l) => num(l.deliveredQty) > 0)) throw badRequest(`${order.number} has deliveries and cannot be cancelled.`);
  await db().rtmOrder.update({ where: { id }, data: { status: "CANCELLED" } });
}

// ── Deliveries ───────────────────────────────────────────────────────────────

const deliveryInclude = {
  outlet: { select: { name: true, code: true, phone: true } },
  distributor: { select: { name: true } },
  sr: { select: { name: true, employeeCode: true } },
  order: { select: { number: true } },
  lines: { orderBy: { lineNo: "asc" as const }, include: itemSelect },
};

export async function listDeliveries(actor: Actor, f: ListFilters & { direct?: boolean } = {}) {
  const units = await unitIds(actor);
  const rows = await db().rtmDelivery.findMany({
    where: {
      businessUnitId: { in: units }, ...distributorInOffice(), ...(await outletInScope(actor)),
      ...(f.direct === undefined ? {} : { isDirect: f.direct }),
      ...(f.from || f.to ? { deliveryDate: dateRange(f.from, f.to) } : {}),
      ...(f.distributorId ? { distributorId: f.distributorId } : {}),
      ...(f.outletId ? { outletId: f.outletId } : {}),
      ...(f.outletIds ? { outletId: { in: f.outletIds } } : {}),
      ...(await srWhere(actor, f)),
    },
    include: deliveryInclude,
    orderBy: [{ deliveryDate: "desc" }, { createdAt: "desc" }],
    take: 2000,
  });
  return rows.map((d) => ({
    id: d.id,
    number: d.number,
    deliveryDate: fromDbDate(d.deliveryDate),
    order: d.order?.number ?? null,
    outletId: d.outletId,
    outlet: `${d.outlet.code} · ${d.outlet.name}`,
    outletCode: d.outlet.code,
    outletName: d.outlet.name,
    outletPhone: d.outlet.phone,
    distributorId: d.distributorId,
    distributor: d.distributor.name,
    srId: d.srId,
    sr: d.sr?.name ?? null,
    srCode: d.sr?.employeeCode ?? null,
    isDirect: d.isDirect,
    status: d.status,
    subtotal: num(d.subtotal),
    discount: num(d.discount),
    total: num(d.total),
    remarks: d.remarks,
    lines: linesDto(d.lines),
    updatedAt: d.createdAt.toISOString(),
  }));
}

const deliverSchema = z.object({
  orderId: z.guid("Select the order."),
  deliveryDate: z.string().regex(DATE),
  remarks: text(500),
  lines: z.array(z.object({ lineId: z.guid(), qty: z.coerce.number().finite().min(0) })).min(1),
});

/** Delivers (part of) a retail order: stock leaves the distributor, the outlet owes the amount. */
export async function deliverOrder(actor: Actor, raw: unknown) {
  const input = deliverSchema.parse(raw);
  const units = await unitIds(actor);
  await assertMayDeliver(actor, units, [input.orderId]);
  const number = await db().$transaction((tx) => deliverInTx(tx, actor, units, input));
  return { number };
}

const clearSchema = z.object({
  orderIds: z.array(z.guid()).min(1, "Tick the orders to deliver.").max(200),
  deliveryDate: z.string().regex(DATE, "Pick the delivery date."),
});

/**
 * "Clear Order": delivers everything still open on each ticked order. Each order
 * is its own delivery (and transaction), so one short of stock does not stop the rest.
 */
export async function deliverOrders(actor: Actor, raw: unknown) {
  const input = clearSchema.parse(raw);
  const units = await unitIds(actor);
  await assertMayDeliver(actor, units, input.orderIds);
  const delivered: { orderId: string; number: string }[] = [];
  const failed: { orderId: string; number: string; message: string }[] = [];
  for (const orderId of [...new Set(input.orderIds)]) {
    try {
      const number = await db().$transaction((tx) => deliverInTx(tx, actor, units, { orderId, deliveryDate: input.deliveryDate, lines: "ALL_OPEN" }));
      delivered.push({ orderId, number });
    } catch (error) {
      const order = await db().rtmOrder.findFirst({ where: { id: orderId, businessUnitId: { in: units } }, select: { number: true } });
      failed.push({ orderId, number: order?.number ?? "Order", message: error instanceof Error ? error.message : "Could not deliver." });
    }
  }
  return { delivered, failed };
}

/** Branch Config › Order Create Above SR Level, for the units of the orders (checked before the transaction). */
async function assertMayDeliver(actor: Actor, units: string[], orderIds: string[]) {
  // A signed-in SR delivers only orders of outlets in their Base Points.
  const scope = await outletInScope(actor);
  if (scope.outlet && (await db().rtmOrder.count({ where: { id: { in: orderIds }, businessUnitId: { in: units }, ...scope } })) !== new Set(orderIds).size) throw notFound("Order");
  const orders = await db().rtmOrder.findMany({ where: { id: { in: orderIds }, businessUnitId: { in: units } }, distinct: ["businessUnitId"], select: { businessUnitId: true } });
  for (const o of orders) await assertMayCreateAsSr(actor, o.businessUnitId, "deliveries");
}

async function deliverInTx(
  tx: Tx,
  actor: Actor,
  units: string[],
  input: { orderId: string; deliveryDate: string; remarks?: string; lines: { lineId: string; qty: number }[] | "ALL_OPEN" },
) {
  {
    // One delivery of an order at a time, so two cannot both deliver the same open quantity.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`rtm-order:${input.orderId}`}))`;
    const order = await tx.rtmOrder.findFirst({ where: { id: input.orderId, businessUnitId: { in: units } }, include: { lines: { include: { item: { select: { name: true } } } } } });
    if (!order) throw notFound("Order");
    if (order.status === "CANCELLED" || order.status === "COMPLETED") throw badRequest(`${order.number} is ${order.status === "COMPLETED" ? "already delivered" : "cancelled"}.`);
    if (input.deliveryDate < fromDbDate(order.orderDate)) throw badRequest(`${order.number} was ordered on ${fromDbDate(order.orderDate)}; deliver on or after that day.`);
    const wanted = input.lines === "ALL_OPEN" ? null : new Map(input.lines.map((l) => [l.lineId, l.qty]));
    const lines = order.lines
      .map((l) => ({ l, qty: r3(Math.min(wanted ? (wanted.get(l.id) ?? 0) : Infinity, num(l.qty) - num(l.deliveredQty))) }))
      .filter((x) => x.qty > 0);
    if (!lines.length) throw badRequest("Enter a quantity to deliver.");
    const subtotal = r2(lines.reduce((t, x) => t + x.qty * num(x.l.rate), 0));
    // The order's discount is shared in proportion to what is delivered.
    const discount = num(order.subtotal) > 0 ? r2((num(order.discount) * subtotal) / num(order.subtotal)) : 0;
    const total = r2(subtotal - discount);
    await assertCredit(tx, order.outletId, order.businessUnitId, total);
    const number = await documentNumber(tx, order.businessUnitId, order.distributorId, "DELIVERY", input.deliveryDate);
    const delivery = await tx.rtmDelivery.create({
      data: {
        businessUnitId: order.businessUnitId,
        number,
        deliveryDate: toDbDate(input.deliveryDate),
        orderId: order.id,
        outletId: order.outletId,
        distributorId: order.distributorId,
        srId: order.srId,
        subtotal,
        discount,
        total,
        remarks: input.remarks ?? null,
        createdBy: actorName(actor),
        lines: { create: lines.map((x, i) => ({ lineNo: i + 1, itemId: x.l.itemId, qty: x.qty, rate: x.l.rate, amount: r2(x.qty * num(x.l.rate)) })) },
      },
    });
    await postDistributorStock(
      tx,
      { businessUnitId: order.businessUnitId, distributorId: order.distributorId, source: "DELIVERY", sourceId: delivery.id, date: toDbDate(input.deliveryDate), remarks: number, createdBy: actorName(actor) },
      lines.map((x) => ({ itemId: x.l.itemId, qty: -x.qty })),
      new Map(order.lines.map((l) => [l.itemId, l.item.name])),
    );
    for (const x of lines) await tx.rtmOrderLine.update({ where: { id: x.l.id }, data: { deliveredQty: { increment: x.qty } } });
    const left = await tx.rtmOrderLine.findMany({ where: { orderId: order.id }, select: { qty: true, deliveredQty: true } });
    const done = left.every((l) => num(l.deliveredQty) + 1e-9 >= num(l.qty));
    await tx.rtmOrder.update({ where: { id: order.id }, data: { status: done ? "COMPLETED" : "APPROVED" } });
    return number;
  }
}

const directSchema = z.object({
  deliveryDate: z.string().regex(DATE, "Pick the delivery date."),
  outletId: z.guid("Select the outlet."),
  srId: optUuid,
  /** A whole-order offer (Offer and Discount) picked as the special discount. */
  specialOfferId: optUuid,
  remarks: text(500),
  lines: z.array(z.object({ itemId: z.guid(), qty: z.coerce.number().finite().min(0) })).max(500),
});

/**
 * A delivery without an order (spot / van sale): priced like a retail order (TP
 * from Standard Price Setup, item offers, special discount), out of the
 * distributor's stock at once, and the outlet owes the total.
 */
export async function directDelivery(actor: Actor, raw: unknown) {
  const input = directSchema.parse(raw);
  const outlet = await requireOutlet(actor, input.outletId);
  if (!outlet.isActive) throw badRequest("The outlet is inactive.");
  if (outlet.approvalStatus !== "APPROVED") throw badRequest(`${outlet.name} is not approved yet (Outlet Setup).`);
  if ((await getSettings(outlet.businessUnitId)).allowDirectDelivery !== "true") throw badRequest("Direct deliveries are turned off in RTM Configuration.");
  await assertMayCreateAsSr(actor, outlet.businessUnitId, "deliveries");
  if (input.srId) await requireEmployee(actor, input.srId);
  return db().$transaction(async (tx) => {
    const priced = await priceLines(tx, { businessUnitId: outlet.businessUnitId, date: input.deliveryDate, outletId: outlet.id, channelId: outlet.channelId, lines: input.lines, specialOfferId: input.specialOfferId });
    const names = await requireItems(tx, outlet.businessUnitId, priced.lines.map((l) => l.itemId));
    const lines = priced.lines.map((l, i) => ({ lineNo: i + 1, itemId: l.itemId, qty: l.qty, rate: l.rate, amount: l.amount }));
    const { subtotal, total } = priced;
    await assertCredit(tx, outlet.id, outlet.businessUnitId, total);
    const number = await documentNumber(tx, outlet.businessUnitId, outlet.distributorId, "DIRECT_DELIVERY", input.deliveryDate);
    const delivery = await tx.rtmDelivery.create({
      data: {
        businessUnitId: outlet.businessUnitId,
        number,
        deliveryDate: toDbDate(input.deliveryDate),
        outletId: outlet.id,
        distributorId: outlet.distributorId,
        srId: input.srId ?? null,
        isDirect: true,
        subtotal,
        discount: priced.discount,
        total,
        remarks: input.remarks ?? null,
        createdBy: actorName(actor),
        lines: { create: lines },
      },
    });
    await postDistributorStock(
      tx,
      { businessUnitId: outlet.businessUnitId, distributorId: outlet.distributorId, source: "DELIVERY", sourceId: delivery.id, date: toDbDate(input.deliveryDate), remarks: number, createdBy: actorName(actor) },
      lines.map((l) => ({ itemId: l.itemId, qty: -l.qty })),
      names,
    );
    return { id: delivery.id, number, total };
  });
}

// ── Collections ──────────────────────────────────────────────────────────────

const collectionSchema = z
  .object({
    collectionDate: z.string().regex(DATE, "Pick the collection date."),
    outletId: z.guid("Select the outlet."),
    srId: optUuid,
    amount: z.coerce.number().finite().positive("Enter the amount collected."),
    method: z.enum(["CASH", "BANK", "MFS", "CHEQUE"]).default("CASH"),
    reference: text(100),
    remarks: text(500),
  })
  .refine((c) => c.method === "CASH" || c.reference, { message: "Bank, mobile money and cheque collections need a reference (transaction or cheque no.).", path: ["reference"] });

export async function listCollections(actor: Actor, f: ListFilters = {}) {
  const units = await unitIds(actor);
  const rows = await db().rtmCollection.findMany({
    where: {
      businessUnitId: { in: units }, ...distributorInOffice(), ...(await outletInScope(actor)),
      ...(f.from || f.to ? { collectionDate: dateRange(f.from, f.to) } : {}),
      ...(f.distributorId ? { distributorId: f.distributorId } : {}),
      ...(f.outletId ? { outletId: f.outletId } : {}),
      ...(f.outletIds ? { outletId: { in: f.outletIds } } : {}),
      ...(await srWhere(actor, f)),
    },
    include: { outlet: { select: { code: true, name: true } }, distributor: { select: { name: true } }, sr: { select: { name: true } } },
    orderBy: [{ collectionDate: "desc" }, { createdAt: "desc" }],
    take: 2000,
  });
  return rows.map((c) => ({
    id: c.id,
    number: c.number,
    collectionDate: fromDbDate(c.collectionDate),
    outletId: c.outletId,
    outlet: `${c.outlet.code} · ${c.outlet.name}`,
    distributor: c.distributor.name,
    sr: c.sr?.name ?? null,
    amount: num(c.amount),
    method: c.method,
    reference: c.reference,
    remarks: c.remarks,
    status: c.status,
    updatedAt: c.createdAt.toISOString(),
  }));
}

export async function createCollection(actor: Actor, raw: unknown) {
  const input = collectionSchema.parse(raw);
  const outlet = await requireOutlet(actor, input.outletId);
  if (input.srId) await requireEmployee(actor, input.srId);
  await assertMayCreateAsSr(actor, outlet.businessUnitId, "collections");
  const created = await db().$transaction(async (tx) => {
    // One collection of an outlet at a time, so two cannot both take the same due.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`rtm-collect:${outlet.id}`}))`;
    const due = (await outletBalances(tx, [outlet.id])).get(outlet.id) ?? 0;
    if (due <= 0.005) throw badRequest(`${outlet.name} owes nothing.`);
    if (input.amount > due + 0.005) throw badRequest(`${outlet.name} owes ${r2(Math.max(0, due))}; collect at most that.`);
    return tx.rtmCollection.create({
      select: { id: true, number: true },
      data: {
        businessUnitId: outlet.businessUnitId,
        number: await documentNumber(tx, outlet.businessUnitId, outlet.distributorId, "COLLECTION", input.collectionDate),
        collectionDate: toDbDate(input.collectionDate),
        outletId: outlet.id,
        distributorId: outlet.distributorId,
        srId: input.srId ?? null,
        amount: input.amount,
        method: input.method,
        reference: input.reference ?? null,
        remarks: input.remarks ?? null,
        createdBy: actorName(actor),
      },
    });
  });
  return created;
}

// ── Sales returns ────────────────────────────────────────────────────────────

/**
 * Returns (?from&to&distributorId&outletId&nodeId&srId&deliveryType). A return has
 * no sales force of its own: the sales force and delivery type are those of the
 * delivery it was made against (deliveryType NONE: returns without a delivery).
 */
export async function listReturns(actor: Actor, f: ListFilters & { deliveryType?: string; deliveryId?: string } = {}) {
  const units = await unitIds(actor);
  const sr = await srWhere(actor, f);
  const type = f.deliveryType === "ORDER" ? { isDirect: false } : f.deliveryType === "DIRECT" ? { isDirect: true } : {};
  const viaDelivery = { ...type, ...sr };
  const rows = await db().rtmReturn.findMany({
    where: {
      businessUnitId: { in: units }, ...distributorInOffice(), ...(await outletInScope(actor)),
      ...(f.from || f.to ? { returnDate: dateRange(f.from, f.to) } : {}),
      ...(f.distributorId ? { distributorId: f.distributorId } : {}),
      ...(f.outletId ? { outletId: f.outletId } : {}),
      ...(f.outletIds ? { outletId: { in: f.outletIds } } : {}),
      ...(f.deliveryType === "NONE" ? { deliveryId: null } : {}),
      ...(f.deliveryId ? { deliveryId: f.deliveryId } : {}),
      ...(Object.keys(viaDelivery).length ? { delivery: { is: viaDelivery } } : {}),
    },
    include: {
      outlet: { select: { code: true, name: true, phone: true } },
      distributor: { select: { name: true } },
      delivery: { select: { number: true, isDirect: true, srId: true, sr: { select: { name: true, employeeCode: true } } } },
      lines: { orderBy: { lineNo: "asc" }, include: itemSelect },
    },
    orderBy: [{ returnDate: "desc" }, { createdAt: "desc" }],
    take: 2000,
  });
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    returnDate: fromDbDate(r.returnDate),
    outletId: r.outletId,
    outlet: `${r.outlet.code} · ${r.outlet.name}`,
    outletCode: r.outlet.code,
    outletName: r.outlet.name,
    outletPhone: r.outlet.phone,
    distributor: r.distributor.name,
    delivery: r.delivery?.number ?? null,
    deliveryType: r.delivery ? (r.delivery.isDirect ? "DIRECT" : "ORDER") : null,
    srId: r.delivery?.srId ?? null,
    sr: r.delivery?.sr?.name ?? null,
    srCode: r.delivery?.sr?.employeeCode ?? null,
    reason: r.reason,
    total: num(r.total),
    status: r.status,
    decidedBy: r.decidedBy,
    decisionNote: r.decisionNote,
    lines: linesDto(r.lines),
    updatedAt: r.createdAt.toISOString(),
  }));
}

// ── Outlet ledger ────────────────────────────────────────────────────────────

/** Deliveries (debit), collections and returns (credit) of one outlet, with a running balance. */
export async function outletLedger(actor: Actor, outletId: string, from?: string, to?: string) {
  const outlet = await requireOutlet(actor, outletId);
  const range = dateRange(from, to);
  const [deliveries, collections, returns, before] = await Promise.all([
    db().rtmDelivery.findMany({ where: { outletId, status: { not: "CANCELLED" }, ...(range ? { deliveryDate: range } : {}) }, select: { number: true, deliveryDate: true, total: true, isDirect: true } }),
    db().rtmCollection.findMany({ where: { outletId, status: { not: "CANCELLED" }, ...(range ? { collectionDate: range } : {}) }, select: { number: true, collectionDate: true, amount: true, method: true } }),
    db().rtmReturn.findMany({ where: { outletId, status: "COMPLETED", ...(range ? { returnDate: range } : {}) }, select: { number: true, returnDate: true, total: true } }),
    from ? openingBalance(outletId, from) : Promise.resolve(0),
  ]);
  const rows = [
    ...deliveries.map((d) => ({ date: fromDbDate(d.deliveryDate), number: d.number, particulars: d.isDirect ? "Direct delivery" : "Delivery", debit: num(d.total), credit: 0 })),
    ...collections.map((c) => ({ date: fromDbDate(c.collectionDate), number: c.number, particulars: `Collection (${c.method})`, debit: 0, credit: num(c.amount) })),
    ...returns.map((r) => ({ date: fromDbDate(r.returnDate), number: r.number, particulars: "Sales return", debit: 0, credit: num(r.total) })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number));
  let balance = before;
  const ledger = rows.map((r) => {
    balance = r2(balance + r.debit - r.credit);
    return { ...r, balance };
  });
  return { outlet: { id: outlet.id, code: outlet.code, name: outlet.name }, opening: r2(before), closing: r2(balance), rows: ledger };
}

async function openingBalance(outletId: string, from: string) {
  const before = { lt: toDbDate(from) };
  const [d, c, r] = await Promise.all([
    db().rtmDelivery.aggregate({ where: { outletId, status: { not: "CANCELLED" }, deliveryDate: before }, _sum: { total: true } }),
    db().rtmCollection.aggregate({ where: { outletId, status: { not: "CANCELLED" }, collectionDate: before }, _sum: { amount: true } }),
    db().rtmReturn.aggregate({ where: { outletId, status: "COMPLETED", returnDate: before }, _sum: { total: true } }),
  ]);
  return num(d._sum.total) - num(c._sum.amount) - num(r._sum.total);
}
