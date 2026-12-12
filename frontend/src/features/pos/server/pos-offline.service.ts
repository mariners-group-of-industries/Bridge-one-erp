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
import { getRawPosConfig } from "./pos-config.service";
import { assertCounterDevice } from "./pos-devices.service";
import { recipesForUnit } from "./pos-config.service";
import { requireCounter } from "./pos.service";
import { lockCounter } from "./pos-locks";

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
/** A till syncs within minutes of the network coming back: a bill older than this is refused (enter it by hand). */
export const OFFLINE_MAX_AGE_MS = 7 * 86_400_000;
/** The same limit the till enforces offline: above it the manager PIN is needed, and that needs the server. */
const OFFLINE_MAX_DISCOUNT = 0.15;

/**
 * Checks a bill the till says it made offline. The till cannot reach the server, so it cannot
 * ask for the manager PIN or a voucher: what it could not have done offline is refused here,
 * so the sync endpoint is no way around the online checks.
 */
export function assertOfflineBillAllowed(
  input: Pick<OfflineSaleInput, "soldAt" | "paidAmount">,
  figures: { subtotal: number; discount: number; total: number; lineDiscount?: number },
  opts: { hasManagerPin: boolean; now?: number },
): void {
  const now = opts.now ?? Date.now();
  if (new Date(input.soldAt).getTime() < now - OFFLINE_MAX_AGE_MS) {
    throw badRequest("This offline bill is more than 7 days old. Enter it in the ERP by hand.");
  }
  if (input.paidAmount + 0.01 < figures.total) {
    throw badRequest(`The offline bill was not paid in full (${input.paidAmount.toFixed(2)} of ${figures.total.toFixed(2)}).`);
  }
  // Line discounts count too, as online: the cashier's discounts against the bill before them.
  const lineDiscount = figures.lineDiscount ?? 0;
  if (opts.hasManagerPin && figures.discount + lineDiscount > (figures.subtotal + lineDiscount) * OFFLINE_MAX_DISCOUNT + 0.01) {
    throw badRequest("Discounts above 15% need the manager PIN, which cannot be checked offline. Enter this bill in the ERP by hand.");
  }
}

