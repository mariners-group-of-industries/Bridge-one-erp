import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { DATE, dateRange, distributorInOffice, fromDbDate, num, r2, r3, selectedOffice, toDbDate, unitIds } from "./common";
import { daysOf } from "./date-wise-sales.service";
import { areaUnder } from "./retail-order.service";
import { outletInScope } from "./sr-scope";
import { territoryFilters } from "./territory.service";

/**
 * SR Performance Daily and Monthly Reports (as on Managerium's RTM Sales Reports): each
 * sales force member working in the area (National › … › Market, optional) with what they
 * did on one day (Daily) or From – To (Monthly).
 *
 *  - Base Point: where they are placed in Sales Setup.
 *  - Daily: Day Type and Route from SR Calendar Setup; Check In / Check Out: their first
 *    check-in and last check-out (Asia/Dhaka); Total Outlets: active, approved outlets of
 *    the day's route (and its markets).
 *  - Monthly: Working Days (SR Calendar Setup "Working" days, else the days that are not
 *    Off Days in RTM Calendar Setup); Attended Days (days with a check-in, an order or a
 *    "No Order"); Total Outlets: active, approved outlets of their routes; Target: Employee
 *    Wise Value targets (Target Setup) of the months From – To touches, against net sales.
 *  - Visited: outlet calls (an order, a "No Order" or a visit; one per outlet a day);
 *    Productive: calls with an order; Strike Rate: Productive ÷ Visited.
 *  - LPC (lines per call): paid order lines ÷ orders; Order Qty: paid quantity.
 *  - Order Value, Delivery Value, Returns (of their deliveries) and Collection under their name.
 *
 * SRs with an order or "No Order" on the area's outlets are listed even when not placed in
 * Sales Setup. A signed-in SR sees only their own Base Points.
 */

const opt = (v: unknown) => (v === "" || v === null ? undefined : v);
const optUuid = z.preprocess(opt, z.guid().optional());
const area = { aboveId: optUuid, basePointId: optUuid, routeId: optUuid, marketId: optUuid };

const dailySchema = z.object({ date: z.string().regex(DATE, "Pick the date."), ...area });
const monthlySchema = z
  .object({ from: z.string().regex(DATE, "Pick the From Date."), to: z.string().regex(DATE, "Pick the To Date."), ...area })
  .refine((f) => f.from <= f.to, { message: "To Date must be on or after From Date.", path: ["to"] });

interface Counts {
  srId: string;
  enrollNo: string;
  name: string;
  designation: string | null;
  basePoint: string | null;
  visited: number;
  productive: number;
  noOrder: number;
  /** Productive ÷ Visited × 100; null without a visit. */
  strikeRate: number | null;
  /** Paid order lines ÷ orders; null without an order. */
  lpc: number | null;
  orders: number;
  orderQty: number;
  orderValue: number;
  deliveryValue: number;
  collection: number;
}

export interface SrPerformanceRow extends Counts {
  route: string | null;
  dayType: string | null;
  checkIn: string | null;
  checkOut: string | null;
  totalOutlets: number | null;
}

export interface SrMonthlyRow extends Counts {
  workingDays: number;
  attendedDays: number;
  totalOutlets: number;
  /** Distinct outlets ordered from in the period. */
  outletsOrdered: number;
  returns: number;
  netSales: number;
  target: number;
  /** Net Sales ÷ Target × 100; null without a target. */
  achievement: number | null;
}

const dhakaTime = (d: Date) => new Date(d.getTime() + 6 * 3_600_000).toISOString().slice(11, 16);
const dhakaDate = (d: Date) => new Date(d.getTime() + 6 * 3_600_000).toISOString().slice(0, 10);

