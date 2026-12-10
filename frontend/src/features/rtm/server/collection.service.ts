import { z } from "zod";
import { badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { DATE, distributorInOffice, num, r2, toDbDate, unitIds } from "./common";
import { outletInScope } from "./sr-scope";
import { areaUnder } from "./retail-order.service";
import { outletBalances } from "./sales.service";

/**
 * Retail Collection as on Managerium: Base Point › Route › Market (Sales Setup),
 * Sales Force, Outlet and a date. One row per outlet of the market that had a
 * delivery or a collection that day, or still owes money:
 *
 * - Delivered Amount: deliveries to the outlet that day (after offer discounts).
 * - Collection Amount: money collected from it that day.
 * - Rest Amount: what is left of that day's deliveries (never more than it owes).
 * - Total Due: everything the outlet owes now (all deliveries − collections − returns);
 *   the most that can be collected.
 */

const optUuid = z.preprocess((v) => (v === "" || v === null ? undefined : v), z.guid().optional());
const areaSchema = z.object({ basePointId: optUuid, routeId: optUuid, marketId: optUuid, aboveId: optUuid });
const sheetSchema = areaSchema.extend({ srId: optUuid, outletId: optUuid, date: z.string().regex(DATE, "Pick a date.") });

/** Outlets of the picked area with the sales force covering each (by their main area). */
async function areaOutlets(actor: Actor, f: z.infer<typeof areaSchema>) {
  const { territory, under } = await areaUnder(actor, f);
  const outlets = await db().rtmOutlet.findMany({
    where: { businessUnitId: { in: await unitIds(actor) }, areas: { some: { nodeId: { in: under } } }, ...distributorInOffice() },
    select: { id: true, code: true, name: true, phone: true, isActive: true, distributor: { select: { name: true } }, areas: { orderBy: { lineNo: "asc" }, select: { nodeId: true } } },
    orderBy: { name: "asc" },
  });
  return outlets.map((o) => {
    const main = o.areas.find((a) => under.includes(a.nodeId))?.nodeId ?? o.areas[0]?.nodeId;
    return { ...o, covering: main ? territory.salesForce.filter((s) => s.nodeIds.includes(main)) : [] };
  });
}

/** The Outlet filter: outlets of the picked base point / route / market. */
export async function collectionOutlets(actor: Actor, raw: unknown) {
  const outlets = await areaOutlets(actor, areaSchema.parse(raw));
  return outlets.map((o) => ({ id: o.id, code: o.code, name: o.name }));
}

export async function collectionSheet(actor: Actor, raw: unknown) {
  const f = sheetSchema.parse(raw);
  const outlets = (await areaOutlets(actor, f)).filter((o) => !f.outletId || o.id === f.outletId);
  const ids = outlets.map((o) => o.id);
  if (!ids.length) return [];
  const day = toDbDate(f.date);
  const live = { outletId: { in: ids }, status: { not: "CANCELLED" as const } };
  const [deliveries, collections, due] = await Promise.all([
    db().rtmDelivery.findMany({ where: { ...live, deliveryDate: day }, select: { outletId: true, total: true, srId: true, sr: { select: { name: true, employeeCode: true } } }, orderBy: { createdAt: "asc" } }),
    db().rtmCollection.findMany({ where: { ...live, collectionDate: day }, select: { outletId: true, amount: true, srId: true, sr: { select: { name: true, employeeCode: true } } }, orderBy: { createdAt: "asc" } }),
    outletBalances(db(), ids),
  ]);
  type Sr = { id: string; name: string; code: string };
  const byOutlet = new Map<string, { delivered: number; collected: number; count: number; sr: Sr | null }>();
  const at = (id: string) => byOutlet.get(id) ?? byOutlet.set(id, { delivered: 0, collected: 0, count: 0, sr: null }).get(id)!;
  for (const d of deliveries) {
    const r = at(d.outletId);
    r.delivered += num(d.total);
    if (d.srId && d.sr) r.sr = { id: d.srId, name: d.sr.name, code: d.sr.employeeCode };
  }
  for (const c of collections) {
    const r = at(c.outletId);
    r.collected += num(c.amount);
    r.count += 1;
    if (!r.sr && c.srId && c.sr) r.sr = { id: c.srId, name: c.sr.name, code: c.sr.employeeCode };
  }
  return outlets
    .map((o) => {
      const r = byOutlet.get(o.id);
      const owed = r2(Math.max(0, due.get(o.id) ?? 0));
      const delivered = r2(r?.delivered ?? 0);
      const collected = r2(r?.collected ?? 0);
      const sr = r?.sr ?? (o.covering.length === 1 ? { id: o.covering[0].id, name: o.covering[0].name, code: o.covering[0].code } : null);
      return {
        outletId: o.id,
        outletCode: o.code,
        outletName: o.name,
        outletPhone: o.phone,
        distributor: o.distributor.name,
        date: f.date,
        srId: sr?.id ?? null,
        sr: sr?.name ?? null,
        srCode: sr?.code ?? null,
        srIds: [...new Set([...(sr ? [sr.id] : []), ...o.covering.map((s) => s.id)])],
        delivered,
        collected,
        rest: r2(Math.min(owed, Math.max(0, delivered - collected))),
        due: owed,
        /** Collections that day (to view or cancel them). */
        collections: r?.count ?? 0,
      };
    })
    .filter((r) => r.delivered > 0 || r.collected > 0 || r.due > 0)
    .filter((r) => !f.srId || r.srIds.includes(f.srId));
}

/** Cancels a collection taken by mistake: the outlet owes that amount again. */
export async function cancelCollection(actor: Actor, id: string) {
  const units = await unitIds(actor);
  const row = await db().rtmCollection.findFirst({ where: { id, businessUnitId: { in: units }, ...(await outletInScope(actor)) }, select: { id: true, number: true, status: true } });
  if (!row) throw notFound("Collection");
  if (row.status === "CANCELLED") throw badRequest(`${row.number} is already cancelled.`);
  await db().rtmCollection.update({ where: { id }, data: { status: "CANCELLED" } });
  return { number: row.number };
}
