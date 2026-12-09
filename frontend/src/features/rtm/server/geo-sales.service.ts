import { z } from "zod";
import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { DATE, distributorInOffice, num, r2, r3, toDbDate, unitIds } from "./common";
import { dhakaDayBounds } from "./field-day.service";
import { areaUnder, retailOrderSheet } from "./retail-order.service";
import { outletInScope, outletsInScope } from "./sr-scope";

/**
 * GEO Sales Report (as on Managerium's RTM Sales Reports): the retail orders of one
 * market (Base Point › Route › Market, optionally one outlet) on an Order Date, in the
 * order they were taken, with where each was taken and how far / how long from the
 * same sales force's previous order that day.
 *
 * Where an order was taken: the sales force's GPS visit at that outlet that day closest
 * in time to the order; without one, the outlet's location in Outlet Setup. Distance
 * (Km) is the straight-line distance from the previous order's place (both must be known).
 * A signed-in SR only sees outlets of their own Base Points.
 */

const optUuid = z.preprocess((v) => (v === "" || v === null ? undefined : v), z.guid().optional());
const need = (what: string) => z.preprocess((v) => (v === "" || v === null ? undefined : v), z.guid(`Select the ${what}.`));

const areaSchema = z.object({ basePointId: need("base point"), routeId: need("route"), marketId: need("market") });
const reportSchema = areaSchema.extend({ outletId: optUuid, date: z.string().regex(DATE, "Pick the Order Date.") });

/** Great-circle distance in km. */
const haversineKm = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
};

/** Outlets of the picked market (Outlet Setup area) the user can see. */
async function marketOutlets(actor: Actor, f: z.infer<typeof areaSchema>) {
  const { under } = await areaUnder(actor, f);
  return db().rtmOutlet.findMany({
    where: { businessUnitId: { in: await unitIds(actor) }, areas: { some: { nodeId: { in: under } } }, ...distributorInOffice(), ...(await outletsInScope(actor)) },
    select: { id: true, code: true, name: true, phone: true },
    orderBy: { name: "asc" },
  });
}

/** The Outlet filter: outlets of the picked market. */
export async function geoSalesOutlets(actor: Actor, raw: unknown) {
  return marketOutlets(actor, areaSchema.parse(raw));
}

export interface OutletReportRow {
  outletId: string;
  outletCode: string;
  outletName: string;
  ownerName: string | null;
  phone: string | null;
  address: string | null;
  distributor: string;
  salesForce: string | null;
  /** First GPS visit at the outlet that day (ISO), by anyone. */
  visitedAt: string | null;
  /** ORDERED, NO_ORDER (with the reason) or PENDING (neither yet). */
  status: "ORDERED" | "NO_ORDER" | "PENDING";
  orderNumber: string | null;
  qty: number;
  amount: number;
  noOrderReason: string | null;
}

/**
 * Outlet Report (as on Managerium's RTM Sales Reports): every active outlet of the
 * picked market (or the one outlet) with what happened there on the Order Date:
 * ordered (order no, qty, amount), No Order (with the reason) or still pending.
 */
export async function outletReport(actor: Actor, raw: unknown): Promise<OutletReportRow[]> {
  const f = reportSchema.parse(raw);
  const outlets = await marketOutlets(actor, f);
  if (f.outletId && !outlets.some((o) => o.id === f.outletId)) throw badRequest("That outlet is not in the picked market.");
  const sheet = (await retailOrderSheet(actor, { date: f.date, basePointId: f.basePointId, routeId: f.routeId, marketId: f.marketId })).filter((r) => !f.outletId || r.outletId === f.outletId);
  if (!sheet.length) return [];
  const ids = sheet.map((r) => r.outletId);
  const [profiles, visits] = await Promise.all([
    db().rtmOutlet.findMany({ where: { id: { in: ids } }, select: { id: true, ownerName: true, address: true, distributor: { select: { name: true } } } }),
    db().rtmVisit.findMany({ where: { outletId: { in: ids }, kind: "VISIT", visitedAt: dhakaDayBounds(f.date) }, select: { outletId: true, visitedAt: true }, orderBy: { visitedAt: "asc" } }),
  ]);
  const profile = new Map(profiles.map((p) => [p.id, p]));
  const firstVisit = new Map<string, Date>();
  for (const v of visits) if (v.outletId && !firstVisit.has(v.outletId)) firstVisit.set(v.outletId, v.visitedAt);
  return sheet.map((r) => ({
    outletId: r.outletId,
    outletCode: r.outletCode,
    outletName: r.outletName,
    ownerName: profile.get(r.outletId)?.ownerName ?? null,
    phone: r.outletPhone,
    address: profile.get(r.outletId)?.address ?? null,
    distributor: profile.get(r.outletId)?.distributor.name ?? "",
    salesForce: r.sr ? `${r.sr} (${r.srCode})` : null,
    visitedAt: firstVisit.get(r.outletId)?.toISOString() ?? null,
    status: r.status,
    orderNumber: r.orderNumber,
    qty: r.itemQty,
    amount: r2(r.total),
    noOrderReason: r.noOrderReason,
  }));
}

