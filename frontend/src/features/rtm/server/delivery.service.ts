import { z } from "zod";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { DATE, distributorInOffice, distributorStock, r2, r3, requireOutlet, unitIds } from "./common";
import { getSettings } from "./masters.service";
import { areaUnder, outletsInArea, retailOrderForm } from "./retail-order.service";
import { listDeliveries, listOrders } from "./sales.service";

/**
 * Delivery as on Managerium: Delivery Type, Base Point › Route › Market (from Sales
 * Setup), Sales Force, Delivered By (the distributor), Status and a date range.
 * "Order Wise" lists the retail orders of the market's outlets with how much is
 * delivered; ticked orders are delivered in full with "Clear Order", one order
 * by hand with Deliver. "Direct" lists deliveries made without an order.
 */

const optUuid = z.preprocess((v) => (v === "" || v === null ? undefined : v), z.guid().optional());
export const DELIVERY_STATUSES = ["ALL", "PENDING", "APPROVED", "COMPLETED"] as const;

const sheetSchema = z
  .object({
    deliveryType: z.enum(["ORDER", "DIRECT"]).default("ORDER"),
    basePointId: optUuid,
    aboveId: optUuid,
    routeId: optUuid,
    marketId: optUuid,
    srId: optUuid,
    distributorId: optUuid,
    status: z.enum(DELIVERY_STATUSES).default("ALL"),
    from: z.string().regex(DATE, "Pick the from date."),
    to: z.string().regex(DATE, "Pick the to date."),
  })
  .refine((f) => f.from <= f.to, { message: "From date is after To date.", path: ["to"] });

export async function deliverySheet(actor: Actor, raw: unknown) {
  const f = sheetSchema.parse(raw);
  const outlets = await outletsInArea(actor, f);
  const filters = { outletIds: outlets.map((o) => o.id), from: f.from, to: f.to, distributorId: f.distributorId, srId: f.srId };
  if (f.deliveryType === "DIRECT") return { deliveryType: "DIRECT" as const, deliveries: await listDeliveries(actor, { ...filters, direct: true }), orders: [] };
  const orders = await listOrders(actor, { ...filters, ...(f.status === "ALL" ? {} : { status: f.status }) });
  return { deliveryType: "ORDER" as const, orders: orders.filter((o) => o.status !== "CANCELLED"), deliveries: [] };
}

const areaSchema = z.object({ basePointId: optUuid, routeId: optUuid, marketId: optUuid, aboveId: optUuid });

/** "Delivered By": the distributors serving the outlets of the picked area. */
export async function deliveryDistributors(actor: Actor, raw: unknown) {
  const outlets = await outletsInArea(actor, areaSchema.parse(raw));
  const byId = new Map(outlets.map((o) => [o.distributor.id, o.distributor]));
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// ── Direct delivery ──────────────────────────────────────────────────────────

const directSheetSchema = z.object({
  basePointId: optUuid,
  aboveId: optUuid,
  routeId: optUuid,
  marketId: optUuid,
  srId: optUuid,
  distributorId: optUuid,
  date: z.string().regex(DATE, "Pick a date."),
});

/**
 * Direct Delivery (spot / van sale, no order): the approved outlets of the picked
 * market served by the distributor, with what each got delivered directly that day.
 * "+" opens Create Direct Delivery for an outlet.
 */
export async function directDeliverySheet(actor: Actor, raw: unknown) {
  const f = directSheetSchema.parse(raw);
  const { territory, under } = await areaUnder(actor, f);
  const outlets = await db().rtmOutlet.findMany({
    where: {
      businessUnitId: { in: await unitIds(actor) },
      isActive: true,
      approvalStatus: "APPROVED",
      areas: { some: { nodeId: { in: under } } },
      ...(f.distributorId ? { distributorId: f.distributorId } : {}),
      ...distributorInOffice(),
    },
    select: { id: true, code: true, name: true, phone: true, areas: { orderBy: { lineNo: "asc" }, select: { nodeId: true } } },
    orderBy: { name: "asc" },
    take: 3000,
  });
  const deliveries = await listDeliveries(actor, { outletIds: outlets.map((o) => o.id), from: f.date, to: f.date, direct: true });
  const byOutlet = new Map<string, typeof deliveries>();
  for (const d of deliveries) if (d.status !== "CANCELLED") byOutlet.set(d.outletId, [...(byOutlet.get(d.outletId) ?? []), d]);
  const rows = outlets.map((o) => {
    const main = o.areas.find((a) => under.includes(a.nodeId))?.nodeId ?? o.areas[0]?.nodeId;
    const covering = main ? territory.salesForce.filter((s) => s.nodeIds.includes(main)) : [];
    const done = byOutlet.get(o.id) ?? [];
    const last = done.at(0);
    const sr = last?.srId ? { id: last.srId, name: last.sr ?? "", code: last.srCode ?? "" } : covering.length === 1 ? { id: covering[0].id, name: covering[0].name, code: covering[0].code } : null;
    return {
      outletId: o.id,
      outletCode: o.code,
      outletName: o.name,
      outletPhone: o.phone,
      date: f.date,
      srId: sr?.id ?? null,
      sr: sr?.name ?? null,
      srCode: sr?.code ?? null,
      srIds: [...new Set([...done.flatMap((d) => (d.srId ? [d.srId] : [])), ...covering.map((s) => s.id)])],
      status: done.length ? ("DELIVERED" as const) : ("PENDING" as const),
      deliveries: done,
      qty: r3(done.reduce((t, d) => t + d.lines.reduce((s, l) => s + l.qty, 0), 0)),
      total: r2(done.reduce((t, d) => t + d.total, 0)),
    };
  });
  return f.srId ? rows.filter((r) => r.srIds.includes(f.srId!)) : rows;
}

/** Create Direct Delivery: the Create Retail Order form plus the distributor's stock per item. */
export async function directDeliveryForm(actor: Actor, raw: unknown) {
  const form = await retailOrderForm(actor, raw);
  const outlet = await requireOutlet(actor, form.outlet.id);
  const [stock, settings] = await Promise.all([distributorStock(db(), outlet.distributorId, form.items.map((i) => i.id)), getSettings(outlet.businessUnitId)]);
  return { ...form, existingOrder: null, noOrder: null, allowed: settings.allowDirectDelivery === "true", items: form.items.map((i) => ({ ...i, stock: stock.get(i.id) ?? 0 })) };
}
