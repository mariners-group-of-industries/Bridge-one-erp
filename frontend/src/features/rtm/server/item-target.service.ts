import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { DATE, DISTRIBUTOR, dateRange, distributorInOffice, fromDbDate, inOffice, num, r2, r3, selectedOffice, today, unitIds } from "./common";
import { daysOf } from "./date-wise-sales.service";
import { inSerialOrder } from "./item-serial-order";
import { areaUnder, pricedItems } from "./retail-order.service";
import { outletInScope } from "./sr-scope";
import { territoryFilters } from "./territory.service";

/**
 * Item Wise Target & Achievement Report (as on Managerium's RTM Sales Reports): per item,
 * the Quantity targets (Configuration › Target Setup, Target Type "Quantity") of the months
 * From – To touches against what was sold From – To.
 *
 *  - Target Basis "Employee Wise" (default): targets of the sales force working in the
 *    area, i.e. those placed on a Base Point, Route or Market of Sales Setup on or under the
 *    picked node (managers above the Base Point are left out, so nothing counts twice).
 *  - Target Basis "Distributor Wise": targets of the office's distributors serving the area
 *    (with an outlet there in Outlet Setup, or their Base Point there).
 *  - Achievement: paid quantity delivered to outlets in the area (free goods left out) less
 *    posted returns; value net of the delivery's discounts, less returns.
 *  - Target Value: Target Qty × TP (Standard Price Setup on To Date).
 *
 * The summary (Target Value, achievement, TWD, DWD, RADT) is in value, as on the Date
 * Wise Sales Report. A signed-in SR sees only their own Base Points.
 */

const opt = (v: unknown) => (v === "" || v === null ? undefined : v);
const optUuid = z.preprocess(opt, z.guid().optional());

export const TARGET_BASES = ["EMPLOYEE", "DISTRIBUTOR"] as const;

const reportSchema = z
  .object({
    from: z.string().regex(DATE, "Pick the From Date."),
    to: z.string().regex(DATE, "Pick the To Date."),
    basis: z.preprocess((v) => opt(v) ?? "EMPLOYEE", z.enum(TARGET_BASES, "Pick the target basis.")),
    aboveId: optUuid,
    basePointId: optUuid,
    routeId: optUuid,
    marketId: optUuid,
  })
  .refine((f) => f.from <= f.to, { message: "To Date must be on or after From Date.", path: ["to"] });

export interface ItemTargetRow {
  itemId: string;
  itemCode: string;
  itemName: string;
  uom: string;
  tpRate: number;
  targetQty: number;
  targetValue: number;
  achievedQty: number;
  achievedValue: number;
  /** Achieved Qty ÷ Target Qty × 100; null without a target. */
  percent: number | null;
  /** Achieved Qty − Target Qty. */
  deviationQty: number;
}

export interface ItemTargetReport {
  rows: ItemTargetRow[];
  summary: {
    target: number;
    mtd: number;
    twd: number;
    dwd: number;
    achievement: number | null;
    radt: number;
    months: string[];
    /** Sales force or distributors whose targets count. */
    assignees: number;
    basis: (typeof TARGET_BASES)[number];
  };
}

