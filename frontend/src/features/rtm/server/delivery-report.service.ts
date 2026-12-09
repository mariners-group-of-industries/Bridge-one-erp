import { z } from "zod";
import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { DATE, distributorInOffice, num, r2, r3, toDbDate, unitIds } from "./common";
import { areaUnder } from "./retail-order.service";
import { outletInScope } from "./sr-scope";

/**
 * Delivery Report (as on Managerium's RTM Sales Reports): the retail orders of a period,
 * newest first, with what was ordered and what has been delivered against each.
 * Area (National › … › Market) and Sales Force are optional; a signed-in SR sees only
 * orders of outlets in their own Base Points.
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
    srId: optUuid,
  })
  .refine((f) => f.from <= f.to, { message: "To Date must be on or after From Date.", path: ["to"] });

export interface DeliveryReportRow {
  orderId: string;
  /** The sales force's employee code (Enroll No). */
  enrollNo: string | null;
  salesForce: string | null;
  orderNo: string;
  date: string;
  outletCode: string;
  retailerName: string;
  retailContact: string | null;
  distributor: string;
  status: string;
  orderQty: number;
  orderValue: number;
  deliveryQty: number;
  deliveryValue: number;
  deliveries: { number: string; date: string; total: number }[];
  lines: { itemCode: string; itemName: string; uom: string; qty: number; deliveredQty: number; rate: number; amount: number; isFree: boolean }[];
}

export async function deliveryReport(actor: Actor, raw: unknown): Promise<DeliveryReportRow[]> {
  const f = reportSchema.parse(raw);
  const days = (Date.parse(f.to) - Date.parse(f.from)) / 86_400_000;
  if (days > 366) throw badRequest("Pick at most one year.");
  const area = f.marketId || f.routeId || f.basePointId || f.aboveId ? (await areaUnder(actor, f)).under : undefined;

  const orders = await db().rtmOrder.findMany({
    where: {
      businessUnitId: { in: await unitIds(actor) },
      orderDate: { gte: toDbDate(f.from), lte: toDbDate(f.to) },
      status: { not: "CANCELLED" },
      ...(f.srId ? { srId: f.srId } : {}),
      ...distributorInOffice(),
      AND: [area ? { outlet: { areas: { some: { nodeId: { in: area } } } } } : {}, await outletInScope(actor)],
    },
    select: {
      id: true, number: true, orderDate: true, total: true, status: true,
      sr: { select: { employeeCode: true, name: true } },
      outlet: { select: { code: true, name: true, phone: true } },
      distributor: { select: { name: true } },
      lines: { orderBy: { lineNo: "asc" }, select: { qty: true, deliveredQty: true, rate: true, amount: true, isFree: true, item: { select: { code: true, name: true, uom: true } } } },
      deliveries: {
        where: { status: { not: "CANCELLED" } },
        orderBy: { deliveryDate: "asc" },
        select: { number: true, deliveryDate: true, total: true, lines: { select: { qty: true } } },
      },
    },
    orderBy: [{ orderDate: "desc" }, { createdAt: "desc" }],
    take: 5000,
  });

  const day = (d: Date) => d.toISOString().slice(0, 10);
  return orders.map((o) => ({
    orderId: o.id,
    enrollNo: o.sr?.employeeCode ?? null,
    salesForce: o.sr?.name ?? null,
    orderNo: o.number,
    date: day(o.orderDate),
    outletCode: o.outlet.code,
    retailerName: o.outlet.name,
    retailContact: o.outlet.phone,
    distributor: o.distributor.name,
    status: o.status,
    orderQty: r3(o.lines.reduce((t, l) => t + num(l.qty), 0)),
    orderValue: r2(num(o.total)),
    deliveryQty: r3(o.deliveries.reduce((t, d) => t + d.lines.reduce((s, l) => s + num(l.qty), 0), 0)),
    deliveryValue: r2(o.deliveries.reduce((t, d) => t + num(d.total), 0)),
    deliveries: o.deliveries.map((d) => ({ number: d.number, date: day(d.deliveryDate), total: r2(num(d.total)) })),
    lines: o.lines.map((l) => ({ itemCode: l.item.code, itemName: l.item.name, uom: l.item.uom, qty: r3(num(l.qty)), deliveredQty: r3(num(l.deliveredQty)), rate: r2(num(l.rate)), amount: r2(num(l.amount)), isFree: l.isFree })),
  }));
}
