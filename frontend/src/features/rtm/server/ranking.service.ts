import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { DATE, DISTRIBUTOR, dateRange, distributorInOffice, inOffice, num, r2, r3, selectedOffice, unitIds } from "./common";
import { daysOf } from "./date-wise-sales.service";
import { inSerialOrder } from "./item-serial-order";
import { areaUnder } from "./retail-order.service";
import { outletInScope } from "./sr-scope";
import { territoryFilters } from "./territory.service";

/**
 * Ranking Report (as on Managerium's RTM Sales Reports): distributors, products or the sales
 * force ranked From – To by a measure, optionally against a Compare period.
 *
 *  - Sales Value: net secondary sales (deliveries − posted returns, after discounts);
 *    Sales Qty (products): paid quantity delivered less returned.
 *  - Order Value: retail orders (not Rejected or Cancelled), after discounts.
 *  - Collection (not products): outlet collections.
 *  - Outlets Served: outlets that got a delivery (of the product).
 *
 * Rank 1 is the highest; ties share a rank. Distributors: the office's distributors serving
 * the area; Sales Force: those placed on a Base Point, Route or Market (their own documents);
 * Products: items sold or ordered in either period. A signed-in SR sees only their own Base Points.
 */

const opt = (v: unknown) => (v === "" || v === null ? undefined : v);
const optUuid = z.preprocess(opt, z.guid().optional());
const optDate = z.preprocess(opt, z.string().regex(DATE).optional());

export const RANK_BY = ["SALES_VALUE", "SALES_QTY", "ORDER_VALUE", "COLLECTION", "OUTLETS"] as const;

const reportSchema = z
  .object({
    by: z.enum(["DISTRIBUTOR", "PRODUCT", "SALES_FORCE"]),
    rankBy: z.enum(RANK_BY),
    from: z.string().regex(DATE, "Pick the From Date."),
    to: z.string().regex(DATE, "Pick the To Date."),
    compareFrom: optDate,
    compareTo: optDate,
    distributorId: optUuid,
    aboveId: optUuid,
    basePointId: optUuid,
    routeId: optUuid,
    marketId: optUuid,
  })
  .refine((f) => f.from <= f.to, { message: "To Date must be on or after From Date.", path: ["to"] })
  .refine((f) => !f.compareFrom === !f.compareTo, { message: "Pick both Compare dates, or neither.", path: ["compareTo"] })
  .refine((f) => !f.compareFrom || !f.compareTo || f.compareFrom <= f.compareTo, { message: "Compare To Date must be on or after Compare From Date.", path: ["compareTo"] })
  .refine((f) => !(f.by === "PRODUCT" && f.rankBy === "COLLECTION"), { message: "Collection is not kept per product.", path: ["rankBy"] })
  .refine((f) => f.by === "PRODUCT" || f.rankBy !== "SALES_QTY", { message: "Sales Qty ranks products only.", path: ["rankBy"] });

interface Measures { salesValue: number; salesQty: number; orderValue: number; collection: number; outlets: number }
export interface RankingRow extends Measures {
  id: string;
  rank: number;
  code: string;
  name: string;
  /** Customer Group (distributor), UoM (product) or Designation (sales force). */
  extra: string | null;
  /** The measure ranked by, this period and the Compare period (null without one). */
  value: number;
  compareValue: number | null;
  /** (Value − Compare) ÷ Compare × 100; null without a Compare value. */
  growth: number | null;
  /** Share of the listed total, in percent. */
  contribution: number | null;
}

type Acc = { salesValue: number; salesQty: number; orderValue: number; collection: number; outlets: Set<string> };
const blank = (): Acc => ({ salesValue: 0, salesQty: 0, orderValue: 0, collection: 0, outlets: new Set() });

