import type { Prisma } from "@/generated/prisma/client";

/**
 * Distributor stock follows Sales (primary sales):
 *
 * - A Sales Delivery to a distributor adds its goods to the distributor's stock
 *   (source PRIMARY); an exchange's goods taken back leave it (PRIMARY_RETURN).
 * - An approved Sales Return from a distributor takes its goods out (PRIMARY_RETURN).
 *
 * Each sync removes what a document posted before and posts it again from the
 * document as it is now, so creating, editing, approving and deleting all stay in
 * step. Market returns (goods from the market) do not touch distributor stock.
 */

type Tx = Prisma.TransactionClient;

/** A customer counts as a distributor by its type or its "Is Distributor" flag. */
const isDistributor = (c: { customerType: string; isDistributor: boolean }) => c.customerType === "DISTRIBUTOR" || c.isDistributor;

/** Removes what Sales documents posted to distributor stock (before an edit or a delete). */
export async function clearDistributorPostings(tx: Tx, sourceIds: string[]) {
  await clear(tx, sourceIds);
}

async function clear(tx: Tx, sourceIds: string[]) {
  await tx.rtmStockEntry.deleteMany({ where: { sourceId: { in: sourceIds }, source: { in: ["PRIMARY", "PRIMARY_RETURN"] } } });
}

/** Re-posts a Sales Delivery (and its exchange return) to the distributor's stock. */
export async function syncDeliveryToDistributor(tx: Tx, deliveryId: string, createdBy: string) {
  const d = await tx.salesDelivery.findUnique({
    where: { id: deliveryId },
    select: {
      id: true,
      businessUnitId: true,
      number: true,
      status: true,
      deliveryDate: true,
      exchangeReturnId: true,
      customer: { select: { id: true, customerType: true, isDistributor: true } },
      lines: { select: { itemId: true, qty: true } },
    },
  });
  if (!d) return;
  await clear(tx, [d.id, ...(d.exchangeReturnId ? [d.exchangeReturnId] : [])]);
  if (d.status === "CANCELLED" || !d.customer || !isDistributor(d.customer)) return;
  const base = { businessUnitId: d.businessUnitId, distributorId: d.customer.id, postingDate: d.deliveryDate, createdBy };
  const rows: Prisma.RtmStockEntryCreateManyInput[] = d.lines
    .filter((l) => Number(l.qty) > 0)
    .map((l) => ({ ...base, itemId: l.itemId, qty: l.qty, source: "PRIMARY" as const, sourceId: d.id, remarks: d.number }));
  if (d.exchangeReturnId) {
    const back = await tx.salesReturnLine.findMany({ where: { returnId: d.exchangeReturnId }, select: { itemId: true, qty: true } });
    for (const l of back) if (Number(l.qty) > 0) rows.push({ ...base, itemId: l.itemId, qty: -Number(l.qty), source: "PRIMARY_RETURN", sourceId: d.exchangeReturnId, remarks: `Exchange ${d.number}` });
  }
  if (rows.length) await tx.rtmStockEntry.createMany({ data: rows });
}

/** Re-posts an approved Sales Return from a distributor (taken out of its stock). */
export async function syncReturnToDistributor(tx: Tx, returnId: string, createdBy: string) {
  const r = await tx.salesReturn.findUnique({
    where: { id: returnId },
    select: {
      id: true,
      businessUnitId: true,
      number: true,
      status: true,
      kind: true,
      mode: true,
      returnDate: true,
      customer: { select: { id: true, customerType: true, isDistributor: true } },
      lines: { select: { itemId: true, qty: true } },
    },
  });
  // An exchange's return is posted with its delivery.
  if (!r || r.mode === "EXCHANGE") return;
  await clear(tx, [r.id]);
  if (r.status !== "SUBMITTED" || r.kind !== "SALES" || !r.customer || !isDistributor(r.customer)) return;
  const rows = r.lines
    .filter((l) => Number(l.qty) > 0)
    .map((l) => ({
      businessUnitId: r.businessUnitId,
      distributorId: r.customer!.id,
      itemId: l.itemId,
      qty: -Number(l.qty),
      source: "PRIMARY_RETURN" as const,
      sourceId: r.id,
      postingDate: r.returnDate,
      remarks: r.number,
      createdBy,
    }));
  if (rows.length) await tx.rtmStockEntry.createMany({ data: rows });
}
