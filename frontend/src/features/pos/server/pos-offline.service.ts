import { ZodError } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { AppError, badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { toDbDate } from "@/features/sales/lib/dates";
import { officeDocumentNumber, warehouseOfficeId } from "@/features/sales/lib/sequence";
import { lockWarehouse } from "@/features/sales/deliveries/services/stock.service";
import { ORDER_TYPE_LABELS } from "../schemas/pos-orders.schema";
import { dhakaDate } from "../lib/dhaka-date";
import {
  offlineSaleSchema,
  offlineSyncSchema,
  type OfflineSaleInput,
  type OfflineSyncResult,
} from "../schemas/pos-offline.schema";
import { assertCounterDevice } from "./pos-devices.service";
import { requireCounter } from "./pos.service";

/**
 * Offline POS: the desktop till keeps selling while the ERP is out of reach and uploads the
 * bills here once the network is back. Each bill is saved on its own, so one bad bill never
 * holds up the rest, and a bill uploaded twice (the answer got lost) is saved only once.
 *
 * The sale already happened: the customer paid and took the food. So the server records the
 * bill exactly as it was charged (the till's rates, discount and VAT) and lets stock go below
 * zero rather than refusing it.
 */

const round2 = (n: number) => Math.round(n * 100) / 100;
const actorName = (actor: Actor) => (actor.name ?? actor.id).slice(0, 150);
const isServiceItem = (itemType: string | null | undefined) => (itemType ?? "").trim().toLowerCase() === "service";
/** A till clock running ahead must not date a bill in the future. */
const CLOCK_SLACK_MS = 5 * 60_000;

/** The bill's figures, worked out the way the till worked them out (renderer payTotals). */
export function offlineTotals(input: Pick<OfflineSaleInput, "lines" | "discount" | "vatPercent">) {
  const lines = input.lines.map((l) => ({ ...l, amount: round2(l.qty * l.rate) }));
  const subtotal = round2(lines.reduce((s, l) => s + l.qty * l.rate, 0));
  const discount = round2(Math.min(input.discount, subtotal));
  const taxable = Math.max(0, subtotal - discount);
  const vatAmount = round2((taxable * input.vatPercent) / 100);
  return { lines, subtotal, discount, vatAmount, total: round2(taxable + vatAmount) };
}

function errorText(err: unknown): string {
  if (err instanceof ZodError) return err.issues[0]?.message ?? "The offline bill is not valid.";
  if (err instanceof AppError || err instanceof Error) return err.message;
  return "Could not save the offline bill.";
}

const isUniqueClash = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";

type Counter = Awaited<ReturnType<typeof requireCounter>>;

async function saveOne(actor: Actor, counter: Counter, raw: unknown): Promise<OfflineSyncResult> {
  const clientRef = raw && typeof raw === "object" && "clientRef" in raw ? String((raw as { clientRef: unknown }).clientRef ?? "") : "";
  try {
    const input = offlineSaleSchema.parse(raw);
    const known = await db().posSale.findUnique({ where: { clientRef: input.clientRef }, select: { id: true, number: true, businessUnitId: true } });
    if (known) {
      if (known.businessUnitId !== counter.businessUnitId) throw badRequest("This offline bill id belongs to another business unit.");
      return { clientRef: input.clientRef, status: "DUPLICATE", saleId: known.id, number: known.number };
    }

    const soldAt = new Date(Math.min(new Date(input.soldAt).getTime(), Date.now() + CLOCK_SLACK_MS));
    const date = dhakaDate(soldAt);
    const figures = offlineTotals(input);

    const sale = await db().$transaction(async (tx) => {
      // Items may have been switched off since: what was sold still counts, but it must be this unit's item.
      const items = await tx.item.findMany({
        where: { id: { in: [...new Set(input.lines.map((l) => l.itemId))] }, businessUnitId: counter.businessUnitId },
        select: { id: true, itemType: true },
      });
      if (items.length !== new Set(input.lines.map((l) => l.itemId)).size) throw badRequest("An item on the bill is not sold in this business unit.");

      // The session the bill was made in; if that one is closed already, the counter's open one.
      const own = input.sessionId
        ? await tx.posSession.findFirst({ where: { id: input.sessionId, counterId: counter.id, status: "OPEN" }, select: { id: true } })
        : null;
      const session = own ?? (await tx.posSession.findFirst({ where: { counterId: counter.id, status: "OPEN" }, select: { id: true } }));

      await lockWarehouse(tx, counter.warehouseId);
      const service = new Set(items.filter((i) => isServiceItem(i.itemType)).map((i) => i.id));
      const out = new Map<string, number>();
      for (const l of input.lines) if (!service.has(l.itemId)) out.set(l.itemId, (out.get(l.itemId) ?? 0) + l.qty);

      const number = await officeDocumentNumber(tx, { businessUnitId: counter.businessUnitId, officeId: await warehouseOfficeId(tx, counter.warehouseId), docType: "POS_SALE", prefix: "POS-", date });
      const label = ORDER_TYPE_LABELS[input.orderType] ?? "Order";
      const created = await tx.posSale.create({
        data: {
          businessUnitId: counter.businessUnitId,
          counterId: counter.id,
          warehouseId: counter.warehouseId,
          number,
          saleDate: toDbDate(date),
          soldAt,
          customerName: input.customerName ?? null,
          customerMobile: input.customerMobile ?? null,
          tableRef: (input.tableRef ?? `${label} ${input.offlineNumber}`).slice(0, 100),
          subtotal: figures.subtotal,
          discount: figures.discount,
          vatPercent: input.vatPercent,
          vatAmount: figures.vatAmount,
          total: figures.total,
          paidAmount: input.paidAmount,
          changeAmount: Math.max(0, round2(input.paidAmount - figures.total)),
          paymentMethod: input.paymentMethod,
          sessionId: session?.id ?? null,
          clientRef: input.clientRef,
          promotions: {
            applied: [],
            manualDiscount: figures.discount,
            amountDue: figures.total,
            offline: {
              number: input.offlineNumber,
              soldAt: input.soldAt,
              orderType: input.orderType,
              cashier: input.cashier ?? null,
              syncedAt: new Date().toISOString(),
              syncedBy: actorName(actor),
            },
          } as unknown as Prisma.InputJsonObject,
          createdBy: (input.cashier ?? actorName(actor)).slice(0, 150),
          lines: {
            create: figures.lines.map((l, i) => ({ lineNo: i + 1, itemId: l.itemId, qty: l.qty, rate: l.rate, discount: 0, amount: l.amount })),
          },
        },
        select: { id: true, number: true },
      });
      await tx.stockEntry.createMany({
        data: [...out].map(([itemId, qty]) => ({
          businessUnitId: counter.businessUnitId,
          warehouseId: counter.warehouseId,
          itemId,
          qty: -qty,
          source: "POS_SALE" as const,
          sourceId: created.id,
          postingDate: toDbDate(date),
          remarks: `${number} (offline ${input.offlineNumber})`.slice(0, 300),
          createdBy: actorName(actor),
        })),
      });
      return created;
    });
    return { clientRef: input.clientRef, status: "SYNCED", saleId: sale.id, number: sale.number };
  } catch (err) {
    // Two uploads of the same bill at once: the other one saved it.
    if (isUniqueClash(err) && clientRef) {
      const known = await db().posSale.findUnique({ where: { clientRef }, select: { id: true, number: true } });
      if (known) return { clientRef, status: "DUPLICATE", saleId: known.id, number: known.number };
    }
    return { clientRef, status: "FAILED", error: errorText(err) };
  }
}

/** Saves the offline bills of one counter, in the order they were made. */
export async function syncOfflineSales(actor: Actor, raw: unknown, deviceToken: string | null = null): Promise<OfflineSyncResult[]> {
  const input = offlineSyncSchema.parse(raw);
  const counter = await requireCounter(actor, input.counterId);
  await assertCounterDevice(counter, deviceToken);
  const results: OfflineSyncResult[] = [];
  for (const sale of input.sales) results.push(await saveOne(actor, counter, sale));
  return results;
}