export async function rankingReport(actor: Actor, raw: unknown): Promise<RankingRow[]> {
  const f = reportSchema.parse(raw);
  if (!selectedOffice()) throw badRequest("Select the office.");
  if (daysOf(f.from, f.to).length > 366 || (f.compareFrom && daysOf(f.compareFrom, f.compareTo!).length > 366)) throw badRequest("Pick at most one year.");
  const units = await unitIds(actor);
  const picked = f.marketId || f.routeId || f.basePointId || f.aboveId;
  const under = picked ? (await areaUnder(actor, f)).under : undefined;
  const scope = await outletInScope(actor);

  // Who is ranked (products: whatever moved).
  let people: { id: string; code: string; name: string; extra: string | null }[] = [];
  if (f.by === "SALES_FORCE") {
    const territory = await territoryFilters(actor);
    const field = new Set([...territory.basePoints, ...territory.routes, ...territory.markets].map((n) => n.id));
    people = territory.salesForce.filter((s) => s.nodeIds.some((id) => field.has(id)) && (!picked || s.nodeIds.includes(picked))).map((s) => ({ id: s.id, code: s.code, name: s.name, extra: s.designation }));
  } else if (f.by === "DISTRIBUTOR") {
    const rows = await db().customer.findMany({
      where: {
        AND: [
          DISTRIBUTOR,
          { businessUnitId: { in: units }, ...inOffice() },
          ...(f.distributorId ? [{ id: f.distributorId }] : []),
          ...(under ? [{ OR: [{ basePointId: { in: under } }, { rtmOutlets: { some: { areas: { some: { nodeId: { in: under } } } } } }] }] : []),
        ],
      },
      select: { id: true, code: true, name: true, customerGroup: { select: { name: true } } },
    });
    people = rows.map((d) => ({ id: d.id, code: d.code, name: d.name, extra: d.customerGroup?.name ?? null }));
  }
  const ids = people.map((p) => p.id);
  const docs =
    f.by === "SALES_FORCE"
      ? { businessUnitId: { in: units }, srId: { in: ids }, ...distributorInOffice(), ...(f.distributorId ? { distributorId: f.distributorId } : {}) }
      : { businessUnitId: { in: units }, ...distributorInOffice(), ...(f.distributorId ? { distributorId: f.distributorId } : {}), AND: [under ? { outlet: { areas: { some: { nodeId: { in: under } } } } } : {}, scope] };
  const returnDocs = f.by === "SALES_FORCE" ? { businessUnitId: { in: units }, delivery: { srId: { in: ids } }, ...distributorInOffice(), ...(f.distributorId ? { distributorId: f.distributorId } : {}) } : docs;
  const product = f.by === "PRODUCT";

  const gather = async (from: string, to: string) => {
    const period = dateRange(from, to);
    const [deliveries, returns, orders, collections] = await Promise.all([
      db().rtmDelivery.findMany({
        where: { ...docs, status: { not: "CANCELLED" }, deliveryDate: period } as Prisma.RtmDeliveryWhereInput,
        select: { outletId: true, srId: true, distributorId: true, subtotal: true, total: true, lines: product ? { select: { itemId: true, qty: true, rate: true, amount: true } } : false },
      }),
      db().rtmReturn.findMany({
        where: { ...returnDocs, status: "COMPLETED", returnDate: period } as Prisma.RtmReturnWhereInput,
        select: { distributorId: true, total: true, delivery: { select: { srId: true } }, lines: product ? { select: { itemId: true, qty: true, amount: true } } : false },
      }),
      db().rtmOrder.findMany({
        where: { ...docs, status: { notIn: ["CANCELLED", "REJECTED"] }, orderDate: period } as Prisma.RtmOrderWhereInput,
        select: { srId: true, distributorId: true, total: true, lines: product ? { where: { isFree: false }, select: { itemId: true, amount: true, discount: true } } : false },
      }),
      product
        ? Promise.resolve([] as { srId: string | null; distributorId: string; amount: unknown }[])
        : db().rtmCollection.findMany({ where: { ...docs, status: { not: "CANCELLED" }, collectionDate: period } as Prisma.RtmCollectionWhereInput, select: { srId: true, distributorId: true, amount: true } }),
    ]);
    const acc = new Map<string, Acc>();
    const at = (id: string | null | undefined) => (id ? (acc.get(id) ?? acc.set(id, blank()).get(id)!) : undefined);
    const owner = (d: { srId?: string | null; distributorId: string; delivery?: { srId: string | null } | null }) => (f.by === "SALES_FORCE" ? (d.srId ?? d.delivery?.srId) : d.distributorId);
    type DLine = { itemId: string; qty: unknown; rate: unknown; amount: unknown };
    type RLine = { itemId: string; qty: unknown; amount: unknown };
    type OLine = { itemId: string; amount: unknown; discount: unknown };
    for (const d of deliveries) {
      if (!product) {
        const a = at(owner(d));
        if (a) {
          a.salesValue += num(d.total);
          a.outlets.add(d.outletId);
        }
        continue;
      }
      for (const l of (d as { lines?: DLine[] }).lines ?? []) {
        if (num(l.rate) <= 0) continue;
        const a = at(l.itemId)!;
        a.salesQty += num(l.qty);
        a.salesValue += num(d.subtotal) > 0 ? (num(l.amount) * num(d.total)) / num(d.subtotal) : num(l.amount);
        a.outlets.add(d.outletId);
      }
    }
    for (const r of returns) {
      if (!product) {
        const a = at(owner(r));
        if (a) a.salesValue -= num(r.total);
        continue;
      }
      for (const l of (r as { lines?: RLine[] }).lines ?? []) {
        const a = at(l.itemId)!;
        a.salesQty -= num(l.qty);
        a.salesValue -= num(l.amount);
      }
    }
    for (const o of orders) {
      if (!product) {
        const a = at(owner(o));
        if (a) a.orderValue += num(o.total);
        continue;
      }
      for (const l of (o as { lines?: OLine[] }).lines ?? []) at(l.itemId)!.orderValue += num(l.amount) - num(l.discount);
    }
    for (const c of collections) {
      const a = at(owner(c));
      if (a) a.collection += num(c.amount);
    }
    return acc;
  };

  const [now, before] = await Promise.all([gather(f.from, f.to), f.compareFrom ? gather(f.compareFrom, f.compareTo!) : Promise.resolve(undefined)]);
  if (product) {
    const itemIds = [...new Set([...now.keys(), ...(before?.keys() ?? [])])];
    const items = itemIds.length ? await inSerialOrder(await db().item.findMany({ where: { id: { in: itemIds } }, select: { id: true, code: true, name: true, uom: true } }), units) : [];
    people = items.map((i) => ({ id: i.id, code: i.code, name: i.name, extra: i.uom }));
  }

  const measure = (a: Acc | undefined): Measures => ({
    salesValue: r2(a?.salesValue ?? 0),
    salesQty: r3(a?.salesQty ?? 0),
    orderValue: r2(a?.orderValue ?? 0),
    collection: r2(a?.collection ?? 0),
    outlets: a?.outlets.size ?? 0,
  });
  const key: Record<(typeof RANK_BY)[number], keyof Measures> = { SALES_VALUE: "salesValue", SALES_QTY: "salesQty", ORDER_VALUE: "orderValue", COLLECTION: "collection", OUTLETS: "outlets" };
  const k = key[f.rankBy];
  const listed = people.map((p) => {
    const m = measure(now.get(p.id));
    const compareValue = before ? measure(before.get(p.id))[k] : null;
    return { ...p, ...m, value: m[k], compareValue, growth: compareValue ? r2(((m[k] - compareValue) / Math.abs(compareValue)) * 100) : null };
  });
  const total = listed.reduce((t, r) => t + r.value, 0);
  listed.sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  let rank = 0;
  return listed.map((r, i) => {
    if (i === 0 || r.value !== listed[i - 1].value) rank = i + 1;
    return { ...r, rank, contribution: total > 0 ? r2((r.value / total) * 100) : null };
  });
}
