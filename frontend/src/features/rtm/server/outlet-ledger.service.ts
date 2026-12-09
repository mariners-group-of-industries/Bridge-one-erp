import { z } from "zod";
import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { DATE, dateRange, distributorInOffice, num, r2, toDbDate, unitIds } from "./common";
import { outletsInScope } from "./sr-scope";

/**
 * Outlet Ledger Report (as on Managerium): pick one outlet and the period.
 *
 * - Opening Balance: what it owed before From Date (deliveries âˆ’ collections âˆ’ returns).
 * - Debit: deliveries in the period.
 * - Credit: collections and posted returns in the period.
 * - Closing: Opening + Debit âˆ’ Credit.
 *
 * A signed-in SR sees only the outlets of their Sales Setup Base Points.
 * The eye on the row opens the outlet's ledger (`outletLedger` in sales.service).
 */

const summarySchema = z
  .object({
    outletId: z.preprocess((v) => (v === "" || v === null ? undefined : v), z.guid("Select the outlet.")),
    from: z.string().regex(DATE, "Pick the From Date."),
    to: z.string().regex(DATE, "Pick the To Date."),
  })
  .refine((f) => f.from <= f.to, { message: "From Date is after To Date.", path: ["from"] });

const outletSelect = { id: true, code: true, name: true, ownerName: true, phone: true, address: true } as const;

/** Outlets the user can see (an SR: only their Base Points), or the one picked. */
async function outletsFor(actor: Actor, outletId?: string) {
  const where = {
    businessUnitId: { in: await unitIds(actor) },
    ...distributorInOffice(),
    ...(await outletsInScope(actor)),
    ...(outletId ? { id: outletId } : {}),
  };
  return db().rtmOutlet.findMany({ where, select: outletSelect, orderBy: [{ name: "asc" }, { code: "asc" }] });
}

/** The Outlet filter: every outlet the user can see. */
export async function ledgerOutlets(actor: Actor) {
  const outlets = await outletsFor(actor);
  return outlets.map((o) => ({ id: o.id, code: o.code, name: o.name, phone: o.phone }));
}

export async function outletLedgerSummary(actor: Actor, raw: unknown) {
  const f = summarySchema.parse(raw);
  const outlets = await outletsFor(actor, f.outletId);
  if (!outlets.length) throw badRequest("Outlet not found.");
  const ids = outlets.map((o) => o.id);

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
