import { z } from "zod";
import { badRequest, conflict, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { actorName, unitIds } from "./common";
import { outletInScope } from "./sr-scope";

/**
 * RTM Configuration › Return Reason Setup (Managerium): the reasons offered on Sales Return.
 * A return stores the reason's text, so an inactive or renamed reason leaves past returns as they were.
 */

export interface ReturnReasonRow {
  id: string;
  name: string;
  isActive: boolean;
  used: number;
  actionBy: string;
  updatedAt: string;
}

const reasonInput = z.object({
  businessUnitId: z.guid("Pick a business unit."),
  name: z.string().trim().min(1, "Return Reason is required.").max(150),
  isActive: z.boolean().default(true),
});

/** The unit asked for when the actor may use it, else their first (the top bar's unit when one is picked). */
async function unitOf(actor: Actor, businessUnitId?: string) {
  const units = await unitIds(actor);
  if (businessUnitId && !units.includes(businessUnitId)) throw notFound("Business unit");
  const id = businessUnitId ?? units[0];
  if (!id) throw badRequest("You do not have access to any business unit.");
  return { id, units };
}

export async function listReturnReasons(actor: Actor, businessUnitId?: string) {
  const { id, units } = await unitOf(actor, businessUnitId);
  const [businessUnits, rows, usage] = await Promise.all([
    db().businessUnit.findMany({ where: { id: { in: units } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db().rtmReturnReason.findMany({ where: { businessUnitId: id }, orderBy: { createdAt: "asc" } }),
    db().rtmReturn.groupBy({ by: ["reason"], where: { businessUnitId: id, reason: { not: null } }, _count: { _all: true } }),
  ]);
  const used = new Map(usage.map((u) => [u.reason!.toLowerCase(), u._count._all]));
  return {
    businessUnitId: id,
    businessUnits,
    reasons: rows.map<ReturnReasonRow>((r) => ({
      id: r.id,
      name: r.name,
      isActive: r.isActive,
      used: used.get(r.name.toLowerCase()) ?? 0,
      actionBy: r.updatedBy ?? r.createdBy,
      updatedAt: r.updatedAt.toISOString(),
    })),
  };
}

async function ownReason(actor: Actor, id: string) {
  const row = await db().rtmReturnReason.findFirst({ where: { id, businessUnitId: { in: await unitIds(actor) } } });
  if (!row) throw notFound("Return reason");
  return row;
}

async function assertNameFree(businessUnitId: string, name: string, exceptId?: string) {
  const same = await db().rtmReturnReason.findFirst({ where: { businessUnitId, name: { equals: name, mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
  if (same) throw conflict(`"${name}" is already a return reason.`);
}

export async function createReturnReason(actor: Actor, raw: unknown) {
  const input = reasonInput.parse(raw);
  const { id: businessUnitId } = await unitOf(actor, input.businessUnitId);
  await assertNameFree(businessUnitId, input.name);
  const row = await db().rtmReturnReason.create({ data: { businessUnitId, name: input.name, isActive: input.isActive, createdBy: actorName(actor) } });
  return { id: row.id };
}

/** Rename and/or switch on or off; `name` may be left out to only change the status (the list's switch). */
export async function updateReturnReason(actor: Actor, id: string, raw: unknown) {
  const row = await ownReason(actor, id);
  const input = reasonInput.omit({ businessUnitId: true }).partial({ name: true }).parse(raw);
  if (input.name !== undefined) await assertNameFree(row.businessUnitId, input.name, id);
  await db().rtmReturnReason.update({ where: { id }, data: { ...(input.name !== undefined ? { name: input.name } : {}), isActive: input.isActive, updatedBy: actorName(actor) } });
  return { id };
}

/** Active reasons of a unit, for the Sales Return dialog. */
export async function activeReturnReasons(businessUnitId: string) {
  const rows = await db().rtmReturnReason.findMany({ where: { businessUnitId, isActive: true }, orderBy: { createdAt: "asc" }, select: { name: true } });
  return rows.map((r) => r.name);
}

/** Sales Return › reasons for a delivery's business unit (an empty list means the user types the reason). */
export async function returnReasonsForDelivery(actor: Actor, deliveryId: string | undefined) {
  if (!deliveryId) throw badRequest("Pick the delivery.");
  const delivery = await db().rtmDelivery.findFirst({ where: { id: deliveryId, businessUnitId: { in: await unitIds(actor) }, ...(await outletInScope(actor)) }, select: { businessUnitId: true } });
  if (!delivery) throw notFound("Delivery");
  return { reasons: await activeReturnReasons(delivery.businessUnitId) };
}