export async function itemTargetReport(actor: Actor, raw: unknown): Promise<ItemTargetReport> {
  const f = reportSchema.parse(raw);
  if (!selectedOffice()) throw badRequest("Select the office.");
  const days = daysOf(f.from, f.to);
  if (days.length > 366) throw badRequest("Pick at most one year.");
  const units = await unitIds(actor);
  const picked = f.marketId || f.routeId || f.basePointId || f.aboveId;
  const under = picked ? (await areaUnder(actor, f)).under : undefined;
  const months = [...new Set(days.map((d) => d.slice(0, 7)))];
  const period = dateRange(f.from, f.to);

  // Whose targets count.
  let assignees: string[];
  if (f.basis === "EMPLOYEE") {
    const territory = await territoryFilters(actor);
    const field = new Set([...territory.basePoints, ...territory.routes, ...territory.markets].map((n) => n.id));
    assignees = territory.salesForce.filter((s) => s.nodeIds.some((id) => field.has(id)) && (!picked || s.nodeIds.includes(picked))).map((s) => s.id);
  } else {
    const distributors = await db().customer.findMany({
      where: {
        AND: [
          DISTRIBUTOR,
          { businessUnitId: { in: units }, ...inOffice() },
          ...(under ? [{ OR: [{ basePointId: { in: under } }, { rtmOutlets: { some: { areas: { some: { nodeId: { in: under } } } } } }] }] : []),
        ],
      },
      select: { id: true },
    });
    assignees = distributors.map((d) => d.id);
  }

  const docWhere = {
    businessUnitId: { in: units },
    ...distributorInOffice(),
    AND: [under ? { outlet: { areas: { some: { nodeId: { in: under } } } } } : {}, await outletInScope(actor)],
  };
  const [targets, deliveries, returns, offDays, priced] = await Promise.all([
    assignees.length
      ? db().rtmTarget.groupBy({
          by: ["itemId"],
          where: { businessUnitId: { in: units }, month: { in: months }, itemId: { not: null }, targetQty: { not: null }, ...(f.basis === "EMPLOYEE" ? { employeeId: { in: assignees }, distributorId: null } : { distributorId: { in: assignees }, employeeId: null }), routeNodeId: null },
          _sum: { targetQty: true },
        })
      : Promise.resolve([]),
    db().rtmDelivery.findMany({
      where: { ...docWhere, status: { not: "CANCELLED" }, deliveryDate: period } as Prisma.RtmDeliveryWhereInput,
      select: { subtotal: true, total: true, lines: { select: { itemId: true, qty: true, rate: true, amount: true } } },
    }),
    db().rtmReturn.findMany({
      where: { ...docWhere, status: "COMPLETED", returnDate: period } as Prisma.RtmReturnWhereInput,
      select: { lines: { select: { itemId: true, qty: true, amount: true } } },
    }),
    db().rtmCalendarDay.findMany({ where: { businessUnitId: { in: units }, isOffDay: true, day: period }, select: { day: true } }),
    pricedItems(db(), units, f.to),
  ]);

  const target = new Map(targets.map((t) => [t.itemId!, num(t._sum.targetQty)]));
  const qty = new Map<string, number>();
  const value = new Map<string, number>();
  const add = (itemId: string, q: number, v: number) => {
    qty.set(itemId, (qty.get(itemId) ?? 0) + q);
    value.set(itemId, (value.get(itemId) ?? 0) + v);
  };
  // Delivery lines are at the list rate; the delivery's discounts are spread over its lines by value.
  for (const d of deliveries)
    for (const l of d.lines) {
      if (num(l.rate) <= 0) continue; // free goods
      add(l.itemId, num(l.qty), num(d.subtotal) > 0 ? (num(l.amount) * num(d.total)) / num(d.subtotal) : num(l.amount));
    }
  for (const r of returns) for (const l of r.lines) add(l.itemId, -num(l.qty), -num(l.amount));

  const ids = [...new Set([...target.keys(), ...qty.keys()])];
  const tp = new Map(priced.map((i) => [i.id, i.tp]));
  const items = ids.length ? await db().item.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, name: true, uom: true } }) : [];
  const rows: ItemTargetRow[] = (await inSerialOrder(items, units)).map((i) => {
    const rate = tp.get(i.id) ?? 0;
    const t = r3(target.get(i.id) ?? 0);
    const a = r3(qty.get(i.id) ?? 0);
    return {
      itemId: i.id,
      itemCode: i.code,
      itemName: i.name,
      uom: i.uom,
      tpRate: r2(rate),
      targetQty: t,
      targetValue: r2(t * rate),
      achievedQty: a,
      achievedValue: r2(value.get(i.id) ?? 0),
      percent: t > 0 ? r2((a / t) * 100) : null,
      deviationQty: r3(a - t),
    };
  });

  const targetValue = r2(rows.reduce((s, r) => s + r.targetValue, 0));
  const mtd = r2(rows.reduce((s, r) => s + r.achievedValue, 0));
  const off = new Set(offDays.map((d) => fromDbDate(d.day)));
  const working = days.filter((d) => !off.has(d));
  const twd = working.length;
  const dwd = working.filter((d) => d <= today()).length;
  const left = twd - dwd;
  return {
    rows,
    summary: {
      target: targetValue,
      mtd,
      twd,
      dwd,
      achievement: targetValue > 0 ? r2((mtd / targetValue) * 100) : null,
      radt: left > 0 && targetValue > mtd ? r2((targetValue - mtd) / left) : 0,
      months,
      assignees: assignees.length,
      basis: f.basis,
    },
  };
}
