import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { DISTRIBUTOR, distributorInOffice, fromDbDate, inOffice, num, r2, r3, selectedOffice, today, toDbDate, unitIds } from "./common";
import { daysOf } from "./date-wise-sales.service";
import { inSerialOrder } from "./item-serial-order";
import { areaUnder } from "./retail-order.service";
import { outletInScope } from "./sr-scope";
import { territoryFilters } from "./territory.service";

/**
 * Employee Target VS Achievement and Distributor Target VS Achievement (as on Managerium's
 * RTM Sales Reports): for one month, each assignee's target (Configuration › Target Setup,
 * Employee Wise or Distributor Wise) against what they achieved.
 *
 *  - Employees: the sales force placed on a Base Point, Route or Market in the area (managers
 *    above the Base Point are left out); achievement is net sales under their name
 *    (deliveries − returns of those deliveries).
 *  - Distributors: the office's distributors serving the area (Base Point there, or an outlet
 *    there); achievement is their deliveries to the area's outlets − posted returns.
 *  - Value (default): Value targets against net sales after discounts, with the month's
 *    working days (RTM Calendar Setup) and RADT: what is left per working day remaining.
 *  - Quantity Wise: Quantity targets per item against the paid quantity delivered less
 *    returns (free goods left out).
 *
 * A signed-in SR sees only their own Base Points.
 */

const opt = (v: unknown) => (v === "" || v === null ? undefined : v);
const optUuid = z.preprocess(opt, z.guid().optional());

const reportSchema = z.object({
  basis: z.enum(["EMPLOYEE", "DISTRIBUTOR"]),
  year: z.string().regex(/^\d{4}$/, "Pick the year."),
  month: z.string().regex(/^(0?[1-9]|1[0-2])$/, "Pick the month."),
  employeeId: optUuid,
  distributorId: optUuid,
  quantityWise: z.preprocess((v) => v === "true" || v === true, z.boolean()),
  aboveId: optUuid,
  basePointId: optUuid,
  routeId: optUuid,
  marketId: optUuid,
});

export interface TargetValueRow {
  id: string;
  code: string;
  name: string;
  /** Designation (employee) or Customer Group (distributor). */
  extra: string | null;
  target: number;
  achievement: number;
  percent: number | null;
  deviation: number;
  /** (Target − Achievement) ÷ working days left; 0 once met or when no day is left. */
  radt: number;
}
export interface TargetQtyRow {
  key: string;
  id: string;
  code: string;
  name: string;
  extra: string | null;
  itemCode: string;
  itemName: string;
  uom: string;
  targetQty: number;
  achievedQty: number;
  percent: number | null;
  deviationQty: number;
}
export interface TargetAchievementReport {
  month: string;
  quantityWise: boolean;
  twd: number;
  dwd: number;
  values: TargetValueRow[];
  quantities: TargetQtyRow[];
}

const pct = (part: number, whole: number) => (whole > 0 ? r2((part / whole) * 100) : null);

