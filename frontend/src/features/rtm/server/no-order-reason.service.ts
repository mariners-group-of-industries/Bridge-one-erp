import { z } from "zod";
import { badRequest, conflict, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { actorName, unitIds } from "./common";

/**
 * RTM Configuration › Order Configuration ("No Order Sales"): the reasons an SR picks
 * when an outlet orders nothing. Each says whether the SR must also write a reason
 * (Is Reason Required) and take a photo (Is Image Required).
 */

export interface NoOrderReasonRow {
  id: string;
  label: string;
  remarks: string;
  isImageRequired: boolean;
  isReasonRequired: boolean;
  isActive: boolean;
  used: number;
  actionBy: string;
  updatedAt: string;
}

const reasonInput = z.object({
  businessUnitId: z.guid("Pick a business unit."),
  label: z.string().trim().min(1, "Label is required.").max(150),
  remarks: z.string().trim().min(1, "Remarks is required.").max(300),
  isImageRequired: z.boolean().default(false),
  isReasonRequired: z.boolean().default(false),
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

export async function listNoOrderReasons(actor: Actor, businessUnitId?: string) {
  const { id, units } = await unitOf(actor, businessUnitId);
  const [businessUnits, rows] = await Promise.all([
    db().businessUnit.findMany({ where: { id: { in: units } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db().rtmNoOrderReason.findMany({ where: { businessUnitId: id }, orderBy: { createdAt: "asc" }, include: { _count: { select: { noOrders: true } } } }),
  ]);
  return {
    businessUnitId: id,
    businessUnits,
    reasons: rows.map<NoOrderReasonRow>((r) => ({
      id: r.id,
      label: r.label,
      remarks: r.remarks,
      isImageRequired: r.isImageRequired,
      isReasonRequired: r.isReasonRequired,
      isActive: r.isActive,
      used: r._count.noOrders,
      actionBy: r.updatedBy ?? r.createdBy,
      updatedAt: r.updatedAt.toISOString(),
    })),
  };
}

async function ownReason(actor: Actor, id: string) {
  const row = await db().rtmNoOrderReason.findFirst({ where: { id, businessUnitId: { in: await unitIds(actor) } } });
  if (!row) throw notFound("No Order reason");
  return row;
}

async function assertLabelFree(businessUnitId: string, label: string, exceptId?: string) {
  const same = await db().rtmNoOrderReason.findFirst({ where: { businessUnitId, label: { equals: label, mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
  if (same) throw conflict(`"${label}" is already a No Order reason.`);
}

export async function createNoOrderReason(actor: Actor, raw: unknown) {
  const input = reasonInput.parse(raw);
  const { id: businessUnitId } = await unitOf(actor, input.businessUnitId);
  await assertLabelFree(businessUnitId, input.label);
  const row = await db().rtmNoOrderReason.create({
    data: { businessUnitId, label: input.label, remarks: input.remarks, isImageRequired: input.isImageRequired, isReasonRequired: input.isReasonRequired, isActive: input.isActive, createdBy: actorName(actor) },
  });
  return { id: row.id };
}

export async function updateNoOrderReason(actor: Actor, id: string, raw: unknown) {
  const row = await ownReason(actor, id);
  const input = reasonInput.omit({ businessUnitId: true }).parse(raw);
  await assertLabelFree(row.businessUnitId, input.label, id);
  await db().rtmNoOrderReason.update({
    where: { id },
    data: { label: input.label, remarks: input.remarks, isImageRequired: input.isImageRequired, isReasonRequired: input.isReasonRequired, isActive: input.isActive, updatedBy: actorName(actor) },
  });
  return { id };
}

/** Only a reason no No Order uses yet; a used one can be made inactive instead. */
export async function deleteNoOrderReason(actor: Actor, id: string) {
  await ownReason(actor, id);
  const used = await db().rtmNoOrder.count({ where: { reasonId: id } });
  if (used) throw conflict(`${used} No Order${used === 1 ? " uses" : "s use"} this reason. Make it inactive instead.`);
  await db().rtmNoOrderReason.delete({ where: { id } });
  return null;
}

/** Active reasons of a unit, for the No Order dialog. */
export async function activeNoOrderReasons(businessUnitId: string) {
  return db().rtmNoOrderReason.findMany({
    where: { businessUnitId, isActive: true },
    orderBy: { createdAt: "asc" },
    select: { id: true, label: true, remarks: true, isImageRequired: true, isReasonRequired: true },
  });
}
