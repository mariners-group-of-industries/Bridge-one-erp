import type { Prisma } from "@/generated/prisma/client";
import { badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { fromDbDate, toDbDate } from "@/features/sales/lib/dates";
import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { officeDocumentNumber, warehouseOfficeId } from "@/features/sales/lib/sequence";
import { lockWarehouse } from "@/features/sales/deliveries/services/stock.service";
import { saleReturnSchema, type PosReturnableLine, type PosSaleReturnDto } from "../schemas/pos.schema";
import { saleMethodBreakdown } from "../lib/payment-splits";
import { dhakaToday } from "../lib/dhaka-date";
import { assertManagerPin, dueLedgerForUnit, invalidateDueLedger } from "./pos-config.service";
import { lockCounter, lockDueLedger } from "./pos-locks";
import { restoreVoucherShare } from "./pos-promotions";
import { assertCounterDevice } from "./pos-devices.service";
import { creditGiftCard } from "./pos-giftcards.service";
import { requireCounter } from "./pos.service";

/**
 * Part returns (credit notes). A completed bill is never edited: a return is its own document
 * that refunds the customer's share of the returned lines, puts shelf goods back into stock
 * (cooked food is not restocked) and posts a reversing journal (POS_SALE_RETURN).
 *
 * The refund is the returned lines' share of what the customer actually paid (after bill
 * discount, with VAT). The returned share of a voucher goes back on the voucher, loyalty points
 * spent on the returned share come back to the customer, and points earned on it are taken back.
 * On a bill with a Due part the customer's share first cuts what they still owe on it (never
 * below their open balance); only the rest is paid back by the refund method.
 */

const num = (v: unknown) => Number(v ?? 0);
const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const actorName = (actor: Actor) => (actor.name ?? actor.id).slice(0, 150);
const isServiceItem = (itemType: string | null | undefined) => (itemType ?? "").trim().toLowerCase() === "service";

const returnInclude = {
  sale: { select: { number: true } },
  lines: true,
} satisfies Prisma.PosSaleReturnInclude;

type ReturnRow = Prisma.PosSaleReturnGetPayload<{ include: typeof returnInclude }>;

async function returnDtos(rows: ReturnRow[]): Promise<PosSaleReturnDto[]> {
  const itemIds = [...new Set(rows.flatMap((r) => r.lines.map((l) => l.itemId)))];
  const [items, cards] = await Promise.all([
    itemIds.length ? db().item.findMany({ where: { id: { in: itemIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
    rows.length
      ? db().posGiftCardTxn.findMany({ where: { returnId: { in: rows.map((r) => r.id) } }, select: { returnId: true, card: { select: { code: true } } } })
      : Promise.resolve([]),
  ]);
  const names = new Map(items.map((i) => [i.id, i.name]));
  const cardOf = new Map(cards.map((c) => [c.returnId, c.card.code]));
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    saleId: r.saleId,
    saleNumber: r.sale.number,
    returnDate: fromDbDate(r.returnDate),
    createdAt: r.createdAt.toISOString(),
    refundMethod: r.refundMethod as PosSaleReturnDto["refundMethod"],
    subtotal: num(r.subtotal),
    vatAmount: num(r.vatAmount),
    total: num(r.total),
    refundAmount: num(r.refundAmount),
    dueReduced: num(r.dueReduced),
    pointsRestored: r.pointsRestored,
    pointsReversed: r.pointsReversed,
    voucherRestored: num(r.voucherRestored),
    reason: r.reason,
    createdBy: r.createdBy,
    giftCardCode: cardOf.get(r.id) ?? null,
    lines: r.lines.map((l) => ({
      lineId: l.saleLineId,
      itemId: l.itemId,
      itemName: names.get(l.itemId) ?? "Item",
      qty: num(l.qty),
      amount: num(l.amount),
      restocked: l.restocked,
    })),
  }));
}

async function scopedSale(actor: Actor, saleId: string) {
  const unitIds = await scopedBusinessUnitIds(actor);
  const sale = await db().posSale.findFirst({
    where: { id: saleId, businessUnitId: { in: unitIds } },
    include: { lines: { orderBy: { lineNo: "asc" }, include: { item: { select: { name: true, uom: true, itemType: true } } } } },
  });
  if (!sale) throw notFound("Sale");
  return sale;
}

async function returnedQtyByLine(client: Prisma.TransactionClient | ReturnType<typeof db>, saleId: string) {
  const rows = await client.posSaleReturnLine.groupBy({ by: ["saleLineId"], where: { return: { saleId } }, _sum: { qty: true } });
  return new Map(rows.map((r) => [r.saleLineId, num(r._sum.qty)]));
}

/** What of a bill can still come back, and the credit notes already made against it. */
export async function saleReturnable(actor: Actor, saleId: string): Promise<{ lines: PosReturnableLine[]; returns: PosSaleReturnDto[]; blockedReason: string | null }> {
  const sale = await scopedSale(actor, saleId);
  const [returned, rows] = await Promise.all([
    returnedQtyByLine(db(), saleId),
    db().posSaleReturn.findMany({ where: { saleId }, include: returnInclude, orderBy: { createdAt: "asc" } }),
  ]);
  return {
    lines: sale.lines.map((l) => {
      const back = returned.get(l.id) ?? 0;
      return {
        lineId: l.id,
        itemId: l.itemId,
        itemName: l.item.name,
        uom: l.item.uom,
        isService: isServiceItem(l.item.itemType),
        qty: num(l.qty),
        returnedQty: r3(back),
        remainingQty: r3(Math.max(0, num(l.qty) - back)),
        rate: num(l.rate),
        amount: num(l.amount),
      };
    }),
    returns: await returnDtos(rows),
    blockedReason: sale.status === "VOIDED" ? "This bill is voided." : null,
  };
}

export async function createSaleReturn(actor: Actor, saleId: string, raw: unknown, deviceToken: string | null = null): Promise<PosSaleReturnDto> {
  const input = saleReturnSchema.parse(raw);
  const sale = await scopedSale(actor, saleId);
  if (sale.status !== "COMPLETED") throw badRequest(`${sale.number} is voided.`);
  const counter = await requireCounter(actor, input.counterId);
  if (counter.businessUnitId !== sale.businessUnitId) throw badRequest("Refund the bill at a counter of its own business unit.");
  await assertCounterDevice(counter, deviceToken);
  if (input.giftCardCode && input.refundMethod !== "VOUCHER") throw badRequest("A gift card code is only used for a store-credit refund.");
  await assertManagerPin(db(), sale.businessUnitId, input.managerPin, "return items from a bill");

  const billDue = r2(saleMethodBreakdown(sale).DUE);
  const created = await db().$transaction(async (tx) => {
    // Same lock order as a void and a Due collection: the unit's Due ledger, then the counter.
    if (billDue > 0.004) await lockDueLedger(tx, sale.businessUnitId);
    await lockCounter(tx, counter.id);
    // One return of a bill at a time: the remaining quantities are read under this lock.
    await tx.$queryRaw`SELECT 1 FROM "pos_sales" WHERE "id" = ${sale.id}::uuid FOR UPDATE`;
    const current = await tx.posSale.findUniqueOrThrow({ where: { id: sale.id }, select: { status: true } });
    if (current.status !== "COMPLETED") throw badRequest(`${sale.number} is voided.`);
    const returned = await returnedQtyByLine(tx, sale.id);
    const session = await tx.posSession.findFirst({ where: { counterId: counter.id, status: "OPEN" }, select: { id: true } });

    const promo = (sale.promotions && typeof sale.promotions === "object" && !Array.isArray(sale.promotions) ? sale.promotions : {}) as {
      amountDue?: number;
      costByItem?: Record<string, number>;
      voucherAmount?: number;
      pointsRedeemed?: number;
      pointsEarned?: number;
    };
    // Cost per unit of each item as frozen at sale time (stocked items only; recipes are not restocked).
    const soldQtyByItem = new Map<string, number>();
    for (const l of sale.lines) soldQtyByItem.set(l.itemId, (soldQtyByItem.get(l.itemId) ?? 0) + num(l.qty));
    const unitCost = (itemId: string, fallback: number) => {
      const total = promo.costByItem?.[itemId];
      const qty = soldQtyByItem.get(itemId) ?? 0;
      return total !== undefined && qty > 0 ? total / qty : fallback;
    };

    const wanted = new Map<string, { qty: number; restock: boolean }>();
    for (const l of input.lines) {
      const cur = wanted.get(l.lineId);
      wanted.set(l.lineId, { qty: (cur?.qty ?? 0) + l.qty, restock: l.restock && (cur?.restock ?? true) });
    }
    const purchase = new Map(
      (await tx.item.findMany({ where: { id: { in: sale.lines.map((l) => l.itemId) } }, select: { id: true, purchasePrice: true } })).map((i) => [i.id, num(i.purchasePrice)]),
    );
    const lines: { saleLineId: string; itemId: string; qty: number; amount: number; restocked: boolean; cost: number }[] = [];
    for (const [lineId, w] of wanted) {
      const l = sale.lines.find((x) => x.id === lineId);
      if (!l) throw badRequest("A returned item is not on this bill.");
      const remaining = num(l.qty) - (returned.get(l.id) ?? 0);
      if (w.qty > remaining + 0.0005) throw badRequest(`Only ${r3(Math.max(0, remaining))} of ${l.item.name} can still come back.`);
      const restocked = w.restock && !isServiceItem(l.item.itemType);
      lines.push({
        saleLineId: l.id,
        itemId: l.itemId,
        qty: r3(w.qty),
        amount: r2((num(l.amount) * w.qty) / num(l.qty)),
        restocked,
        cost: restocked ? r2(unitCost(l.itemId, purchase.get(l.itemId) ?? 0) * w.qty) : 0,
      });
    }

    // The returned lines' share of the bill. The last return of a bill takes exactly what is left,
    // so all returns together never refund a cent more than the bill.
    const billLines = sale.lines.reduce((t, l) => t + num(l.amount), 0);
    const subtotal = r2(lines.reduce((t, l) => t + l.amount, 0));
    const ratio = billLines > 0 ? subtotal / billLines : 0;
    const paid = promo.amountDue === undefined ? num(sale.total) : num(promo.amountDue);
    const prior = await tx.posSaleReturn.aggregate({
      where: { saleId: sale.id },
      _sum: { total: true, vatAmount: true, refundAmount: true, dueReduced: true, voucherRestored: true, pointsRestored: true, pointsReversed: true },
    });
    const everything = sale.lines.every((l) => {
      const back = (returned.get(l.id) ?? 0) + (wanted.get(l.id)?.qty ?? 0);
      return back >= num(l.qty) - 0.0005;
    });
    const total = everything ? r2(num(sale.total) - num(prior._sum.total)) : r2(num(sale.total) * ratio);
    const vatAmount = everything ? r2(num(sale.vatAmount) - num(prior._sum.vatAmount)) : r2(num(sale.vatAmount) * ratio);
    // The customer's share of what they paid (money and Due together).
    const share = everything ? r2(paid - num(prior._sum.refundAmount) - num(prior._sum.dueReduced)) : r2(paid * ratio);
    if (share < 0 || total < 0) throw badRequest("Nothing is left to refund on this bill.");

    // A Due bill: the share first cuts what is still owed on it, never more than the customer's
    // open balance (collections already taken stay taken; the rest comes back as money).
    let dueReduced = 0;
    if (billDue > 0.004) {
      const dueLeft = r2(billDue - num(prior._sum.dueReduced));
      const key = (sale.customerMobile || sale.customerName || "").replace(/\s+/g, "").toLowerCase();
      const ledger = (await dueLedgerForUnit(sale.businessUnitId, { tx })).find((c) => c.mobile.replace(/\s+/g, "").toLowerCase() === key);
      dueReduced = r2(Math.max(0, Math.min(share, dueLeft, ledger?.balance ?? 0)));
    }
    const refundAmount = r2(share - dueReduced);
    const refundMethod = refundAmount <= 0.004 && dueReduced > 0 ? "DUE" : input.refundMethod;
    if (!session && refundMethod === "CASH" && refundAmount > 0.004) throw badRequest("Open the cash session before paying a cash refund.");

    // Vouchers and points spent on the returned share come back; points earned on it go.
    const voucherSpent = num(promo.voucherAmount);
    const voucherRestored = r2(Math.max(0, everything ? voucherSpent - num(prior._sum.voucherRestored) : voucherSpent * ratio));
    const pointsShare = (points: number, given: number) =>
      Math.max(0, everything ? points - given : Math.min(points - given, Math.round(points * ratio)));
    const pointsRestored = pointsShare(num(promo.pointsRedeemed), num(prior._sum.pointsRestored));
    const pointsReversed = pointsShare(num(promo.pointsEarned), num(prior._sum.pointsReversed));

    const date = dhakaToday();
    const number = await officeDocumentNumber(tx, { businessUnitId: sale.businessUnitId, officeId: await warehouseOfficeId(tx, sale.warehouseId), docType: "POS_RETURN", prefix: "CN-", date });
    const credit = await tx.posSaleReturn.create({
      data: {
        businessUnitId: sale.businessUnitId,
        counterId: counter.id,
        saleId: sale.id,
        sessionId: session?.id ?? null,
        number,
        returnDate: toDbDate(date),
        refundMethod,
        subtotal,
        vatAmount,
        total,
        refundAmount,
        dueReduced,
        pointsRestored,
        pointsReversed,
        voucherRestored,
        restockCost: r2(lines.reduce((t, l) => t + l.cost, 0)),
        reason: input.reason,
        createdBy: actorName(actor),
        lines: { create: lines.map(({ cost: _cost, ...l }) => l) },
      },
    });

    const restock = lines.filter((l) => l.restocked);
    if (restock.length) {
      await lockWarehouse(tx, sale.warehouseId);
      await tx.stockEntry.createMany({
        data: restock.map((l) => ({
          businessUnitId: sale.businessUnitId,
          warehouseId: sale.warehouseId,
          itemId: l.itemId,
          qty: l.qty,
          source: "POS_RETURN" as const,
          sourceId: credit.id,
          postingDate: toDbDate(date),
          remarks: `${number} (${sale.number})`,
          createdBy: actorName(actor),
        })),
      });
    }
    if (voucherRestored > 0.004 || everything) {
      await restoreVoucherShare(tx, sale.businessUnitId, sale.promotions, voucherRestored, everything, actorName(actor));
    }
    if (refundMethod === "VOUCHER" && refundAmount > 0.004) {
      await creditGiftCard(tx, {
        businessUnitId: sale.businessUnitId,
        code: input.giftCardCode,
        amount: refundAmount,
        returnId: credit.id,
        reference: number,
        counterId: counter.id,
        sessionId: session?.id ?? null,
        customerName: sale.customerName,
        customerMobile: sale.customerMobile,
        by: actorName(actor),
      });
    }
    // The Data Log "Return Item" report lists every returned line.
    await tx.posActivityLog.createMany({
      data: lines.map((l) => ({
        businessUnitId: sale.businessUnitId,
        counterId: counter.id,
        type: "RETURN_ITEM",
        itemId: l.itemId,
        itemName: sale.lines.find((x) => x.id === l.saleLineId)?.item.name ?? null,
        qty: l.qty,
        amount: l.amount,
        customer: sale.customerName || sale.customerMobile || null,
        reference: number,
        saleId: sale.id,
        reason: input.reason,
        actor: actorName(actor),
      })),
    });
    return credit.id;
  });
  if (billDue > 0.004) invalidateDueLedger(sale.businessUnitId);
  const row = await db().posSaleReturn.findUniqueOrThrow({ where: { id: created }, include: returnInclude });
  return (await returnDtos([row]))[0];
}

/** Credit notes of a period (ERP list / reports). */
export async function listSaleReturns(actor: Actor, filters: { from?: string; to?: string; counterId?: string } = {}): Promise<PosSaleReturnDto[]> {
  const unitIds = await scopedBusinessUnitIds(actor);
  const rows = await db().posSaleReturn.findMany({
    where: {
      businessUnitId: { in: unitIds },
      ...(filters.counterId ? { counterId: filters.counterId } : {}),
      ...(filters.from || filters.to
        ? { returnDate: { ...(filters.from ? { gte: toDbDate(filters.from) } : {}), ...(filters.to ? { lte: toDbDate(filters.to) } : {}) } }
        : {}),
    },
    include: returnInclude,
    orderBy: { createdAt: "desc" },
    take: 2000,
  });
  return returnDtos(rows);
}