/** The sales force of the area and their documents From – To. */
async function gather(actor: Actor, f: { from: string; to: string; aboveId?: string; basePointId?: string; routeId?: string; marketId?: string }) {
  if (!selectedOffice()) throw badRequest("Select the office.");
  const units = await unitIds(actor);
  const picked = f.marketId || f.routeId || f.basePointId || f.aboveId;
  const under = picked ? (await areaUnder(actor, f)).under : undefined;
  const territory = await territoryFilters(actor);
  const period = dateRange(f.from, f.to);

  // Documents on the area's outlets (office, SR scope).
  const docWhere = {
    businessUnitId: { in: units },
    srId: { not: null },
    AND: [under ? { outlet: { areas: { some: { nodeId: { in: under } } } } } : {}, await outletInScope(actor)],
  };
  const [orders, noOrders] = await Promise.all([
    db().rtmOrder.findMany({
      where: { ...docWhere, ...distributorInOffice(), status: { not: "CANCELLED" }, orderDate: period } as Prisma.RtmOrderWhereInput,
      select: { srId: true, outletId: true, orderDate: true, total: true, lines: { select: { qty: true, isFree: true } } },
    }),
    db().rtmNoOrder.findMany({
      where: { ...docWhere, orderDate: period, outlet: { ...distributorInOffice() } } as Prisma.RtmNoOrderWhereInput,
      select: { srId: true, outletId: true, orderDate: true },
    }),
  ]);

  // Who is listed: the field force (placed on a Base Point, Route or Market) in the area, and anyone with documents there.
  const basePointIds = new Set(territory.basePoints.map((n) => n.id));
  const field = new Set([...territory.basePoints, ...territory.routes, ...territory.markets].map((n) => n.id));
  const placed = territory.salesForce.filter((s) => s.nodeIds.some((id) => field.has(id)) && (!picked || s.nodeIds.includes(picked)));
  const ids = [...new Set([...placed.map((s) => s.id), ...orders.map((o) => o.srId!), ...noOrders.map((n) => n.srId!)])];

  const bounds = { gte: new Date(`${f.from}T00:00:00.000+06:00`), lt: new Date(new Date(`${f.to}T00:00:00.000+06:00`).getTime() + 86_400_000) };
  // With no one to list these match nothing (`in: []`).
  const [employees, calendar, visits, deliveries, returns, collections] = await Promise.all([
    db().employee.findMany({ where: { id: { in: ids } }, select: { id: true, employeeCode: true, name: true, designation: true } }),
    db().rtmSrCalendarDay.findMany({ where: { employeeId: { in: ids }, day: period }, select: { employeeId: true, day: true, dayType: true, routeNodeId: true } }),
    db().rtmVisit.findMany({ where: { employeeId: { in: ids }, visitedAt: bounds }, orderBy: { visitedAt: "asc" }, select: { employeeId: true, kind: true, outletId: true, visitedAt: true } }),
    db().rtmDelivery.findMany({ where: { srId: { in: ids }, businessUnitId: { in: units }, ...distributorInOffice(), status: { not: "CANCELLED" }, deliveryDate: period }, select: { srId: true, total: true } }),
    db().rtmReturn.findMany({ where: { delivery: { srId: { in: ids } }, businessUnitId: { in: units }, ...distributorInOffice(), status: "COMPLETED", returnDate: period }, select: { total: true, delivery: { select: { srId: true } } } }),
    db().rtmCollection.findMany({ where: { srId: { in: ids }, businessUnitId: { in: units }, ...distributorInOffice(), status: { not: "CANCELLED" }, collectionDate: period }, select: { srId: true, amount: true } }),
  ]);

  const nodes = new Map(territory.layers.flatMap((l) => l.nodes.map((n) => [n.id, n] as const)));
  /** Active, approved outlets on these nodes or under them. */
  const outletsUnder = (nodeIds: string[]) => {
    const all = [...nodes.values()].filter((n) => nodeIds.some((id) => n.path.includes(id))).map((n) => n.id);
    return db().rtmOutlet.count({ where: { businessUnitId: { in: units }, isActive: true, approvalStatus: "APPROVED", ...distributorInOffice(), areas: { some: { nodeId: { in: all.length ? all : nodeIds } } } } });
  };

  /** The counts every report shows, per employee. */
  const counts = (e: (typeof employees)[number]): Counts & { ordered: Set<string>; active: Set<string> } => {
    const mine = orders.filter((o) => o.srId === e.id);
    const calls = (rows: { outletId: string; orderDate: Date }[]) => new Set(rows.map((r) => `${fromDbDate(r.orderDate)}:${r.outletId}`));
    const productive = calls(mine);
    const myNoOrders = noOrders.filter((n) => n.srId === e.id);
    const noOrder = calls(myNoOrders);
    const myVisits = visits.filter((v) => v.employeeId === e.id);
    const visited = new Set([...productive, ...noOrder, ...myVisits.flatMap((v) => (v.kind === "VISIT" && v.outletId ? [`${dhakaDate(v.visitedAt)}:${v.outletId}`] : []))]);
    const paidLines = mine.flatMap((o) => o.lines.filter((l) => !l.isFree));
    const basePoint = territory.salesForce.find((s) => s.id === e.id)?.nodeIds.find((id) => basePointIds.has(id));
    // Days they worked: a check-in, an order or a "No Order".
    const active = new Set([...myVisits.filter((v) => v.kind === "CHECK_IN").map((v) => dhakaDate(v.visitedAt)), ...mine.map((o) => fromDbDate(o.orderDate)), ...myNoOrders.map((n) => fromDbDate(n.orderDate))]);
    return {
      srId: e.id,
      enrollNo: e.employeeCode,
      name: e.name,
      designation: e.designation,
      basePoint: basePoint ? (nodes.get(basePoint)?.name ?? null) : null,
      visited: visited.size,
      productive: productive.size,
      noOrder: noOrder.size,
      strikeRate: visited.size ? r2((productive.size / visited.size) * 100) : null,
      lpc: mine.length ? r2(paidLines.length / mine.length) : null,
      orders: mine.length,
      orderQty: r3(paidLines.reduce((t, l) => t + num(l.qty), 0)),
      orderValue: r2(mine.reduce((t, o) => t + num(o.total), 0)),
      deliveryValue: r2(deliveries.filter((d) => d.srId === e.id).reduce((t, d) => t + num(d.total), 0)),
      collection: r2(collections.filter((c) => c.srId === e.id).reduce((t, c) => t + num(c.amount), 0)),
      ordered: new Set(mine.map((o) => o.outletId)),
      active,
    };
  };

  return { units, territory, nodes, employees, calendar, visits, returns, counts, outletsUnder };
}

