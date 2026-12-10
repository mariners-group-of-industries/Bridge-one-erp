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
 * Item Category Wise Sales (as on Managerium's RTM Sales Reports): per item, grouped by its
 * Item Category, From – To, what distributors sold to outlets (secondary sales). Customer
 * Group, Item Category (with its sub-categories) and National › … › Market narrow it.
 *
 *  - Qty / Sales Amount: paid lines of the period's deliveries (free goods left out), value
 *    after the delivery's discounts spread over its lines; Alt. Qty: Qty in the item's larger
 *    packing unit (Item Profile's Alt UoM and factor).
 *  - Return Qty / Amount: posted returns of the period. Net Sale = Sales − Return.
 *
 * A signed-in SR sees only their own Base Points.
 */

const opt = (v: unknown) => (v === "" || v === null ? undefined : v);
const optUuid = z.preprocess(opt, z.guid().optional());

const reportSchema = z
  .object({
    from: z.string().regex(DATE, "Pick the From Date."),
    to: z.string().regex(DATE, "Pick the To Date."),
    customerGroupId: optUuid,
    categoryId: optUuid,
    aboveId: optUuid,
    basePointId: optUuid,
    routeId: optUuid,
    marketId: optUuid,
  })
  .refine((f) => f.from <= f.to, { message: "To Date must be on or after From Date.", path: ["to"] });

export interface ItemCategorySalesRow {
  itemId: string;
  category: string;
  itemCode: string;
  itemName: string;
  uom: string;
  altUom: string | null;
  qty: number;
  /** Qty ÷ the Alt UoM factor; null when the item has no Alt UoM. */
  altQty: number | null;
  sales: number;
  returnQty: number;
  returns: number;
  net: number;
}

const NO_CATEGORY = "Uncategorised";

export async function itemCategorySalesReport(actor: Actor, raw: unknown): Promise<ItemCategorySalesRow[]> {
  const f = reportSchema.parse(raw);
  if (!selectedOffice()) throw badRequest("Select the office.");
  if (daysOf(f.from, f.to).length > 366) throw badRequest("Pick at most one year.");
  const units = await unitIds(actor);
  const picked = f.marketId || f.routeId || f.basePointId || f.aboveId;
  const under = picked ? (await areaUnder(actor, f)).under : undefined;

  // The picked category and every category below it.
  const categories = await db().itemCategory.findMany({ where: { businessUnitId: { in: units } }, select: { id: true, name: true, parentId: true } });
  let inCategory: Set<string> | undefined;
  if (f.categoryId) {
    inCategory = new Set([f.categoryId]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const c of categories)
        if (c.parentId && inCategory.has(c.parentId) && !inCategory.has(c.id)) {
          inCategory.add(c.id);
          grew = true;
        }
    }
  }
  const itemWhere = inCategory ? { item: { categoryId: { in: [...inCategory] } } } : {};
  const where = {
    businessUnitId: { in: units },
    ...distributorInOffice(),
    ...(f.customerGroupId ? { distributor: { customerGroupId: f.customerGroupId } } : {}),
    AND: [under ? { outlet: { areas: { some: { nodeId: { in: under } } } } } : {}, await outletInScope(actor)],
  };
  const period = dateRange(f.from, f.to);

  const [deliveries, returns] = await Promise.all([
    db().rtmDelivery.findMany({
      where: { ...where, status: { not: "CANCELLED" }, deliveryDate: period } as Prisma.RtmDeliveryWhereInput,
      select: { subtotal: true, total: true, lines: { where: itemWhere, select: { itemId: true, qty: true, rate: true, amount: true } } },
    }),
    db().rtmReturn.findMany({
      where: { ...where, status: "COMPLETED", returnDate: period } as Prisma.RtmReturnWhereInput,
      select: { lines: { where: itemWhere, select: { itemId: true, qty: true, amount: true } } },
    }),
  ]);

  const acc = new Map<string, { qty: number; sales: number; returnQty: number; returns: number }>();
  const at = (id: string) => acc.get(id) ?? acc.set(id, { qty: 0, sales: 0, returnQty: 0, returns: 0 }).get(id)!;
  for (const d of deliveries)
    for (const l of d.lines) {
      if (num(l.rate) <= 0) continue; // free goods
      const a = at(l.itemId);
      a.qty += num(l.qty);
      a.sales += num(d.subtotal) > 0 ? (num(l.amount) * num(d.total)) / num(d.subtotal) : num(l.amount);
    }
  for (const r of returns)
    for (const l of r.lines) {
      const a = at(l.itemId);
      a.returnQty += num(l.qty);
      a.returns += num(l.amount);
    }
  if (!acc.size) return [];

  const items = await inSerialOrder(
    await db().item.findMany({ where: { id: { in: [...acc.keys()] } }, select: { id: true, code: true, name: true, uom: true, altUom: true, altUomFactor: true, categoryId: true } }),
    units,
  );
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));
  return items
    .map((i, n) => {
      const a = acc.get(i.id)!;
      const factor = num(i.altUomFactor);
      return {
        n,
        row: {
          itemId: i.id,
          category: (i.categoryId && categoryName.get(i.categoryId)) || NO_CATEGORY,
          itemCode: i.code,
          itemName: i.name,
          uom: i.uom,
          altUom: i.altUom && factor > 0 ? i.altUom : null,
          qty: r3(a.qty),
          altQty: i.altUom && factor > 0 ? r3(a.qty / factor) : null,
          sales: r2(a.sales),
          returnQty: r3(a.returnQty),
          returns: r2(a.returns),
          net: r2(a.sales - a.returns),
        },
      };
    })
    .sort((x, y) => (x.row.category === NO_CATEGORY ? 1 : 0) - (y.row.category === NO_CATEGORY ? 1 : 0) || x.row.category.localeCompare(y.row.category) || x.n - y.n)
    .map((x) => x.row);
}