export async function targetAchievementReport(actor: Actor, raw: unknown): Promise<TargetAchievementReport> {
  const f = reportSchema.parse(raw);
  if (!selectedOffice()) throw badRequest("Select the office.");
  const month = `${f.year}-${f.month.padStart(2, "0")}`;
  const days = daysOf(`${month}-01`, `${month}-${String(new Date(Date.UTC(Number(f.year), Number(f.month), 0)).getUTCDate()).padStart(2, "0")}`);
  const period = { gte: toDbDate(days[0]), lte: toDbDate(days[days.length - 1]) };
  const units = await unitIds(actor);
  const picked = f.marketId || f.routeId || f.basePointId || f.aboveId;
  const under = picked ? (await areaUnder(actor, f)).under : undefined;
  const scope = await outletInScope(actor);

  // The assignees.
  let people: { id: string; code: string; name: string; extra: string | null }[];
  if (f.basis === "EMPLOYEE") {
    const territory = await territoryFilters(actor);
    const field = new Set([...territory.basePoints, ...territory.routes, ...territory.markets].map((n) => n.id));
    people = territory.salesForce
      .filter((s) => s.nodeIds.some((id) => field.has(id)) && (!picked || s.nodeIds.includes(picked)) && (!f.employeeId || s.id === f.employeeId))
      .map((s) => ({ id: s.id, code: s.code, name: s.name, extra: s.designation }));
  } else {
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
      orderBy: { name: "asc" },
    });
    people = rows.map((d) => ({ id: d.id, code: d.code, name: d.name, extra: d.customerGroup?.name ?? null }));
  }
  const ids = people.map((p) => p.id);
  const isEmployee = f.basis === "EMPLOYEE";
  const who = isEmployee ? { employeeId: { in: ids }, distributorId: null } : { distributorId: { in: ids }, employeeId: null };
  // Documents: an employee's under their name; a distributor's on the area's outlets.
  const docs = isEmployee
    ? { businessUnitId: { in: units }, srId: { in: ids }, ...distributorInOffice() }
    : { businessUnitId: { in: units }, distributorId: { in: ids }, AND: [under ? { outlet: { areas: { some: { nodeId: { in: under } } } } } : {}, scope] };
  const returnDocs = isEmployee ? { businessUnitId: { in: units }, delivery: { srId: { in: ids } }, ...distributorInOffice() } : docs;
  const ownerOf = (d: { srId?: string | null; distributorId?: string; delivery?: { srId: string | null } | null }) => (isEmployee ? (d.srId ?? d.delivery?.srId ?? null) : (d.distributorId ?? null));

  const [targets, deliveries, returns, offDays] = await Promise.all([
    db().rtmTarget.findMany({
      where: { businessUnitId: { in: units }, month, routeNodeId: null, ...who, ...(f.quantityWise ? { itemId: { not: null }, targetQty: { not: null } } : { itemId: null }) },
      select: { employeeId: true, distributorId: true, itemId: true, targetQty: true, targetValue: true },
    }),
    db().rtmDelivery.findMany({
      where: { ...docs, status: { not: "CANCELLED" }, deliveryDate: period } as Prisma.RtmDeliveryWhereInput,
      select: { srId: true, distributorId: true, subtotal: true, total: true, lines: f.quantityWise ? { select: { itemId: true, qty: true, rate: true } } : false },
    }),
    db().rtmReturn.findMany({
      where: { ...returnDocs, status: "COMPLETED", returnDate: period } as Prisma.RtmReturnWhereInput,
      select: { distributorId: true, total: true, delivery: { select: { srId: true } }, lines: f.quantityWise ? { select: { itemId: true, qty: true } } : false },
    }),
    db().rtmCalendarDay.findMany({ where: { businessUnitId: { in: units }, isOffDay: true, day: period }, select: { day: true } }),
  ]);

  const off = new Set(offDays.map((d) => fromDbDate(d.day)));
  const working = days.filter((d) => !off.has(d));
  const twd = working.length;
  const dwd = working.filter((d) => d <= today()).length;
  const targetOwner = (t: { employeeId: string | null; distributorId: string | null }) => (isEmployee ? t.employeeId : t.distributorId)!;

  if (!f.quantityWise) {
    const target = new Map<string, number>();
    for (const t of targets) target.set(targetOwner(t), (target.get(targetOwner(t)) ?? 0) + num(t.targetValue));
    const achieved = new Map<string, number>();
    for (const d of deliveries) {
      const o = ownerOf(d);
      if (o) achieved.set(o, (achieved.get(o) ?? 0) + num(d.total));
    }
    for (const r of returns) {
      const o = ownerOf(r);
      if (o) achieved.set(o, (achieved.get(o) ?? 0) - num(r.total));
    }
    const left = twd - dwd;
    const values = people
      .map((p) => {
        const t = r2(target.get(p.id) ?? 0);
        const a = r2(achieved.get(p.id) ?? 0);
        return { ...p, target: t, achievement: a, percent: pct(a, t), deviation: r2(a - t), radt: left > 0 && t > a ? r2((t - a) / left) : 0 };
      })
      .sort((x, y) => (y.percent ?? -1) - (x.percent ?? -1) || x.name.localeCompare(y.name));
    return { month, quantityWise: false, twd, dwd, values, quantities: [] };
  }

  // Quantity Wise: per assignee and item.
  const key = (o: string, i: string) => `${o}:${i}`;
  const target = new Map<string, number>();
  for (const t of targets) target.set(key(targetOwner(t), t.itemId!), (target.get(key(targetOwner(t), t.itemId!)) ?? 0) + num(t.targetQty));
  const achieved = new Map<string, number>();
  for (const d of deliveries) {
    const o = ownerOf(d);
    if (o) for (const l of (d as { lines?: { itemId: string; qty: unknown; rate: unknown }[] }).lines ?? []) if (num(l.rate) > 0) achieved.set(key(o, l.itemId), (achieved.get(key(o, l.itemId)) ?? 0) + num(l.qty));
  }
  for (const r of returns) {
    const o = ownerOf(r);
    if (o) for (const l of (r as { lines?: { itemId: string; qty: unknown }[] }).lines ?? []) achieved.set(key(o, l.itemId), (achieved.get(key(o, l.itemId)) ?? 0) - num(l.qty));
  }
  const keys = [...new Set([...target.keys(), ...achieved.keys()])];
  const itemIds = [...new Set(keys.map((k) => k.split(":")[1]))];
  const items = itemIds.length ? await inSerialOrder(await db().item.findMany({ where: { id: { in: itemIds } }, select: { id: true, code: true, name: true, uom: true } }), units) : [];
  const quantities: TargetQtyRow[] = people.flatMap((p) =>
    items.flatMap((i) => {
      const k = key(p.id, i.id);
      if (!target.has(k) && !achieved.has(k)) return [];
      const t = r3(target.get(k) ?? 0);
      const a = r3(achieved.get(k) ?? 0);
      return [{ key: k, id: p.id, code: p.code, name: p.name, extra: p.extra, itemCode: i.code, itemName: i.name, uom: i.uom, targetQty: t, achievedQty: a, percent: pct(a, t), deviationQty: r3(a - t) }];
    }),
  );
  return { month, quantityWise: true, twd, dwd, values: [], quantities };
}
