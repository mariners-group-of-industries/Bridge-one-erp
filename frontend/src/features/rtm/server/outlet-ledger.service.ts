import { z } from "zod";
import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { DATE, dateRange, distributorInOffice, num, r2, toDbDate, unitIds } from "./common";
import { areaUnder } from "./retail-order.service";

/**
 * Outlet Ledger Report (as on Managerium): pick the area on the Sales Setup tree
 * (National › … › Market) to see every outlet under it, or pick one outlet
 * directly. One row per outlet for the period:
 *
 * - Opening Balance: what it owed before From Date (deliveries − collections − returns).
 * - Debit: deliveries in the period.
 * - Credit: collections and posted returns in the period.
 * - Closing: Opening + Debit − Credit.
 *
 * The eye on a row opens the outlet's ledger (`outletLedger` in sales.service).
 */

const optUuid = z.preprocess((v) => (v === "" || v === null ? undefined : v), z.guid().optional());
const areaSchema = z.object({ basePointId: optUuid, routeId: optUuid, marketId: optUuid, aboveId: optUuid });
const summarySchema = areaSchema
  .extend({
    outletId: optUuid,
    from: z.string().regex(DATE, "Pick the From Date."),
    to: z.string().regex(DATE, "Pick the To Date."),
  })
  .refine((f) => f.from <= f.to, { message: "From Date is after To Date.", path: ["from"] });

type Area = z.infer<typeof areaSchema>;
const hasArea = (f: Area) => !!(f.marketId || f.routeId || f.basePointId || f.aboveId);

const outletSelect = { id: true, code: true, name: true, ownerName: true, phone: true, address: true } as const;

/** Outlets of the picked area (by their area in Outlet Setup), or every outlet the user can see. */
async function outletsFor(actor: Actor, f: Area & { outletId?: string }) {
  const where = {
    businessUnitId: { in: await unitIds(actor) },
    ...distributorInOffice(),
    ...(hasArea(f) ? { areas: { some: { nodeId: { in: (await areaUnder(actor, f)).under } } } } : {}),
    ...(f.outletId ? { id: f.outletId } : {}),
  };
  return db().rtmOutlet.findMany({ where, select: outletSelect, orderBy: [{ name: "asc" }, { code: "asc" }] });
}

/** The Outlet filter: outlets under the picked area, or all outlets when none is picked. */
export async function ledgerOutlets(actor: Actor, raw: unknown) {
  const outlets = await outletsFor(actor, areaSchema.parse(raw));
  return outlets.map((o) => ({ id: o.id, code: o.code, name: o.name, phone: o.phone }));
}

export async function outletLedgerSummary(actor: Actor, raw: unknown) {
  const f = summarySchema.parse(raw);
  if (!hasArea(f) && !f.outletId) throw badRequest("Pick an area from Sales Setup, or an outlet.");
  const outlets = await outletsFor(actor, f);
  if (f.outletId && !outlets.length) throw badRequest(hasArea(f) ? "That outlet is not in the picked area." : "Outlet not found.");
  const ids = outlets.map((o) => o.id);
  if (!ids.length) return [];

  const live = { outletId: { in: ids }, status: { not: "CANCELLED" as const } };
  const posted = { outletId: { in: ids }, status: "COMPLETED" as const };
  const before = { lt: toDbDate(f.from) };
  const range = dateRange(f.from, f.to)!;
  const [dBefore, cBefore, rBefore, dIn, cIn, rIn] = await Promise.all([
    db().rtmDelivery.groupBy({ by: ["outletId"], where: { ...live, deliveryDate: before }, _sum: { total: true } }),
    db().rtmCollection.groupBy({ by: ["outletId"], where: { ...live, collectionDate: before }, _sum: { amount: true } }),
    db().rtmReturn.groupBy({ by: ["outletId"], where: { ...posted, returnDate: before }, _sum: { total: true } }),
    db().rtmDelivery.groupBy({ by: ["outletId"], where: { ...live, deliveryDate: range }, _sum: { total: true } }),
    db().rtmCollection.groupBy({ by: ["outletId"], where: { ...live, collectionDate: range }, _sum: { amount: true } }),
    db().rtmReturn.groupBy({ by: ["outletId"], where: { ...posted, returnDate: range }, _sum: { total: true } }),
  ]);
  const sums = (rows: { outletId: string; _sum: { total?: unknown; amount?: unknown } }[]) => new Map(rows.map((r) => [r.outletId, num(r._sum.total ?? r._sum.amount)]));
  const [db_, cb, rb, di, ci, ri] = [dBefore, cBefore, rBefore, dIn, cIn, rIn].map(sums);

  return outlets.map((o) => {
    const opening = r2((db_.get(o.id) ?? 0) - (cb.get(o.id) ?? 0) - (rb.get(o.id) ?? 0));
    const debit = r2(di.get(o.id) ?? 0);
    const credit = r2((ci.get(o.id) ?? 0) + (ri.get(o.id) ?? 0));
    return {
      outletId: o.id,
      outletCode: o.code,
      outletName: o.name,
      outletPhone: o.phone,
      ownerName: o.ownerName,
      address: o.address,
      opening,
      debit,
      credit,
      closing: r2(opening + debit - credit),
    };
  });
}
