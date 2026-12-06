import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { num, today, toDbDate, unitIds } from "./common";

/**
 * Items that can be opening stock: every active Finished Goods item, plus any other active item in
 * Standard Price Setup, with its categories and dealer price (latest Standard Price, else the item's own).
 */
export async function openingStockItems(actor: Actor) {
  const units = await unitIds(actor);
  const [categories, priced] = await Promise.all([
    db().itemCategory.findMany({
      where: { businessUnitId: { in: units } },
      select: { id: true, name: true, level: true, parentId: true },
      orderBy: { name: "asc" },
    }),
    db().standardPrice.findMany({
      where: {
        businessUnitId: { in: units },
        effectiveFrom: { lte: toDbDate(today()) },
      },
      select: { itemId: true, dealerPrice: true },
      orderBy: { effectiveFrom: "desc" },
    }),
  ]);
  const items = await db().item.findMany({
    where: {
      businessUnitId: { in: units },
      isActive: true,
      OR: [
        { itemType: "Finished Goods" },
        { id: { in: [...new Set(priced.map((p) => p.itemId))] } },
      ],
    },
    select: {
      id: true,
      code: true,
      name: true,
      uom: true,
      categoryId: true,
      dealerPrice: true,
    },
    orderBy: { name: "asc" },
  });
  const dealer = new Map<string, number>();
  for (const p of priced)
    if (p.dealerPrice !== null && !dealer.has(p.itemId))
      dealer.set(p.itemId, num(p.dealerPrice));
  const parent = new Map(categories.map((c) => [c.id, c.parentId]));
  const path = (id: string | null) => {
    const out: string[] = [];
    for (let c = id; c && !out.includes(c); c = parent.get(c) ?? null)
      out.unshift(c);
    return out;
  };
  return {
    categories,
    items: items.map((i) => ({
      id: i.id,
      code: i.code,
      name: i.name,
      uom: i.uom,
      categoryPath: path(i.categoryId), // A dealer price of 0 means none was set.
      dealerPrice:
        dealer.get(i.id) ??
        (num(i.dealerPrice) > 0 ? num(i.dealerPrice) : null),
    })),
  };
}