export interface GeoSalesRow {
  orderId: string;
  number: string;
  date: string;
  /** When the order was taken and last changed (ISO). */
  time: string;
  updatedAt: string;
  /** Km from the previous order's place (same sales force, same day); null for the first or without a place. */
  distanceKm: number | null;
  /** Minutes since the previous order (same sales force, same day). */
  fromPrevMinutes: number | null;
  qty: number;
  amount: number;
  distributor: string;
  outletCode: string;
  outletName: string;
  salesForce: string | null;
  status: string;
  /** Where it was taken: GPS of the visit, else the outlet's location. */
  location: { latitude: number; longitude: number; source: "VISIT" | "OUTLET" } | null;
  lines: { itemCode: string; itemName: string; uom: string; qty: number; rate: number; amount: number; isFree: boolean }[];
}

export async function geoSalesReport(actor: Actor, raw: unknown): Promise<GeoSalesRow[]> {
  const f = reportSchema.parse(raw);
  const outlets = await marketOutlets(actor, f);
  if (f.outletId && !outlets.some((o) => o.id === f.outletId)) throw badRequest("That outlet is not in the picked market.");
  const ids = f.outletId ? [f.outletId] : outlets.map((o) => o.id);
  if (!ids.length) return [];
  const units = await unitIds(actor);
  const day = toDbDate(f.date);
  const live = { businessUnitId: { in: units }, orderDate: day, status: { not: "CANCELLED" as const } };

  const orders = await db().rtmOrder.findMany({
    where: { ...live, outletId: { in: ids } },
    select: {
      id: true, number: true, orderDate: true, createdAt: true, updatedAt: true, total: true, status: true, srId: true, outletId: true,
      outlet: { select: { code: true, name: true } },
      distributor: { select: { name: true } },
      sr: { select: { employeeCode: true, name: true } },
      lines: { orderBy: { lineNo: "asc" }, select: { qty: true, rate: true, amount: true, isFree: true, item: { select: { code: true, name: true, uom: true } } } },
    },
    orderBy: { createdAt: "asc" },
  });
  if (!orders.length) return [];

  // Each sales force's whole day (any market), to measure from their previous order.
  const srIds = [...new Set(orders.map((o) => o.srId).filter((id): id is string => !!id))];
  const [dayOrders, visits] = await Promise.all([
    srIds.length
      ? db().rtmOrder.findMany({
          where: { ...live, srId: { in: srIds }, ...(await outletInScope(actor)) },
          select: { id: true, srId: true, outletId: true, createdAt: true, outlet: { select: { latitude: true, longitude: true } } },
          orderBy: { createdAt: "asc" },
        })
      : Promise.resolve([]),
    srIds.length
      ? db().rtmVisit.findMany({
          where: { employeeId: { in: srIds }, kind: "VISIT", outletId: { not: null }, visitedAt: dhakaDayBounds(f.date), latitude: { not: null }, longitude: { not: null } },
          select: { employeeId: true, outletId: true, visitedAt: true, latitude: true, longitude: true },
        })
      : Promise.resolve([]),
  ]);
  const outletPlace = new Map<string, { lat: number; lng: number } | null>();
  for (const o of dayOrders) outletPlace.set(o.outletId, o.outlet.latitude !== null && o.outlet.longitude !== null ? { lat: num(o.outlet.latitude), lng: num(o.outlet.longitude) } : null);
  /** Where an order was taken: the nearest-in-time GPS visit at its outlet, else the outlet. */
  const placeOf = (o: { srId: string | null; outletId: string; createdAt: Date }) => {
    let best: (typeof visits)[number] | undefined;
    for (const v of visits) {
      if (v.employeeId !== o.srId || v.outletId !== o.outletId) continue;
      if (!best || Math.abs(v.visitedAt.getTime() - o.createdAt.getTime()) < Math.abs(best.visitedAt.getTime() - o.createdAt.getTime())) best = v;
    }
    if (best) return { lat: num(best.latitude), lng: num(best.longitude), source: "VISIT" as const };
    const at = outletPlace.get(o.outletId);
    return at ? { ...at, source: "OUTLET" as const } : null;
  };
  // The same sales force's order just before (dayOrders is in time order).
  const previous = new Map<string, (typeof dayOrders)[number]>();
  const lastOf = new Map<string, (typeof dayOrders)[number]>();
  for (const o of dayOrders) {
    const before = lastOf.get(o.srId!);
    if (before) previous.set(o.id, before);
    lastOf.set(o.srId!, o);
  }

  return orders.map((o) => {
    const here = placeOf(o);
    const prev = previous.get(o.id);
    const there = prev ? placeOf(prev) : null;
    return {
      orderId: o.id,
      number: o.number,
      date: f.date,
      time: o.createdAt.toISOString(),
      updatedAt: o.updatedAt.toISOString(),
      distanceKm: here && there ? r3(haversineKm(there, here)) : null,
      fromPrevMinutes: prev ? Math.round((o.createdAt.getTime() - prev.createdAt.getTime()) / 60_000) : null,
      qty: r3(o.lines.reduce((t, l) => t + num(l.qty), 0)),
      amount: r2(num(o.total)),
      distributor: o.distributor.name,
      outletCode: o.outlet.code,
      outletName: o.outlet.name,
      salesForce: o.sr ? `${o.sr.name} (${o.sr.employeeCode})` : null,
      status: o.status,
      location: here ? { latitude: here.lat, longitude: here.lng, source: here.source } : null,
      lines: o.lines.map((l) => ({ itemCode: l.item.code, itemName: l.item.name, uom: l.item.uom, qty: r3(num(l.qty)), rate: r2(num(l.rate)), amount: r2(num(l.amount)), isFree: l.isFree })),
    };
  });
}
