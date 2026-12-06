import { z } from "zod";
import { badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { actorName, unitIds } from "./common";
import { ITEM_SELECT, categoryPaths, itemRow } from "./masters.service";

/**
 * RTM Configuration › Damage Rate (Managerium "Damage Rate"): for each item of a business
 * unit, what a damaged unit returned by an outlet is worth — a percentage of the price or
 * a fixed amount — and whether that rate is in use.
 */

export const DAMAGE_RATE_TYPES = ["PERCENTAGE", "FIXED"] as const;

/** The unit asked for when the actor may use it, else their first (the top bar's unit when one is picked). */
async function unitOf(actor: Actor, businessUnitId?: string) {
  const units = await unitIds(actor);
  if (businessUnitId && !units.includes(businessUnitId)) throw notFound("Business unit");
  const id = businessUnitId ?? units[0];
  if (!id) throw badRequest("You do not have access to any business unit.");
  return { id, units };
}

/**
 * Every active Finished Goods item of the unit (what outlets buy and return), plus any
 * item that already carries a rate, each with its saved rate if any.
 */
export async function listDamageRates(actor: Actor, businessUnitId?: string) {
  const { id, units } = await unitOf(actor, businessUnitId);
  const [businessUnits, { all, paths }, rates] = await Promise.all([
    db().businessUnit.findMany({ where: { id: { in: units } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    categoryPaths([id]),
    db().rtmDamageRate.findMany({ where: { businessUnitId: id } }),
  ]);
  const byItem = new Map(rates.map((r) => [r.itemId, r]));
  const items = await db().item.findMany({
    where: { businessUnitId: id, OR: [{ isActive: true, itemType: "Finished Goods" }, { id: { in: [...byItem.keys()] } }] },
    select: ITEM_SELECT,
    orderBy: { name: "asc" },
  });
  return {
    businessUnitId: id,
    businessUnits,
    categories: all.map((c) => ({ id: c.id, parentId: c.parentId, level: c.level, name: c.name })).sort((a, b) => a.name.localeCompare(b.name)),
    items: items.map((i) => {
      const r = byItem.get(i.id);
      return {
        ...itemRow(i, paths),
        rateType: r?.rateType ?? null,
        rate: r ? r.rate.toString() : null,
        isActive: r?.isActive ?? true,
        actionBy: r ? (r.updatedBy ?? r.createdBy) : null,
        updatedAt: r?.updatedAt.toISOString() ?? null,
      };
    }),
  };
}

const rowInput = z
  .object({
    itemId: z.guid(),
    rateType: z.enum(DAMAGE_RATE_TYPES).nullable(),
    rate: z.union([z.number(), z.string()]).nullable(),
    isActive: z.boolean(),
  })
  .transform((r, ctx) => {
    const text = r.rate === null ? "" : String(r.rate).trim();
    /** No type and no amount clears the item's rate. */
    if (!r.rateType && !text) return { itemId: r.itemId, clear: true as const };
    if (!r.rateType) {
      ctx.addIssue({ code: "custom", message: "Pick a rate type for every row that has a damage rate." });
      return z.NEVER;
    }
    const rate = Number(text);
    if (!text || !Number.isFinite(rate) || rate < 0) {
      ctx.addIssue({ code: "custom", message: "Damage rate must be a number of 0 or more." });
      return z.NEVER;
    }
    if (r.rateType === "PERCENTAGE" && rate > 100) {
      ctx.addIssue({ code: "custom", message: "A percentage damage rate cannot be above 100." });
      return z.NEVER;
    }
    return { itemId: r.itemId, clear: false as const, rateType: r.rateType, rate, isActive: r.isActive };
  });

const saveInput = z.object({
  businessUnitId: z.guid("Pick a business unit."),
  rows: z.array(rowInput).min(1, "Select at least one item to save.").max(5000),
});

/** Saves the selected rows: sets (or updates) each item's rate; a row with no type and no amount removes it. */
export async function saveDamageRates(actor: Actor, raw: unknown) {
  const input = saveInput.parse(raw);
  const { id } = await unitOf(actor, input.businessUnitId);
  const rows = [...new Map(input.rows.map((r) => [r.itemId, r])).values()];
  const itemIds = rows.map((r) => r.itemId);
  if ((await db().item.count({ where: { id: { in: itemIds }, businessUnitId: id } })) !== itemIds.length) throw badRequest("Some items are not in this business unit.");
  const by = actorName(actor);
  const cleared = rows.filter((r) => r.clear).map((r) => r.itemId);
  const set = rows.filter((r) => !r.clear);
  await db().$transaction([
    ...(cleared.length ? [db().rtmDamageRate.deleteMany({ where: { businessUnitId: id, itemId: { in: cleared } } })] : []),
    ...set.map((r) =>
      db().rtmDamageRate.upsert({
        where: { businessUnitId_itemId: { businessUnitId: id, itemId: r.itemId } },
        create: { businessUnitId: id, itemId: r.itemId, rateType: r.rateType, rate: r.rate, isActive: r.isActive, createdBy: by },
        update: { rateType: r.rateType, rate: r.rate, isActive: r.isActive, updatedBy: by },
      }),
    ),
  ]);
  return { saved: set.length, cleared: cleared.length };
}
