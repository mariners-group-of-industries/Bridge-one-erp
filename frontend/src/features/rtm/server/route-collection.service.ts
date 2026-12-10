import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { DATE, dateRange, distributorInOffice, fromDbDate, num, r2, selectedOffice, toDbDate, unitIds } from "./common";
import { daysOf } from "./date-wise-sales.service";
import { areaUnder } from "./retail-order.service";

/**
 * Route Wise Collection (as on Managerium's RTM Sales Reports): for one SR's route (User Wise
 * Route) and From – To, each outlet of the route (or of a picked market under it) with what it
 * owed, bought, returned and paid.
 *
 *  - Opening Due: the outlet's deliveries − posted returns − collections before From Date.
 *  - Delivery / Return: the period's deliveries (after discounts) and posted returns.
 *  - Cash / Bank / MFS / Cheque and Total Collection: the period's collections by method;
 *    Collection %: Total Collection ÷ (Opening Due + Delivery − Return).
 *  - Closing Due: Opening Due + Delivery − Return − Collection.
 *
 * Every SR's documents count (it is the route's outlets that matter); Last Collection is the
 * latest collection date on or before To Date.
 */

const opt = (v: unknown) => (v === "" || v === null ? undefined : v);
const optUuid = z.preprocess(opt, z.guid().optional());

const reportSchema = z
  .object({
    from: z.string().regex(DATE, "Pick the From Date."),
    to: z.string().regex(DATE, "Pick the To Date."),
    srId: z.guid({ message: "Pick the User Wise Route." }),
    routeId: z.guid({ message: "Pick the User Wise Route." }),
    marketId: optUuid,
  })
  .refine((f) => f.from <= f.to, { message: "To Date must be on or after From Date.", path: ["to"] });

export interface RouteCollectionRow {
  outletId: string;
  code: string;
  name: string;
  market: string | null;
  distributor: string;
  opening: number;
  delivery: number;
  returns: number;
  cash: number;
  bank: number;
  mfs: number;
  cheque: number;
  collection: number;
  percent: number | null;
  closing: number;
  lastCollection: string | null;
}
export interface RouteCollectionReport {
  sr: { code: string; name: string } | null;
  route: string;
  rows: RouteCollectionRow[];
}