export async function srPerformanceReport(actor: Actor, raw: unknown): Promise<SrPerformanceRow[]> {
  const f = dailySchema.parse(raw);
  const g = await gather(actor, { ...f, from: f.date, to: f.date });
  const calOf = new Map(g.calendar.map((c) => [c.employeeId, c]));
  const routes = [...new Set(g.calendar.flatMap((c) => (c.routeNodeId ? [c.routeNodeId] : [])))];
  const routeOutlets = new Map(await Promise.all(routes.map(async (id) => [id, await g.outletsUnder([id])] as const)));

  return g.employees
    .map<SrPerformanceRow>((e) => {
      const { ordered: _o, active: _a, ...c } = g.counts(e);
      const mine = g.visits.filter((v) => v.employeeId === e.id);
      const checkIn = mine.find((v) => v.kind === "CHECK_IN");
      const checkOut = [...mine].reverse().find((v) => v.kind === "CHECK_OUT");
      const cal = calOf.get(e.id);
      return {
        ...c,
        route: cal?.routeNodeId ? (g.nodes.get(cal.routeNodeId)?.name ?? null) : null,
        dayType: cal?.dayType ?? null,
        checkIn: checkIn ? dhakaTime(checkIn.visitedAt) : null,
        checkOut: checkOut ? dhakaTime(checkOut.visitedAt) : null,
        totalOutlets: cal?.routeNodeId ? (routeOutlets.get(cal.routeNodeId) ?? 0) : null,
      };
    })
    .sort((a, b) => b.orderValue - a.orderValue || a.name.localeCompare(b.name));
}

export async function srMonthlyReport(actor: Actor, raw: unknown): Promise<{ rows: SrMonthlyRow[]; months: string[] }> {
  const f = monthlySchema.parse(raw);
  const days = daysOf(f.from, f.to);
  if (days.length > 366) throw badRequest("Pick at most one year.");
  const months = [...new Set(days.map((d) => d.slice(0, 7)))];
  const g = await gather(actor, f);
  const ids = g.employees.map((e) => e.id);
  const [targets, offDays] = await Promise.all([
    ids.length
      ? db().rtmTarget.groupBy({ by: ["employeeId"], where: { businessUnitId: { in: g.units }, employeeId: { in: ids }, distributorId: null, routeNodeId: null, itemId: null, month: { in: months } }, _sum: { targetValue: true } })
      : Promise.resolve([]),
    db().rtmCalendarDay.findMany({ where: { businessUnitId: { in: g.units }, isOffDay: true, day: { gte: toDbDate(f.from), lte: toDbDate(f.to) } }, select: { day: true } }),
  ]);
  const targetOf = new Map(targets.map((t) => [t.employeeId!, num(t._sum.targetValue)]));
  const unitWorking = days.length - new Set(offDays.map((d) => fromDbDate(d.day))).size;
  const routeIds = new Set(g.territory.routes.map((r) => r.id));
  const marketIds = new Set(g.territory.markets.map((m) => m.id));

  const rows = await Promise.all(
    g.employees.map(async (e): Promise<SrMonthlyRow> => {
      const { ordered, active, ...c } = g.counts(e);
      const mine = g.calendar.filter((d) => d.employeeId === e.id);
      // Their routes and markets in Sales Setup (an SR on a Base Point covers all its routes).
      const placedOn = (g.territory.salesForce.find((s) => s.id === e.id)?.nodeIds ?? []).filter((id) => routeIds.has(id) || marketIds.has(id));
      const returns = r2(g.returns.filter((r) => r.delivery?.srId === e.id).reduce((t, r) => t + num(r.total), 0));
      const netSales = r2(c.deliveryValue - returns);
      const target = r2(targetOf.get(e.id) ?? 0);
      return {
        ...c,
        workingDays: mine.length ? mine.filter((d) => d.dayType === "WORKING").length : unitWorking,
        attendedDays: active.size,
        totalOutlets: placedOn.length ? await g.outletsUnder(placedOn) : 0,
        outletsOrdered: ordered.size,
        returns,
        netSales,
        target,
        achievement: target > 0 ? r2((netSales / target) * 100) : null,
      };
    }),
  );
  return { rows: rows.sort((a, b) => b.netSales - a.netSales || a.name.localeCompare(b.name)), months };
}
