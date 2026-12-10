import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { distributorInOffice, fromDbDate, num, r2, selectedOffice, today, toDbDate, unitIds } from "./common";
import { daysOf } from "./date-wise-sales.service";
import { areaUnder } from "./retail-order.service";
import { outletInScope } from "./sr-scope";
import { territoryFilters } from "./territory.service";

/**
 * Route Wise Target & Delivery Report (as on Managerium's RTM Sales Reports): for one month,
 * per Route of Sales Setup (with its places above as GEO columns), the Route Wise value
 * target (Configuration › Target Setup) against what was ordered and delivered there.
 *
 *  - Outlets: active, approved outlets whose Outlet Setup area is the route or a market under
 *    it; Ordered Outlets: those with a retail order in the month.
 *  - Order Value: the month's retail orders (paid lines, after line discounts).
 *  - Delivery / Return: the month's deliveries (after discounts) and posted returns;
 *    Net Delivery = Delivery − Return is the achievement.
 *  - Achievement %, Deviation (Net − Target) and RADT: what is left per working day remaining
 *    (RTM Calendar Setup off days excluded).
 *
 * An outlet counts under its first area (Outlet Setup order) on or below a route. A signed-in
 * SR sees only their own Base Points.
 */

const opt = (v: unknown) => (v === "" || v === null ? undefined : v);
const optUuid = z.preprocess(opt, z.guid().optional());

const reportSchema = z.object({
  year: z.string().regex(/^\d{4}$/, "Pick the year."),
  month: z.string().regex(/^(0?[1-9]|1[0-2])$/, "Pick the month."),
  aboveId: optUuid,
  basePointId: optUuid,
  routeId: optUuid,
  marketId: optUuid,
});

export interface RouteTargetRow {
  routeId: string;
  /** Names of the route's places, top first, down to the route. */
  geo: string[];
  outlets: number;
  orderedOutlets: number;
  target: number;
  orderValue: number;
  delivery: number;
  returns: number;
  net: number;
  percent: number | null;
  deviation: number;
  radt: number;
}
export interface RouteTargetReport {
  month: string;
  /** Sales Setup layer names, top first, down to the Route layer. */
  layers: string[];
  twd: number;
  dwd: number;
  rows: RouteTargetRow[];
}

