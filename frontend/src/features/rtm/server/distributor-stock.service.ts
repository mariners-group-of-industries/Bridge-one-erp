import { z } from "zod";
import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { DATE, inOffice, num, r2, r3, toDbDate, unitIds } from "./common";
import { areaUnder, pricedItems } from "./retail-order.service";
import { inSerialOrder } from "./item-serial-order";
import { srAreaScope } from "./sr-scope";

/**
 * Distributor Stock (as Managerium's Distributor Stock Report): per distributor
 * and item, the stock at the start of the period and every movement in it:
 *
 * - Stock Qty: received from the company (Sales Delivery to the distributor)
 * - Stock Adj. Qty: Distributor Stock Adjustments (opening stock included)
 * - Return Qty: sent back to the company (Sales Return / exchange)
 * - Secondary Sales Qty: delivered to outlets (RTM Delivery / Direct Delivery)
 * - Secondary Sales Return Qty: back from outlets (RTM Sales Return)
 * - Transfer In / Out: distributor stock transfers
 * - Balance Qty = Opening + Stock + Adj − Return − Secondary Sales + Secondary Return + In − Out
 * - Stock Value = Balance × TP (Standard Price Setup, as of the To date)
 */

const optUuid = z.preprocess((v) => (v === "" || v === null ? undefined : v), z.guid().optional());

const reportSchema = z
  .object({
    from: z.string().regex(DATE, "Pick the From date."),
    to: z.string().regex(DATE, "Pick the To date."),
    customerGroupId: optUuid,
    distributorId: optUuid,
    itemId: optUuid,
    aboveId: optUuid,
    basePointId: optUuid,
    routeId: optUuid,
    marketId: optUuid,
  })
  .refine((f) => f.from <= f.to, { message: "From date is after To date.", path: ["to"] });

/**
 * The items a distributor stocks: every active Finished Goods item and every item
 * with a Standard Price (TP as of `day`; 0 when it has none yet).
 */
async function stockItems(businessUnitIds: string[], day: string) {
  const [priced, goods] = await Promise.all([
    pricedItems(db(), businessUnitIds, day),
    db().item.findMany({ where: { businessUnitId: { in: businessUnitIds }, isActive: true, itemType: "Finished Goods" }, select: { id: true, code: true, name: true, uom: true }, orderBy: { name: "asc" } }),
  ]);
  const byId = new Map(priced.map((i) => [i.id, { id: i.id, code: i.code, name: i.name, uom: i.uom, tp: i.tp }]));
  for (const g of goods) if (!byId.has(g.id)) byId.set(g.id, { ...g, tp: 0 });
  return inSerialOrder([...byId.values()], businessUnitIds);
}

/** Distributors: customers of type Distributor or marked "Is Distributor". */
const distributorWhere = { OR: [{ customerType: "DISTRIBUTOR" as const }, { isDistributor: true }] };

export interface DistributorStockRow {
  distributorId: string;
  distributorCode: string;
  distributorName: string;
  distributorPhone: string | null;
  itemId: string;
  itemCode: string;
  itemName: string;
  uom: string;
  opening: number;
  stock: number;
  adjustment: number;
  returned: number;
  secondarySales: number;
  secondaryReturn: number;
  transferIn: number;
  transferOut: number;
  balance: number;
  tpRate: number;
  stockValue: number;
}

