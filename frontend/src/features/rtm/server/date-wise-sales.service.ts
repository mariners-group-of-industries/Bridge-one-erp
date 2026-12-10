import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { DATE, dateRange, distributorInOffice, fromDbDate, num, r2, selectedOffice, today, unitIds } from "./common";
import { areaUnder } from "./retail-order.service";
import { outletInScope } from "./sr-scope";
import { territoryFilters } from "./territory.service";

/**
 * Date Wise Sales Report (as on Managerium's RTM Sales Reports): one row per day of
 * From – To with the retail orders taken, deliveries (sales), posted returns, net sales
 * and outlet collections, and a summary against the target:
 *
 *  - Total Target Value: Route Wise value targets (Configuration › Target Setup) of the
 *    months From – To touches, for the routes in the picked area (a market: its route).
 *  - MTD (Monthly Total): net sales (deliveries − returns, after discounts) From – To.
 *  - TWD (Total Working Day): days From – To that are not Off Days in RTM Calendar Setup
 *    (a day the calendar does not list counts as a working day).
 *  - DWD (Done Working Day): those working days up to today (or To Date, if earlier).
 *  - Achievement %: MTD ÷ Target × 100.
 *  - RADT (Required Avg Daily Target): (Target − MTD) ÷ working days left, 0 once met.
 *
 * Area (National › … › Market) is optional; a signed-in SR sees only their Base Points.
 */

const opt = (v: unknown) => (v === "" || v === null ? undefined : v);
const optUuid = z.preprocess(opt, z.guid().optional());

const reportSchema = z
  .object({
    from: z.string().regex(DATE, "Pick the From Date."),
    to: z.string().regex(DATE, "Pick the To Date."),
    aboveId: optUuid,
    basePointId: optUuid,
    routeId: optUuid,
    marketId: optUuid,
  })
  .refine((f) => f.from <= f.to, { message: "To Date must be on or after From Date.", path: ["to"] });

export interface DateWiseSalesRow {
  date: string;
  isOffDay: boolean;
  orders: number;
  orderValue: number;
  deliveries: number;
  sales: number;
  returns: number;
  net: number;
  collection: number;
  /** Net sales from From Date to this day. */
  cumulative: number;
}

export interface DateWiseSalesSummary {
  target: number;
  mtd: number;
  twd: number;
  dwd: number;
  /** null without a target. */
  achievement: number | null;
  radt: number;
  /** Months whose targets count (YYYY-MM). */
  months: string[];
  /** Routes whose targets count. */
  routes: number;
}

export interface DateWiseSalesReport {
  rows: DateWiseSalesRow[];
  summary: DateWiseSalesSummary;
}

/** Every date From – To. */
export const daysOf = (from: string, to: string) => {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`), end = Date.parse(`${to}T00:00:00Z`); t <= end; t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};

export async function dateWiseSalesReport(actor: Actor, raw: unknown): Promise<DateWiseSalesReport> {
  const f = reportSchema.parse(raw);
  if (!selectedOffice()) throw badRequest("Select the office.");
  const days = daysOf(f.from, f.to);
  if (days.length > 366) throw badRequest("Pick at most one year.");
  const units = await unitIds(actor);
  const picked = f.marketId || f.routeId || f.basePointId || f.aboveId;
  const under = picked ? (await areaUnder(actor, f)).under : undefined;

  const where = {
    businessUnitId: { in: units },
    ...distributorInOffice(),
    AND: [under ? { outlet: { areas: { some: { nodeId: { in: under } } } } } : {}, await outletInScope(actor)],
  };
  const period = dateRange(f.from, f.to);
  const months = [...new Set(days.map((d) => d.slice(0, 7)))];

  // Routes whose targets count: those in the area, or the route above a picked market.
  const territory = await territoryFilters(actor);
  const path = new Map(territory.layers.flatMap((l) => l.nodes.map((n) => [n.id, n.path] as const)));
  const inArea = under ? new Set(under) : undefined;
  const pickedPath = picked ? (path.get(picked) ?? []) : [];
  const routeIds = territory.routes.filter((r) => !inArea || inArea.has(r.id) || pickedPath.includes(r.id)).map((r) => r.id);

  const [orders, deliveries, returns, collections, offDays, targets] = await Promise.all([
    db().rtmOrder.findMany({ where: { ...where, status: { not: "CANCELLED" }, orderDate: period } as Prisma.RtmOrderWhereInput, select: { orderDate: true, total: true } }),
    db().rtmDelivery.findMany({ where: { ...where, status: { not: "CANCELLED" }, deliveryDate: period } as Prisma.RtmDeliveryWhereInput, select: { deliveryDate: true, total: true } }),
    db().rtmReturn.findMany({ where: { ...where, status: "COMPLETED", returnDate: period } as Prisma.RtmReturnWhereInput, select: { returnDate: true, total: true } }),
    db().rtmCollection.findMany({ where: { ...where, status: { not: "CANCELLED" }, collectionDate: period } as Prisma.RtmCollectionWhereInput, select: { collectionDate: true, amount: true } }),
    db().rtmCalendarDay.findMany({ where: { businessUnitId: { in: units }, isOffDay: true, day: period }, select: { day: true } }),
    routeIds.length
      ? db().rtmTarget.aggregate({ where: { businessUnitId: { in: units }, routeNodeId: { in: routeIds }, month: { in: months }, itemId: null }, _sum: { targetValue: true } })
      : Promise.resolve(null),
  ]);

  const off = new Set(offDays.map((d) => fromDbDate(d.day)));
  const byDay = new Map(days.map((date) => [date, { date, isOffDay: off.has(date), orders: 0, orderValue: 0, deliveries: 0, sales: 0, returns: 0, collection: 0 }]));
  const at = (d: Date) => byDay.get(fromDbDate(d));
  for (const o of orders) {
    const r = at(o.orderDate);
    if (!r) continue;
    r.orders += 1;
    r.orderValue += num(o.total);
  }
  for (const d of deliveries) {
    const r = at(d.deliveryDate);
    if (!r) continue;
    r.deliveries += 1;
    r.sales += num(d.total);
  }
  for (const x of returns) {
    const r = at(x.returnDate);
    if (r) r.returns += num(x.total);
  }
  for (const c of collections) {
    const r = at(c.collectionDate);
    if (r) r.collection += num(c.amount);
  }

  let running = 0;
  const rows: DateWiseSalesRow[] = [...byDay.values()].map((r) => {
    const net = r.sales - r.returns;
    running += net;
    return { ...r, orderValue: r2(r.orderValue), sales: r2(r.sales), returns: r2(r.returns), net: r2(net), collection: r2(r.collection), cumulative: r2(running) };
  });

  const target = r2(num(targets?._sum.targetValue));
  const mtd = r2(running);
  const working = days.filter((d) => !off.has(d));
  const twd = working.length;
  const dwd = working.filter((d) => d <= today()).length;
  const left = twd - dwd;
  return {
    rows,
    summary: {
      target,
      mtd,
      twd,
      dwd,
      achievement: target > 0 ? r2((mtd / target) * 100) : null,
      radt: left > 0 && target > mtd ? r2((target - mtd) / left) : 0,
      months,
      routes: routeIds.length,
    },
  };
}
