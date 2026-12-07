import { z } from "zod";
import { badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { actorName, unitIds } from "./common";
import { bySerial, itemSerials } from "./item-serial-order";
import { ITEM_SELECT, categoryPaths, itemRow } from "./masters.service";

/**
 * RTM › Configuration › Item Serial Maintain (Managerium): the order the items of a
 * business unit are listed in across RTM — order taking, delivery, stock and the
 * item pickers. Items without a serial come after, by name.
 */

async function unitOf(actor: Actor, businessUnitId?: string) {
  const units = await unitIds(actor);
  if (businessUnitId && !units.includes(businessUnitId)) throw notFound("Business unit");
  const id = businessUnitId ?? units[0];
  if (!id) throw badRequest("You do not have access to any business unit.");
  return { id, units };
}

/** The unit's active items in their current serial order, with the filters' options. */
export async function listItemSerials(actor: Actor, businessUnitId?: string) {
  const { id, units } = await unitOf(actor, businessUnitId);
  const [businessUnits, items, serials, { all, paths }] = await Promise.all([
    db().businessUnit.findMany({ where: { id: { in: units } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db().item.findMany({ where: { businessUnitId: id, isActive: true }, select: ITEM_SELECT }),
    itemSerials([id]),
    categoryPaths([id]),
  ]);
  return {
    businessUnitId: id,
    businessUnits,
    categories: all.map((c) => ({ id: c.id, parentId: c.parentId, level: c.level, name: c.name })).sort((a, b) => a.level - b.level || a.name.localeCompare(b.name)),
    items: bySerial(items, serials).map((i) => ({ ...itemRow(i, paths), serial: serials.get(i.id) ?? null })),
  };
}

const saveInput = z.object({
  businessUnitId: z.guid("Pick a business unit."),
  /** Every item of the list, in the new order. */
  itemIds: z.array(z.guid()).min(1, "There is no item to save.").max(20_000),
});

/** Saves the whole order: the n-th item gets serial n. */
export async function saveItemSerials(actor: Actor, raw: unknown) {
  const input = saveInput.parse(raw);
  const { id } = await unitOf(actor, input.businessUnitId);
  const itemIds = input.itemIds;
  if (new Set(itemIds).size !== itemIds.length) throw badRequest("An item is listed twice. Reload the page and try again.");
  if ((await db().item.count({ where: { id: { in: itemIds }, businessUnitId: id } })) !== itemIds.length) throw badRequest("Some items are not in this business unit. Reload the page and try again.");
  const by = actorName(actor);
  await db().$transaction([
    db().rtmItemSerial.deleteMany({ where: { businessUnitId: id } }),
    db().rtmItemSerial.createMany({ data: itemIds.map((itemId, i) => ({ businessUnitId: id, itemId, position: i + 1, updatedBy: by })) }),
  ]);
  return { saved: itemIds.length };
}