export async function distributorStockReport(actor: Actor, raw: unknown): Promise<DistributorStockRow[]> {
  const f = reportSchema.parse(raw);
  const units = await unitIds(actor);

  // Distributors of the filters; an area keeps those whose base point, territory or outlets lie in it.
  // A signed-in SR with no area picked: their own Base Points (areaUnder is limited already).
  const allowed = await srAreaScope(actor);
  let inArea: { OR: object[] } | undefined;
  if (f.aboveId || f.basePointId || f.routeId || f.marketId || allowed) {
    const { under } = f.aboveId || f.basePointId || f.routeId || f.marketId ? await areaUnder(actor, f) : { under: [...allowed!] };
    const territories = await db().salesTerritoryNode.findMany({ where: { id: { in: under }, salesAreaId: { not: null } }, select: { salesAreaId: true } });
    inArea = {
      OR: [
        { basePointId: { in: under } },
        { territoryId: { in: territories.map((t) => t.salesAreaId!) } },
        { rtmOutlets: { some: { areas: { some: { nodeId: { in: under } } } } } },
      ],
    };
  }
  const distributors = await db().customer.findMany({
    where: {
      AND: [
        distributorWhere,
        { businessUnitId: { in: units }, ...inOffice() },
        ...(f.distributorId ? [{ id: f.distributorId }] : []),
        ...(f.customerGroupId ? [{ OR: [{ customerGroupId: f.customerGroupId }, { subGroupId: f.customerGroupId }] }] : []),
        ...(inArea ? [inArea] : []),
      ],
    },
    select: { id: true, code: true, name: true, phone: true, businessUnitId: true },
    orderBy: { name: "asc" },
    take: 2000,
  });
  if (!distributors.length) return [];
  if (distributors.length * 60 > 60_000) throw badRequest("Too many distributors for one report; narrow the filters.");

  const ids = distributors.map((d) => d.id);
  const itemFilter = f.itemId ? { itemId: f.itemId } : {};
  const [before, during] = await Promise.all([
    db().rtmStockEntry.groupBy({ by: ["distributorId", "itemId"], where: { distributorId: { in: ids }, postingDate: { lt: toDbDate(f.from) }, ...itemFilter }, _sum: { qty: true } }),
    db().rtmStockEntry.groupBy({ by: ["distributorId", "itemId", "source"], where: { distributorId: { in: ids }, postingDate: { gte: toDbDate(f.from), lte: toDbDate(f.to) }, ...itemFilter }, _sum: { qty: true } }),
  ]);

  // Every item the distributors stock (Finished Goods and priced items), plus any other item they moved.
  const stocked = await stockItems([...new Set(distributors.map((d) => d.businessUnitId))], f.to);
  const tp = new Map(stocked.map((i) => [i.id, i.tp]));
  const extraIds = [...new Set([...before, ...during].map((r) => r.itemId))].filter((id) => !tp.has(id));
  const extra = extraIds.length ? await db().item.findMany({ where: { id: { in: extraIds } }, select: { id: true, code: true, name: true, uom: true } }) : [];
  const items = [...stocked.map((i) => ({ id: i.id, code: i.code, name: i.name, uom: i.uom })), ...extra].filter((i) => !f.itemId || i.id === f.itemId);

  const key = (d: string, i: string) => `${d}:${i}`;
  const opening = new Map(before.map((r) => [key(r.distributorId, r.itemId), num(r._sum.qty)]));
  const moves = new Map<string, Record<string, number>>();
  for (const r of during) {
    const k = key(r.distributorId, r.itemId);
    const m = moves.get(k) ?? {};
    m[r.source] = (m[r.source] ?? 0) + num(r._sum.qty);
    moves.set(k, m);
  }
  const rows: DistributorStockRow[] = [];
  for (const d of distributors)
    for (const i of items) {
      const k = key(d.id, i.id);
      const m = moves.get(k) ?? {};
      const open = r3(opening.get(k) ?? 0);
      const stock = r3(m.PRIMARY ?? 0);
      const adjustment = r3((m.ADJUSTMENT ?? 0) + (m.OPENING ?? 0));
      const returned = r3(-(m.PRIMARY_RETURN ?? 0));
      const secondarySales = r3(-(m.DELIVERY ?? 0));
      const secondaryReturn = r3(m.RETURN ?? 0);
      const transferIn = r3(m.TRANSFER_IN ?? 0);
      const transferOut = r3(-(m.TRANSFER_OUT ?? 0));
      const balance = r3(open + stock + adjustment - returned - secondarySales + secondaryReturn + transferIn - transferOut);
      const rate = tp.get(i.id) ?? 0;
      rows.push({
        distributorId: d.id,
        distributorCode: d.code,
        distributorName: d.name,
        distributorPhone: d.phone,
        itemId: i.id,
        itemCode: i.code,
        itemName: i.name,
        uom: i.uom,
        opening: open,
        stock,
        adjustment,
        returned,
        secondarySales,
        secondaryReturn,
        transferIn,
        transferOut,
        balance,
        tpRate: rate,
        stockValue: r2(balance * rate),
      });
    }
  return rows;
}

/** Filter choices: distributors (with their groups) and sales items. */
export async function distributorStockOptions(actor: Actor) {
  const units = await unitIds(actor);
  const distributors = await db().customer.findMany({
    where: { AND: [distributorWhere, { businessUnitId: { in: units }, isActive: true, ...inOffice() }] },
    select: { id: true, code: true, name: true, phone: true, customerGroup: { select: { id: true, name: true } }, subGroup: { select: { id: true, name: true } } },
    orderBy: { name: "asc" },
  });
  const groups = new Map<string, string>();
  for (const d of distributors) for (const g of [d.customerGroup, d.subGroup]) if (g) groups.set(g.id, g.name);
  const items = await stockItems(units, new Date().toISOString().slice(0, 10));
  return {
    distributors: distributors.map((d) => ({ id: d.id, code: d.code, name: d.name, phone: d.phone, groupIds: [d.customerGroup?.id, d.subGroup?.id].filter(Boolean) as string[] })),
    customerGroups: [...groups].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    items: items.map((i) => ({ id: i.id, code: i.code, name: i.name })),
  };
}
