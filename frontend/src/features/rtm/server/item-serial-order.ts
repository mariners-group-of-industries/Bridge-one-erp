import { db } from "@/lib/prisma/client";

/** Item Serial Maintain: item id → serial, for the given units. */
export async function itemSerials(businessUnitIds: string[]) {
  const rows = await db().rtmItemSerial.findMany({ where: { businessUnitId: { in: businessUnitIds } }, select: { itemId: true, position: true } });
  return new Map(rows.map((r) => [r.itemId, r.position]));
}

/** Items in serial order: those with a serial first, then the rest by name. */
export function bySerial<T extends { id: string; name: string }>(items: readonly T[], serials: Map<string, number>): T[] {
  const last = Number.MAX_SAFE_INTEGER;
  return [...items].sort((a, b) => (serials.get(a.id) ?? last) - (serials.get(b.id) ?? last) || a.name.localeCompare(b.name));
}

/** Loads the serials of the units and sorts the items by them. */
export async function inSerialOrder<T extends { id: string; name: string }>(items: readonly T[], businessUnitIds: string[]) {
  return bySerial(items, await itemSerials(businessUnitIds));
}