/** The bill's figures, worked out the way the till worked them out (renderer payTotals). */
export function offlineTotals(input: Pick<OfflineSaleInput, "lines" | "discount" | "vatPercent" | "exemptItemIds">) {
  const lines = input.lines.map((l) => ({ ...l, discount: round2(Math.min(l.qty * l.rate, l.discount ?? 0)), amount: round2(Math.max(0, l.qty * l.rate - (l.discount ?? 0))) }));
  const subtotal = round2(lines.reduce((s, l) => s + l.amount, 0));
  const discount = round2(Math.min(input.discount, subtotal));
  const taxable = Math.max(0, subtotal - discount);
  const exempt = new Set(input.exemptItemIds ?? []);
  const exemptAmount = lines.reduce((sum, l) => sum + (exempt.has(l.itemId) ? l.amount : 0), 0);
  const vatAmount = round2((taxable * (subtotal > 0 ? 1 - exemptAmount / subtotal : 0) * input.vatPercent) / 100);
  const lineDiscount = round2(lines.reduce((sum, l) => sum + l.discount, 0));
  return { lines, subtotal, discount, lineDiscount, vatAmount, total: round2(taxable + vatAmount) };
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
      const owner = await db().posSale.findUniqueOrThrow({ where: { id: known.id }, select: { counterId: true } });
      if (known.businessUnitId !== counter.businessUnitId || owner.counterId !== counter.id) throw badRequest("This offline bill id belongs to another counter or business unit.");
      return { clientRef: input.clientRef, status: "DUPLICATE", saleId: known.id, number: known.number };
    }

    const soldAt = new Date(Math.min(new Date(input.soldAt).getTime(), Date.now() + CLOCK_SLACK_MS));
    const date = dhakaDate(soldAt);
    const figures = offlineTotals(input);
    assertOfflineBillAllowed(input, figures, { hasManagerPin: (await getRawPosConfig(db(), counter.businessUnitId)).hasManagerPin });

    const sale = await db().$transaction(async (tx) => {
      await lockCounter(tx, counter.id);
      const known = await tx.posSale.findUnique({ where: { clientRef: input.clientRef }, select: { id: true, number: true, counterId: true } });
      if (known) {
        if (known.counterId !== counter.id) throw badRequest("This bill id belongs to another counter.");
        return known;
      }
      // Items may have been switched off since: what was sold still counts, but it must be this unit's item.
      const items = await tx.item.findMany({
        where: { id: { in: [...new Set(input.lines.map((l) => l.itemId))] }, businessUnitId: counter.businessUnitId },
        select: { id: true, itemType: true, salesRate: true, purchasePrice: true },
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
      // Recipe ingredients leave stock as they do for an online sale (no stock check: the food is sold).
      const recipes = await recipesForUnit(tx, counter.businessUnitId);
      const ingredientIds = [...new Set(input.lines.flatMap((l) => (recipes.get(l.itemId) ?? []).map((i) => i.itemId)))];
      let recipeCost = 0;
      const costByItem: Record<string, number> = {};
      for (const l of input.lines) {
        const item = items.find((i) => i.id === l.itemId);
        costByItem[l.itemId] = (costByItem[l.itemId] ?? 0) + (item && !isServiceItem(item.itemType) ? l.qty * Number(item.purchasePrice ?? 0) : 0);
      }
      if (ingredientIds.length > 0) {
        const ingById = new Map(
          (
            await tx.item.findMany({
              where: { id: { in: ingredientIds }, businessUnitId: counter.businessUnitId },
              select: { id: true, itemType: true, salesRate: true, purchasePrice: true },
            })
          ).map((i) => [i.id, i]),
        );
        for (const l of input.lines) {
          for (const ing of recipes.get(l.itemId) ?? []) {
            const item = ingById.get(ing.itemId);
            if (!item || isServiceItem(item.itemType)) continue;
            const cost = l.qty * ing.qty * Number(item.purchasePrice ?? 0);
            recipeCost += cost;
            costByItem[l.itemId] = (costByItem[l.itemId] ?? 0) + cost;
            out.set(ing.itemId, (out.get(ing.itemId) ?? 0) + l.qty * ing.qty);
          }
        }
      }

      const number = await officeDocumentNumber(tx, { businessUnitId: counter.businessUnitId, officeId: await warehouseOfficeId(tx, counter.warehouseId), docType: "POS_SALE", prefix: "POS-", date });
      const label = ORDER_TYPE_LABELS[input.orderType] ?? "Order";
      // Rates come from the till's cached catalog. One that differs from today's item price is
      // kept (the customer paid it) but marked, so the Data Log / audit can review it.
      const master = new Map(items.map((i) => [i.id, Number(i.salesRate ?? 0)]));
      const priceChanges = input.lines
        .filter((l) => (master.get(l.itemId) ?? 0) > 0 && Math.abs(l.rate - (master.get(l.itemId) ?? 0)) > 0.004)
        .map((l) => ({ itemId: l.itemId, rate: l.rate, itemRate: master.get(l.itemId) ?? 0 }));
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
            orderType: input.orderType,
            exemptItemIds: input.exemptItemIds ?? [],
            stockCost: round2(Object.values(costByItem).reduce((sum, value) => sum + value, 0)),
            costByItem,
            ...(recipeCost > 0 ? { recipeCost: round2(recipeCost) } : {}),
            offline: {
              number: input.offlineNumber,
              soldAt: input.soldAt,
              orderType: input.orderType,
              cashier: input.cashier ?? null,
              syncedAt: new Date().toISOString(),
              syncedBy: actorName(actor),
              ...(priceChanges.length > 0 ? { priceChanges } : {}),
            },
          } as unknown as Prisma.InputJsonObject,
          createdBy: (input.cashier ?? actorName(actor)).slice(0, 150),
          lines: {
            create: figures.lines.map((l, i) => ({ lineNo: i + 1, itemId: l.itemId, qty: l.qty, rate: l.rate, discount: l.discount, amount: l.amount })),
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
      if (priceChanges.length > 0) {
        await tx.posActivityLog.create({
          data: {
            businessUnitId: counter.businessUnitId,
            counterId: counter.id,
            type: "OFFLINE_PRICE",
            amount: figures.total,
            reference: number,
            saleId: created.id,
            reason: `Offline bill ${input.offlineNumber}: ${priceChanges.length} line(s) sold at a rate other than the item price`.slice(0, 300),
            actor: actorName(actor),
          },
        });
      }
      return created;
    });
    return { clientRef: input.clientRef, status: "SYNCED", saleId: sale.id, number: sale.number };
  } catch (err) {
    // Two uploads of the same bill at once: the other one saved it.
    if (isUniqueClash(err) && clientRef) {
      const known = await db().posSale.findUnique({ where: { clientRef }, select: { id: true, number: true, counterId: true } });
      if (known?.counterId === counter.id) return { clientRef, status: "DUPLICATE", saleId: known.id, number: known.number };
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
