import { z } from "zod";
import { badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { actorName, unitIds } from "./common";
import { ITEM_SELECT, categoryPaths, itemRow } from "./masters.service";
import { inSerialOrder } from "./item-serial-order";

/**
 * RTM Configuration › Stock Check Configuration (Managerium "Stock Check Setup"): the
 * items of a business unit the SR counts on the shelf when visiting an outlet.
 */

/** The unit asked for when the actor may use it, else their first (the top bar's unit when one is picked). */
async function unitOf(actor: Actor, businessUnitId?: string) {
  const units = await unitIds(actor);
  if (businessUnitId && !units.includes(businessUnitId)) throw notFound("Business unit");
  const id = businessUnitId ?? units[0];
  if (!id) throw badRequest("You do not have access to any business unit.");
  return { id, units };
}

export async function listStockCheckItems(actor: Actor, businessUnitId?: string) {
  const { id, units } = await unitOf(actor, businessUnitId);
  const [businessUnits, rows, { paths }] = await Promise.all([
    db().businessUnit.findMany({ where: { id: { in: units } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db().rtmStockCheckItem.findMany({ where: { businessUnitId: id }, include: { item: { select: ITEM_SELECT } }, orderBy: { item: { name: "asc" } } }),
    categoryPaths([id]),
  ]);
  return {
    businessUnitId: id,
    businessUnits,
    items: rows.map((r) => ({ ...itemRow(r.item, paths), rowId: r.id, addedBy: r.createdBy, addedAt: r.createdAt.toISOString() })),
  };
}

/** Category tree and active items of the unit, for the Stock Check picker. */
export async function stockCheckOptions(actor: Actor, businessUnitId?: string) {
  const { id } = await unitOf(actor, businessUnitId);
  const [{ all, paths }, items] = await Promise.all([
    categoryPaths([id]),
    db().item.findMany({ where: { businessUnitId: id, isActive: true }, select: ITEM_SELECT, orderBy: { name: "asc" } }),
  ]);
  return {
    categories: all.map((c) => ({ id: c.id, parentId: c.parentId, level: c.level, name: c.name })).sort((a, b) => a.name.localeCompare(b.name)),
    items: (await inSerialOrder(items, [id])).map((i) => itemRow(i, paths)),
  };
}

const addInput = z.object({
  businessUnitId: z.guid("Pick a business unit."),
  itemIds: z.array(z.guid()).min(1, "Add at least one item.").max(5000),
});

/** Adds items to the unit's stock check list; items already on it are left as they are. */
export async function addStockCheckItems(actor: Actor, raw: unknown) {
  const input = addInput.parse(raw);
  const { id } = await unitOf(actor, input.businessUnitId);
  const itemIds = [...new Set(input.itemIds)];
  if ((await db().item.count({ where: { id: { in: itemIds }, businessUnitId: id } })) !== itemIds.length) throw badRequest("Some items are not in this business unit.");
  const by = actorName(actor);
  const { count } = await db().rtmStockCheckItem.createMany({ data: itemIds.map((itemId) => ({ businessUnitId: id, itemId, createdBy: by })), skipDuplicates: true });
  return { added: count };
}

export async function removeStockCheckItem(actor: Actor, rowId: string) {
  const row = await db().rtmStockCheckItem.findFirst({ where: { id: rowId, businessUnitId: { in: await unitIds(actor) } }, select: { id: true } });
  if (!row) throw notFound("Stock check item");
  await db().rtmStockCheckItem.delete({ where: { id: row.id } });
  return null;
}
