import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { DATE, DISTRIBUTOR, dateRange, fromDbDate, inOffice, num, r2, selectedOffice, unitIds } from "./common";
import { daysOf } from "./date-wise-sales.service";
import { areaUnder } from "./retail-order.service";
import { outletInScope } from "./sr-scope";

/**
 * Channel Wise Order Vs Delivery Report (as on Managerium's RTM Sales Reports): per
 * distributor of the office, and under it per outlet channel (Distribution Channel of the
 * outlet), the retail orders and IMS against the distributor's target:
 *
 *  - Period (From – To): Target Value (Distributor Wise Value targets, Target Setup, of the
 *    months the period touches), Order Value, %(Ord/Tgt), IMS Value (deliveries to outlets −
 *    posted returns, after discounts), %(IMS/Tgt).
 *  - On To Date: that day's Order Value and IMS Value.
 *
 * Targets are per distributor, so channel rows have none. Area (National › … › Market) is
 * optional: it keeps the distributors serving it and narrows orders and IMS to its outlets.
 * A signed-in SR sees only their own Base Points.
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

export interface ChannelFigures {
  order: number;
  ims: number;
  dayOrder: number;
  dayIms: number;
}
export interface ChannelOrderDeliveryRow extends ChannelFigures {
  distributorId: string;
  code: string;
  name: string;
  target: number;
  /** Order ÷ Target × 100; null without a target. */
  orderPct: number | null;
  /** IMS ÷ Target × 100; null without a target. */
  imsPct: number | null;
  channels: ({ channelId: string; channel: string } & ChannelFigures)[];
}

const pct = (part: number, whole: number) => (whole > 0 ? r2((part / whole) * 100) : null);
const NO_CHANNEL = "none";

export async function channelOrderDeliveryReport(actor: Actor, raw: unknown): Promise<ChannelOrderDeliveryRow[]> {
  const f = reportSchema.parse(raw);
  if (!selectedOffice()) throw badRequest("Select the office.");
  const days = daysOf(f.from, f.to);
  if (days.length > 366) throw badRequest("Pick at most one year.");
  const units = await unitIds(actor);
  const picked = f.marketId || f.routeId || f.basePointId || f.aboveId;
  const under = picked ? (await areaUnder(actor, f)).under : undefined;
  const months = [...new Set(days.map((d) => d.slice(0, 7)))];

  const distributors = await db().customer.findMany({
    where: {
      AND: [
        DISTRIBUTOR,
        { businessUnitId: { in: units }, ...inOffice() },
        ...(under ? [{ OR: [{ basePointId: { in: under } }, { rtmOutlets: { some: { areas: { some: { nodeId: { in: under } } } } } }] }] : []),
      ],
    },
    select: { id: true, code: true, name: true },
    orderBy: { name: "asc" },
  });
  if (!distributors.length) return [];
  const ids = distributors.map((d) => d.id);
  const where = { businessUnitId: { in: units }, distributorId: { in: ids }, AND: [under ? { outlet: { areas: { some: { nodeId: { in: under } } } } } : {}, await outletInScope(actor)] };
  const period = dateRange(f.from, f.to);
  const outlet = { select: { channelId: true, channel: { select: { name: true } } } };

  const [targets, orders, deliveries, returns] = await Promise.all([
    db().rtmTarget.groupBy({ by: ["distributorId"], where: { businessUnitId: { in: units }, distributorId: { in: ids }, employeeId: null, routeNodeId: null, itemId: null, month: { in: months } }, _sum: { targetValue: true } }),
    db().rtmOrder.findMany({ where: { ...where, status: { not: "CANCELLED" }, orderDate: period } as Prisma.RtmOrderWhereInput, select: { distributorId: true, orderDate: true, total: true, outlet } }),
    db().rtmDelivery.findMany({ where: { ...where, status: { not: "CANCELLED" }, deliveryDate: period } as Prisma.RtmDeliveryWhereInput, select: { distributorId: true, deliveryDate: true, total: true, outlet } }),
    db().rtmReturn.findMany({ where: { ...where, status: "COMPLETED", returnDate: period } as Prisma.RtmReturnWhereInput, select: { distributorId: true, returnDate: true, total: true, outlet } }),
  ]);

  type Acc = ChannelFigures & { channel: string };
  const byDistributor = new Map<string, Map<string, Acc>>();
  const add = (distributorId: string, o: { channelId: string | null; channel: { name: string } | null }, day: Date, k: "order" | "ims", amount: number) => {
    const channels = byDistributor.get(distributorId) ?? byDistributor.set(distributorId, new Map()).get(distributorId)!;
    const key = o.channelId ?? NO_CHANNEL;
    const acc = channels.get(key) ?? channels.set(key, { channel: o.channel?.name ?? "No channel", order: 0, ims: 0, dayOrder: 0, dayIms: 0 }).get(key)!;
    acc[k] += amount;
    if (fromDbDate(day) === f.to) acc[k === "order" ? "dayOrder" : "dayIms"] += amount;
  };
  for (const o of orders) add(o.distributorId, o.outlet, o.orderDate, "order", num(o.total));
  for (const d of deliveries) add(d.distributorId, d.outlet, d.deliveryDate, "ims", num(d.total));
  for (const r of returns) add(r.distributorId, r.outlet, r.returnDate, "ims", -num(r.total));

  const target = new Map(targets.map((t) => [t.distributorId!, num(t._sum.targetValue)]));
  return distributors.map((d) => {
    const channels = [...(byDistributor.get(d.id) ?? new Map<string, Acc>())]
      .map(([channelId, c]) => ({ channelId, channel: c.channel, order: r2(c.order), ims: r2(c.ims), dayOrder: r2(c.dayOrder), dayIms: r2(c.dayIms) }))
      .sort((a, b) => a.channel.localeCompare(b.channel));
    const sum = (k: keyof ChannelFigures) => r2(channels.reduce((t, c) => t + c[k], 0));
    const t = r2(target.get(d.id) ?? 0);
    const order = sum("order");
    const ims = sum("ims");
    return { distributorId: d.id, code: d.code, name: d.name, target: t, order, orderPct: pct(order, t), ims, imsPct: pct(ims, t), dayOrder: sum("dayOrder"), dayIms: sum("dayIms"), channels };
  });
}