export async function routeCollectionReport(actor: Actor, raw: unknown): Promise<RouteCollectionReport> {
  const f = reportSchema.parse(raw);
  if (!selectedOffice()) throw badRequest("Select the office.");
  if (daysOf(f.from, f.to).length > 366) throw badRequest("Pick at most one year.");
  const units = await unitIds(actor);
  const { territory, under } = await areaUnder(actor, { routeId: f.routeId });
  const sr = territory.salesForce.find((s) => s.id === f.srId);
  if (!sr || !sr.nodeIds.includes(f.routeId)) throw badRequest("That route is not the SR's.");
  const nodes = new Map(territory.layers.flatMap((l) => l.nodes.map((n) => [n.id, n] as const)));
  const area = f.marketId ? (nodes.get(f.marketId)?.path.includes(f.routeId) ? under.filter((id) => nodes.get(id)?.path.includes(f.marketId!)) : []) : under;
  const marketIds = new Set(territory.markets.map((m) => m.id));

  const outlets = await db().rtmOutlet.findMany({
    where: { businessUnitId: { in: units }, approvalStatus: "APPROVED", ...distributorInOffice(), areas: { some: { nodeId: { in: area } } } } as Prisma.RtmOutletWhereInput,
    select: { id: true, code: true, name: true, isActive: true, distributor: { select: { name: true } }, areas: { orderBy: { lineNo: "asc" }, select: { nodeId: true } } },
    orderBy: [{ serial: "asc" }, { name: "asc" }],
  });
  const route = nodes.get(f.routeId)?.name ?? "";
  if (!outlets.length) return { sr: { code: sr.code, name: sr.name }, route, rows: [] };
  const ids = outlets.map((o) => o.id);
  const docs = { businessUnitId: { in: units }, outletId: { in: ids } };
  const before = { lt: toDbDate(f.from) };
  const period = dateRange(f.from, f.to);

  const [dOpen, rOpen, cOpen, dNow, rNow, cNow, last] = await Promise.all([
    db().rtmDelivery.groupBy({ by: ["outletId"], where: { ...docs, status: { not: "CANCELLED" }, deliveryDate: before }, _sum: { total: true } }),
    db().rtmReturn.groupBy({ by: ["outletId"], where: { ...docs, status: "COMPLETED", returnDate: before }, _sum: { total: true } }),
    db().rtmCollection.groupBy({ by: ["outletId"], where: { ...docs, status: { not: "CANCELLED" }, collectionDate: before }, _sum: { amount: true } }),
    db().rtmDelivery.groupBy({ by: ["outletId"], where: { ...docs, status: { not: "CANCELLED" }, deliveryDate: period }, _sum: { total: true } }),
    db().rtmReturn.groupBy({ by: ["outletId"], where: { ...docs, status: "COMPLETED", returnDate: period }, _sum: { total: true } }),
    db().rtmCollection.groupBy({ by: ["outletId", "method"], where: { ...docs, status: { not: "CANCELLED" }, collectionDate: period }, _sum: { amount: true } }),
    db().rtmCollection.groupBy({ by: ["outletId"], where: { ...docs, status: { not: "CANCELLED" }, collectionDate: { lte: toDbDate(f.to) } }, _max: { collectionDate: true } }),
  ]);
  const map = <T extends { outletId: string }>(rows: T[], v: (r: T) => unknown) => new Map(rows.map((r) => [r.outletId, num(v(r))]));
  const delOpen = map(dOpen, (r) => r._sum.total);
  const retOpen = map(rOpen, (r) => r._sum.total);
  const colOpen = map(cOpen, (r) => r._sum.amount);
  const delNow = map(dNow, (r) => r._sum.total);
  const retNow = map(rNow, (r) => r._sum.total);
  const byMethod = new Map<string, Record<string, number>>();
  for (const c of cNow) {
    const m = byMethod.get(c.outletId) ?? {};
    m[c.method] = (m[c.method] ?? 0) + num(c._sum.amount);
    byMethod.set(c.outletId, m);
  }
  const lastDate = new Map(last.map((r) => [r.outletId, r._max.collectionDate ? fromDbDate(r._max.collectionDate) : null]));

  const rows = outlets
    .map((o) => {
      const opening = (delOpen.get(o.id) ?? 0) - (retOpen.get(o.id) ?? 0) - (colOpen.get(o.id) ?? 0);
      const delivery = delNow.get(o.id) ?? 0;
      const returns = retNow.get(o.id) ?? 0;
      const m = byMethod.get(o.id) ?? {};
      const collection = (m.CASH ?? 0) + (m.BANK ?? 0) + (m.MFS ?? 0) + (m.CHEQUE ?? 0);
      const receivable = opening + delivery - returns;
      const marketId = o.areas.map((a) => a.nodeId).find((id) => marketIds.has(id) && area.includes(id));
      return {
        isActive: o.isActive,
        row: {
          outletId: o.id,
          code: o.code,
          name: o.name,
          market: marketId ? (nodes.get(marketId)?.name ?? null) : null,
          distributor: o.distributor.name,
          opening: r2(opening),
          delivery: r2(delivery),
          returns: r2(returns),
          cash: r2(m.CASH ?? 0),
          bank: r2(m.BANK ?? 0),
          mfs: r2(m.MFS ?? 0),
          cheque: r2(m.CHEQUE ?? 0),
          collection: r2(collection),
          percent: receivable > 0 ? r2((collection / receivable) * 100) : null,
          closing: r2(receivable - collection),
          lastCollection: lastDate.get(o.id) ?? null,
        },
      };
    })
    // Inactive outlets only when they still owe or moved money.
    .filter((x) => x.isActive || x.row.opening || x.row.delivery || x.row.returns || x.row.collection)
    .map((x) => x.row);
  return { sr: { code: sr.code, name: sr.name }, route, rows };
}
