import { z } from "zod";
import { badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { DATE, actorName, documentNumber, fromDbDate, num, postDistributorStock, r2, r3, requireOutlet, toDbDate, unitIds, type Tx } from "./common";
import { outletInScope } from "./sr-scope";
import { outletsInArea } from "./retail-order.service";
import { activeReturnReasons } from "./return-reason.service";
import { branchFeature } from "./branch-config.service";
import { listDeliveries, listReturns } from "./sales.service";

/**
 * Sales Return as on Managerium: Delivery Type, Base Point › Route › Market,
 * Sales Force, Delivered By (distributor) and a delivery date list that day's
 * deliveries; Return takes goods back against one of them.
 *
 * - Only what was delivered and not returned yet can come back.
 * - Each item is credited at the price the outlet paid on that delivery: the
 *   delivered rate less the delivery's share of offer discount.
 * - Stock comes back to the distributor; the outlet owes the value less.
 * - A return made by mistake can be cancelled: the stock leaves the distributor
 *   again and the outlet owes the value again.
 * - Branch Config › Damage Approval Required: a return is saved PENDING and moves
 *   nothing until approved (rejected: nothing moves). A pending return still holds
 *   its quantity, so the same goods cannot be returned twice meanwhile.
 */

const optUuid = z.preprocess((v) => (v === "" || v === null ? undefined : v), z.guid().optional());

const sheetSchema = z.object({
  deliveryType: z.enum(["ORDER", "DIRECT"]).default("ORDER"),
  basePointId: optUuid,
  aboveId: optUuid,
  routeId: optUuid,
  marketId: optUuid,
  srId: optUuid,
  distributorId: optUuid,
  date: z.string().regex(DATE, "Pick the delivery date."),
});

/** Per delivery line: delivered, returned so far and the net rate it is credited at. */
async function returnable(client: Tx | ReturnType<typeof db>, deliveryIds: string[]) {
  const [deliveries, returned] = await Promise.all([
    client.rtmDelivery.findMany({ where: { id: { in: deliveryIds } }, select: { id: true, subtotal: true, total: true, lines: { orderBy: { lineNo: "asc" }, select: { itemId: true, qty: true, rate: true, item: { select: { code: true, name: true, uom: true } } } } } }),
    client.rtmReturnLine.findMany({ where: { return: { deliveryId: { in: deliveryIds }, status: { in: ["COMPLETED", "PENDING"] } } }, select: { itemId: true, qty: true, amount: true, return: { select: { deliveryId: true } } } }),
  ]);
  const back = new Map<string, number>();
  const backValue = new Map<string, number>();
  for (const l of returned) {
    const key = `${l.return.deliveryId}:${l.itemId}`;
    back.set(key, (back.get(key) ?? 0) + num(l.qty));
    backValue.set(l.return.deliveryId!, (backValue.get(l.return.deliveryId!) ?? 0) + num(l.amount));
  }
  return new Map(
    deliveries.map((d) => {
      // What the outlet paid per unit: the rate less the delivery's share of discount.
      const factor = num(d.subtotal) > 0 ? num(d.total) / num(d.subtotal) : 1;
      const byItem = new Map<string, { itemId: string; itemCode: string; itemName: string; uom: string; delivered: number; returned: number; open: number; rate: number }>();
      for (const l of d.lines) {
        const row = byItem.get(l.itemId) ?? { itemId: l.itemId, itemCode: l.item.code, itemName: l.item.name, uom: l.item.uom, delivered: 0, returned: 0, open: 0, rate: r2(num(l.rate) * factor) };
        row.delivered = r3(row.delivered + num(l.qty));
        byItem.set(l.itemId, row);
      }
      for (const row of byItem.values()) {
        row.returned = r3(back.get(`${d.id}:${row.itemId}`) ?? 0);
        row.open = r3(Math.max(0, row.delivered - row.returned));
      }
      return [d.id, { lines: [...byItem.values()], returnedValue: r2(backValue.get(d.id) ?? 0) }];
    }),
  );
}

export async function returnSheet(actor: Actor, raw: unknown) {
  const f = sheetSchema.parse(raw);
  const outlets = await outletsInArea(actor, f);
  const deliveries = await listDeliveries(actor, { outletIds: outlets.map((o) => o.id), from: f.date, to: f.date, distributorId: f.distributorId, srId: f.srId, direct: f.deliveryType === "DIRECT" });
  const live = deliveries.filter((d) => d.status !== "CANCELLED");
  const info = await returnable(db(), live.map((d) => d.id));
  return live.map((d) => {
    const r = info.get(d.id)!;
    const open = r.lines.reduce((t, l) => t + l.open, 0);
    const returned = r.lines.reduce((t, l) => t + l.returned, 0);
    return {
      ...d,
      returnLines: r.lines,
      returnedValue: r.returnedValue,
      returnStatus: returned <= 0 ? ("NONE" as const) : open <= 0 ? ("FULL" as const) : ("PARTLY" as const),
    };
  });
}

const returnSchema = z.object({
  deliveryId: z.guid("Pick the delivery the goods came with."),
  returnDate: z.string().regex(DATE, "Pick the return date."),
  reason: z.string().trim().max(300).optional().transform((v) => v || undefined),
  lines: z.array(z.object({ itemId: z.guid(), qty: z.coerce.number().finite().min(0) })).max(200),
});

/** Goods back from an outlet against one delivery. */
export async function createReturn(actor: Actor, raw: unknown) {
  const input = returnSchema.parse(raw);
  const units = await unitIds(actor);
  const delivery = await db().rtmDelivery.findFirst({ where: { id: input.deliveryId, businessUnitId: { in: units } }, select: { id: true, number: true, outletId: true, deliveryDate: true, status: true } });
  if (!delivery) throw notFound("Delivery");
  if (delivery.status === "CANCELLED") throw badRequest(`${delivery.number} is cancelled.`);
  if (input.returnDate < fromDbDate(delivery.deliveryDate)) throw badRequest(`${delivery.number} was delivered on ${fromDbDate(delivery.deliveryDate)}; return on or after that day.`);
  const outlet = await requireOutlet(actor, delivery.outletId);
  const wanted = input.lines.filter((l) => l.qty > 0);
  if (!wanted.length) throw badRequest("Enter a quantity to return.");
  // Once the unit has Return Reasons (Configuration › Return Reason Setup), the reason is one of them.
  const reasons = await activeReturnReasons(outlet.businessUnitId);
  if (reasons.length) {
    const match = reasons.find((r) => r.toLowerCase() === input.reason?.toLowerCase());
    if (!match) throw badRequest("Pick a return reason from the list.");
    input.reason = match;
  }
  const needsApproval = await branchFeature(outlet.businessUnitId, "damageApprovalRequired");
  return db().$transaction(async (tx) => {
    // One return of a delivery at a time, so two cannot both take back the same goods.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`rtm-return:${delivery.id}`}))`;
    const open = new Map((await returnable(tx, [delivery.id])).get(delivery.id)!.lines.map((l) => [l.itemId, l]));
    const lines = wanted.map((l, i) => {
      const o = open.get(l.itemId);
      if (!o) throw badRequest(`That item was not delivered on ${delivery.number}.`);
      if (l.qty > o.open + 1e-9) throw badRequest(`${o.itemName}: only ${o.open} ${o.uom} of ${delivery.number} can come back (${o.returned} returned already).`);
      return { lineNo: i + 1, itemId: l.itemId, qty: r3(l.qty), rate: o.rate, amount: r2(l.qty * o.rate) };
    });
    const number = await documentNumber(tx, outlet.businessUnitId, outlet.distributorId, "RETURN", input.returnDate);
    const ret = await tx.rtmReturn.create({
      data: {
        businessUnitId: outlet.businessUnitId,
        number,
        returnDate: toDbDate(input.returnDate),
        outletId: outlet.id,
        distributorId: outlet.distributorId,
        deliveryId: delivery.id,
        reason: input.reason ?? null,
        total: r2(lines.reduce((t, l) => t + l.amount, 0)),
        status: needsApproval ? "PENDING" : "COMPLETED",
        createdBy: actorName(actor),
        lines: { create: lines },
      },
      select: { id: true, number: true, total: true },
    });
    if (needsApproval) return { id: ret.id, number: ret.number, total: num(ret.total), pending: true };
    await postDistributorStock(
      tx,
      { businessUnitId: outlet.businessUnitId, distributorId: outlet.distributorId, source: "RETURN", sourceId: ret.id, date: toDbDate(input.returnDate), remarks: number, createdBy: actorName(actor) },
      lines.map((l) => ({ itemId: l.itemId, qty: l.qty })),
      new Map([...open.values()].map((o) => [o.itemId, o.itemName])),
    );
    return { id: ret.id, number: ret.number, total: num(ret.total), pending: false };
  });
}

const decisionSchema = z.object({ note: z.string().trim().max(300).optional() });

/**
 * Approves or rejects a pending return (Branch Config › Damage Approval Required).
 * Approved: the goods go back to the distributor and the outlet is credited.
 */
export async function decideReturn(actor: Actor, id: string, decision: "approve" | "reject", raw: unknown) {
  const note = decisionSchema.parse(raw ?? {}).note || null;
  if (decision === "reject" && !note) throw badRequest("Give the reason for rejecting.");
  const units = await unitIds(actor);
  const scope = await outletInScope(actor);
  return db().$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`rtm-return-decide:${id}`}))`;
    const ret = await tx.rtmReturn.findFirst({ where: { id, businessUnitId: { in: units }, ...scope }, include: { lines: { include: { item: { select: { name: true } } } } } });
    if (!ret) throw notFound("Return");
    if (ret.status !== "PENDING") throw badRequest(`${ret.number} is not waiting for approval.`);
    await tx.rtmReturn.update({ where: { id }, data: { status: decision === "approve" ? "COMPLETED" : "REJECTED", decidedBy: actorName(actor), decidedAt: new Date(), decisionNote: note } });
    if (decision === "approve")
      await postDistributorStock(
        tx,
        { businessUnitId: ret.businessUnitId, distributorId: ret.distributorId, source: "RETURN", sourceId: ret.id, date: ret.returnDate, remarks: ret.number, createdBy: actorName(actor) },
        ret.lines.map((l) => ({ itemId: l.itemId, qty: num(l.qty) })),
        new Map(ret.lines.map((l) => [l.itemId, l.item.name])),
      );
    return { number: ret.number };
  });
}

/** Cancels a return made by mistake: the goods leave the distributor again and the outlet owes their value again. */
export async function cancelReturn(actor: Actor, id: string) {
  const units = await unitIds(actor);
  const scope = await outletInScope(actor);
  return db().$transaction(async (tx) => {
    const ret = await tx.rtmReturn.findFirst({ where: { id, businessUnitId: { in: units }, ...scope }, include: { lines: { include: { item: { select: { name: true } } } } } });
    if (!ret) throw notFound("Return");
    if (ret.status === "CANCELLED") throw badRequest(`${ret.number} is already cancelled.`);
    if (ret.status === "PENDING") throw badRequest(`${ret.number} is waiting for approval; reject it instead.`);
    if (ret.status === "REJECTED") throw badRequest(`${ret.number} was rejected; nothing to cancel.`);
    await tx.rtmReturn.update({ where: { id }, data: { status: "CANCELLED" } });
    await postDistributorStock(
      tx,
      { businessUnitId: ret.businessUnitId, distributorId: ret.distributorId, source: "RETURN", sourceId: ret.id, date: ret.returnDate, remarks: `${ret.number} cancelled`, createdBy: actorName(actor) },
      ret.lines.map((l) => ({ itemId: l.itemId, qty: -num(l.qty) })),
      new Map(ret.lines.map((l) => [l.itemId, l.item.name])),
    );
    return { number: ret.number };
  });
}

/** The returns made against one delivery (cancelled ones too). */
export async function deliveryReturns(actor: Actor, deliveryId: string | undefined) {
  if (!deliveryId) throw badRequest("Pick a delivery.");
  return listReturns(actor, { deliveryId });
}