export async function routeTargetDeliveryReport(actor: Actor, raw: unknown): Promise<RouteTargetReport> {
  const f = reportSchema.parse(raw);
  if (!selectedOffice()) throw badRequest("Select the office.");
  const month = `${f.year}-${f.month.padStart(2, "0")}`;
  const days = daysOf(`${month}-01`, `${month}-${String(new Date(Date.UTC(Number(f.year), Number(f.month), 0)).getUTCDate()).padStart(2, "0")}`);
  const period = { gte: toDbDate(days[0]), lte: toDbDate(days[days.length - 1]) };
  const units = await unitIds(actor);
  const territory = await territoryFilters(actor);
  const nodes = new Map(territory.layers.flatMap((l) => l.nodes.map((n) => [n.id, n] as const)));

  // The routes in the picked area: under the pick, or the route above a picked market.
  const picked = f.marketId || f.routeId || f.basePointId || f.aboveId;
  const under = picked ? new Set((await areaUnder(actor, f)).under) : undefined;
  const routes = territory.routes.filter((r) => !under || under.has(r.id) || (!!f.marketId && nodes.get(f.marketId)?.path.includes(r.id)));
  const routeIds = new Set(routes.map((r) => r.id));
  const routeLevel = territory.layers.find((l) => l.nodes.some((n) => routeIds.has(n.id)));
  const geoLayers = territory.layers.filter((l) => !routeLevel || l.level <= routeLevel.level);
  const layers = geoLayers.map((l) => l.name);
  const layerOf = new Map(geoLayers.flatMap((l, i) => l.nodes.map((n) => [n.id, i] as const)));

  const offDays = await db().rtmCalendarDay.findMany({ where: { businessUnitId: { in: units }, isOffDay: true, day: period }, select: { day: true } });
  const off = new Set(offDays.map((d) => fromDbDate(d.day)));
  const working = days.filter((d) => !off.has(d));
  const twd = working.length;
  const dwd = working.filter((d) => d <= today()).length;
  if (!routes.length) return { month, layers, twd, dwd, rows: [] };

  /** The route an outlet counts under: its first area on or below a route (within a picked market, only that market). */
  const routeOf = (areas: { nodeId: string }[]) => {
    for (const a of areas) {
      const path = nodes.get(a.nodeId)?.path;
      if (!path || (under && !under.has(a.nodeId) && !path.some((id) => under.has(id)))) continue;
      const hit = path.find((id) => routeIds.has(id));
      if (hit) return hit;
    }
  };
  const allUnder = [...routeIds, ...[...nodes.values()].filter((n) => n.path.some((id) => routeIds.has(id))).map((n) => n.id)];
  const inArea = { outlet: { areas: { some: { nodeId: { in: under ? [...under] : allUnder } } } } };
  const scope = await outletInScope(actor);
  const docs = { businessUnitId: { in: units }, ...distributorInOffice(), AND: [inArea, scope] };
  const outletAreas = { areas: { orderBy: { lineNo: "asc" as const }, select: { nodeId: true } } };

  const [targets, outlets, orders, deliveries, returns] = await Promise.all([
    db().rtmTarget.groupBy({ by: ["routeNodeId"], where: { businessUnitId: { in: units }, routeNodeId: { in: [...routeIds] }, month, itemId: null }, _sum: { targetValue: true } }),
    db().rtmOutlet.findMany({
      where: { businessUnitId: { in: units }, isActive: true, approvalStatus: "APPROVED", ...distributorInOffice(), AND: [inArea.outlet, scope.outlet ?? {}] } as Prisma.RtmOutletWhereInput,
      select: { id: true, ...outletAreas },
    }),
    db().rtmOrder.findMany({
      where: { ...docs, status: { not: "CANCELLED" }, orderDate: period } as Prisma.RtmOrderWhereInput,
      select: { outletId: true, outlet: { select: outletAreas }, lines: { where: { isFree: false }, select: { amount: true, discount: true } } },
    }),
    db().rtmDelivery.findMany({ where: { ...docs, status: { not: "CANCELLED" }, deliveryDate: period } as Prisma.RtmDeliveryWhereInput, select: { total: true, outlet: { select: outletAreas } } }),
    db().rtmReturn.findMany({ where: { ...docs, status: "COMPLETED", returnDate: period } as Prisma.RtmReturnWhereInput, select: { total: true, outlet: { select: outletAreas } } }),
  ]);

  type Acc = { outlets: number; ordered: Set<string>; orderValue: number; delivery: number; returns: number };
  const acc = new Map<string, Acc>();
  const at = (areas: { nodeId: string }[]) => {
    const route = routeOf(areas);
    if (!route) return undefined;
    return acc.get(route) ?? acc.set(route, { outlets: 0, ordered: new Set(), orderValue: 0, delivery: 0, returns: 0 }).get(route)!;
  };
  for (const o of outlets) {
    const a = at(o.areas);
    if (a) a.outlets++;
  }
  for (const o of orders) {
    const a = at(o.outlet.areas);
    if (!a) continue;
    a.ordered.add(o.outletId);
    for (const l of o.lines) a.orderValue += num(l.amount) - num(l.discount);
  }
  for (const d of deliveries) {
    const a = at(d.outlet.areas);
    if (a) a.delivery += num(d.total);
  }
  for (const r of returns) {
    const a = at(r.outlet.areas);
    if (a) a.returns += num(r.total);
  }
  const target = new Map(targets.map((t) => [t.routeNodeId!, num(t._sum.targetValue)]));
  const left = twd - dwd;

  const rows = routes
    .map((r) => {
      const a = acc.get(r.id);
      const t = r2(target.get(r.id) ?? 0);
      const net = r2((a?.delivery ?? 0) - (a?.returns ?? 0));
      const geo = layers.map(() => "");
      for (const id of nodes.get(r.id)?.path ?? [r.id]) {
        const i = layerOf.get(id);
        if (i !== undefined) geo[i] = nodes.get(id)?.name ?? "";
      }
      return {
        routeId: r.id,
        geo,
        outlets: a?.outlets ?? 0,
        orderedOutlets: a?.ordered.size ?? 0,
        target: t,
        orderValue: r2(a?.orderValue ?? 0),
        delivery: r2(a?.delivery ?? 0),
        returns: r2(a?.returns ?? 0),
        net,
        percent: t > 0 ? r2((net / t) * 100) : null,
        deviation: r2(net - t),
        radt: left > 0 && t > net ? r2((t - net) / left) : 0,
      };
    })
    .sort((x, y) => x.geo.join("\u0000").localeCompare(y.geo.join("\u0000")));
  return { month, layers, twd, dwd, rows };
}
