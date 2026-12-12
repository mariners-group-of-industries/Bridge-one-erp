import type { Prisma } from "@/generated/prisma/client";
import { badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { fromDbDate, toDbDate } from "@/features/sales/lib/dates";
import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { officeDocumentNumber, warehouseOfficeId } from "@/features/sales/lib/sequence";
import { assertStockAvailable, lockWarehouse, requireWarehouse } from "@/features/sales/deliveries/services/stock.service";
import {
  counterPatchSchema,
  counterSchema,
  quoteSchema,
  saleSchema,
  voidSchema,
  type PosAppliedPromotion,
  type PosCounter,
  type PosPaymentSplit,
  type PosQuote,
  type PosSale,
  type PosTable,
} from "../schemas/pos.schema";
import { resolvePaymentSplits, saleMethodBreakdown } from "../lib/payment-splits";
import { dhakaToday } from "../lib/dhaka-date";
import { assertManagerPin, dueLedgerForUnit, invalidateDueLedger, recipesForUnit } from "./pos-config.service";
import { lockCounter, lockDueLedger } from "./pos-locks";
import { posBusinessUnitIds, setupRecordsForUnit } from "./pos-setup.service";
import { assertCounterDevice, deviceCounts } from "./pos-devices.service";
import { commitPromotionUsage, lockPromotionUsage, pointsBalance, priceSale, releasePromotionUsage } from "./pos-promotions";
import { redeemGiftCard, restoreGiftCards } from "./pos-giftcards.service";

const num = (value: unknown) => Number(value ?? 0);
const actorName = (actor: Actor) => (actor.name ?? actor.id).slice(0, 150);
/** POS business days are Bangladesh calendar days, not UTC ones. */
const today = () => dhakaToday();
/** Item master type "Service": sold without stock (restaurant dishes, services). */
const isServiceItem = (itemType: string | null | undefined) => (itemType ?? "").trim().toLowerCase() === "service";

// ── Counters ─────────────────────────────────────────────────────────────────

const counterInclude = { warehouse: { select: { name: true, office: { select: { name: true } } } } } satisfies Prisma.PosCounterInclude;

function counterDto(c: Prisma.PosCounterGetPayload<{ include: typeof counterInclude }>, devices = 0): PosCounter {
  return {
    id: c.id,
    code: c.code,
    name: c.name,
    warehouseId: c.warehouseId,
    warehouseName: c.warehouse.name,
    officeName: c.warehouse.office.name,
    floorName: c.floorName,
    userName: c.userName,
    receiptMessage: c.receiptMessage,
    isEcommerce: c.isEcommerce,
    mode: c.mode === "SECURE" ? "SECURE" : "LEGACY",
    devices,
    isActive: c.isActive,
  };
}

export async function listCounters(actor: Actor): Promise<PosCounter[]> {
  const unitIds = await scopedBusinessUnitIds(actor);
  const rows = await db().posCounter.findMany({ where: { businessUnitId: { in: unitIds } }, include: counterInclude, orderBy: { code: "asc" } });
  const devices = await deviceCounts(rows.map((r) => r.id));
  return rows.map((r) => counterDto(r, devices.get(r.id) ?? 0));
}

export async function requireCounter(actor: Actor, id: string) {
  const unitIds = await scopedBusinessUnitIds(actor);
  const counter = await db().posCounter.findFirst({ where: { id, businessUnitId: { in: unitIds } }, include: counterInclude });
  if (!counter) throw notFound("Counter");
  return counter;
}

export async function createCounter(actor: Actor, raw: unknown): Promise<PosCounter> {
  const input = counterSchema.parse(raw);
  const warehouse = await requireWarehouse(actor, input.warehouseId);
  const enabledUnits = await posBusinessUnitIds(actor, warehouse.businessUnitId);
  if (enabledUnits.length === 0) throw badRequest("POS is not enabled for this business unit.");
  const created = await db().$transaction(async (tx) => {
    // Codes count up per business unit: 11, 12, 13 …
    const count = await tx.posCounter.count({ where: { businessUnitId: warehouse.businessUnitId } });
    return tx.posCounter.create({
      data: { ...input, businessUnitId: warehouse.businessUnitId, code: String(11 + count) },
      include: counterInclude,
    });
  });
  return counterDto(created);
}

export async function updateCounter(actor: Actor, id: string, raw: unknown): Promise<PosCounter> {
  const input = counterPatchSchema.parse(raw);
  const counter = await requireCounter(actor, id);
  if (input.warehouseId && input.warehouseId !== counter.warehouseId) {
    const warehouse = await requireWarehouse(actor, input.warehouseId);
    if (warehouse.businessUnitId !== counter.businessUnitId) throw badRequest("The warehouse belongs to another business unit.");
  }
  const updated = await db().posCounter.update({ where: { id }, data: input, include: counterInclude });
  return counterDto(updated, (await deviceCounts([id])).get(id) ?? 0);
}

// ── Sales ────────────────────────────────────────────────────────────────────

const saleInclude = {
  counter: { select: { name: true } },
  warehouse: { select: { name: true, office: { select: { name: true, address: true, phone: true, binNumber: true } } } },
  businessUnit: { select: { name: true } },
  lines: {
    orderBy: { lineNo: "asc" },
    include: { item: { select: { code: true, name: true, uom: true, category: { select: { name: true } } } } },
  },
} satisfies Prisma.PosSaleInclude;

type SaleRow = Prisma.PosSaleGetPayload<{ include: typeof saleInclude }>;

interface StoredPromotions {
  applied?: PosAppliedPromotion[];
  paymentSplits?: PosPaymentSplit[];
  netPaymentSplits?: PosPaymentSplit[];
  voucherAmount?: number;
  pointsAmount?: number;
  pointsRedeemed?: number;
  pointsEarned?: number;
  amountDue?: number;
}

type OrderInfo = { createdBy: string; guestCount: number | null };

/** The running orders the sales settled: who took them (waiter) and the guest count, for the receipt. */
async function ordersOf(rows: { orderId: string | null }[]): Promise<Map<string, OrderInfo>> {
  const ids = [...new Set(rows.map((r) => r.orderId).filter((id): id is string => !!id))];
  if (ids.length === 0) return new Map();
  const orders = await db().posOrder.findMany({ where: { id: { in: ids } }, select: { id: true, createdBy: true, guestCount: true } });
  return new Map(orders.map((o) => [o.id, { createdBy: o.createdBy, guestCount: o.guestCount }]));
}

function saleDto(s: SaleRow, order?: OrderInfo): PosSale {
  const promo = (s.promotions && typeof s.promotions === "object" && !Array.isArray(s.promotions) ? s.promotions : {}) as StoredPromotions;
  return {
    id: s.id,
    number: s.number,
    saleDate: fromDbDate(s.saleDate),
    soldAt: s.soldAt.toISOString(),
    counterId: s.counterId,
    counterName: s.counter.name,
    warehouseName: s.warehouse.name,
    customerName: s.customerName,
    customerMobile: s.customerMobile,
    tableRef: s.tableRef,
    subtotal: num(s.subtotal),
    discount: num(s.discount),
    vatPercent: num(s.vatPercent),
    vatAmount: num(s.vatAmount),
    total: num(s.total),
    paidAmount: num(s.paidAmount),
    changeAmount: num(s.changeAmount),
    paymentMethod: s.paymentMethod,
    paymentSplits: Array.isArray(promo.paymentSplits) && promo.paymentSplits.length > 0 ? promo.paymentSplits : undefined,
    voucherCode: s.voucherCode,
    promotions: promo.applied ?? [],
    voucherAmount: num(promo.voucherAmount),
    pointsAmount: num(promo.pointsAmount),
    pointsRedeemed: num(promo.pointsRedeemed),
    pointsEarned: num(promo.pointsEarned),
    amountDue: promo.amountDue === undefined ? num(s.total) : num(promo.amountDue),
    status: s.status,
    voidReason: s.voidReason,
    createdBy: s.createdBy,
    voidedBy: s.voidedBy,
    outlet: {
      businessUnitName: s.businessUnit.name,
      name: s.warehouse.office.name,
      address: s.warehouse.office.address,
      phone: s.warehouse.office.phone,
      binNumber: s.warehouse.office.binNumber,
    },
    waiterName: order?.createdBy ?? null,
    guestCount: order?.guestCount ?? null,
    lines: s.lines.map((l) => ({
      lineId: l.id,
      itemId: l.itemId,
      itemCode: l.item.code,
      itemName: l.item.name,
      category: l.item.category?.name ?? "Uncategorised",
      uom: l.item.uom,
      qty: num(l.qty),
      rate: num(l.rate),
      discount: num(l.discount),
      amount: num(l.amount),
    })),
  };
}

export async function listSales(
  actor: Actor,
  filters: { from?: string; to?: string; counterId?: string; unitIds?: readonly string[]; take?: number } = {},
): Promise<PosSale[]> {
  const unitIds = filters.unitIds ? [...filters.unitIds] : await scopedBusinessUnitIds(actor);
  const rows = await db().posSale.findMany({
    where: {
      businessUnitId: { in: unitIds },
      ...(filters.counterId ? { counterId: filters.counterId } : {}),
      ...(filters.from || filters.to
        ? { saleDate: { ...(filters.from ? { gte: toDbDate(filters.from) } : {}), ...(filters.to ? { lte: toDbDate(filters.to) } : {}) } }
        : {}),
    },
    include: saleInclude,
    orderBy: { soldAt: "desc" },
    take: filters.take ?? 5000,
  });
  const orders = await ordersOf(rows);
  return rows.map((r) => saleDto(r, r.orderId ? orders.get(r.orderId) : undefined));
}

/**
 * The cashier's own discounts (typed on lines and on the bill, not offers from POS setup)
 * above 15% of the bill before them need the manager PIN.
 */
export function needsDiscountApproval(priced: { subtotal: number; manualDiscount: number; lines: { discount: number; productDiscount: number }[] }): boolean {
  const lineManual = priced.lines.reduce((t, l) => t + Math.max(0, l.discount - l.productDiscount), 0);
  const cashierDiscount = lineManual + priced.manualDiscount;
  const base = priced.subtotal + lineManual;
  return cashierDiscount > base * 0.15 + 0.01;
}

/** Completes a counter sale: the items leave the counter's warehouse at once. */
export async function createSale(
  actor: Actor,
  raw: unknown,
  deviceToken: string | null = null,
  opts: {
    orderId?: string;
    /** Runs inside the sale's transaction, so follow-up writes (closing the order) commit or roll back with it. */
    afterSale?: (tx: Prisma.TransactionClient, sale: { id: string }) => Promise<void>;
  } = {},
): Promise<PosSale> {
  const input = saleSchema.parse(raw);
  const counter = await requireCounter(actor, input.counterId);
  if (!counter.isActive) throw badRequest(`${counter.name} is inactive.`);
  await assertCounterDevice(counter, deviceToken);

  const created = await db().$transaction(async (tx) => {
    // The sale counts toward the cash session open at this counter (if any).
    await lockCounter(tx, counter.id);
    if (input.clientRef) {
      const known = await tx.posSale.findUnique({ where: { clientRef: input.clientRef } });
      if (known) {
        if (known.counterId !== counter.id || known.businessUnitId !== counter.businessUnitId) throw badRequest("This bill request belongs to another counter.");
        return known;
      }
    }
    const session = await tx.posSession.findFirst({ where: { counterId: counter.id, status: "OPEN" }, select: { id: true } });
    // Vouchers and OTPs are spent once: hold them while this sale is priced and saved.
    if (input.voucherCode || input.redeemPoints) await lockPromotionUsage(tx, counter.businessUnitId);
    const priced = await priceSale(tx, counter.businessUnitId, input);
    if (needsDiscountApproval(priced)) {
      await assertManagerPin(tx, counter.businessUnitId, input.managerPin, "apply a discount above 15%");
    }
    const settled = resolvePaymentSplits(input.paymentSplits, input.paymentMethod, input.paidAmount, priced.amountDue);
    if (settled.paidAmount + 0.005 < priced.amountDue) throw badRequest(`The customer has to pay ${priced.amountDue.toFixed(2)}.`);
    const hasDue = settled.netSplits.some((s) => s.method === "DUE" && s.amount > 0.004) || settled.primaryMethod === "DUE";
    // The VOUCHER part of the bill; with a gift card code it is taken off the card.
    const voucherPaid = settled.netSplits.length > 0
      ? settled.netSplits.filter((s) => s.method === "VOUCHER").reduce((t, s) => t + s.amount, 0)
      : settled.primaryMethod === "VOUCHER" ? priced.amountDue : 0;
    if (input.giftCardCode && voucherPaid < 0.005) throw badRequest("Choose Voucher / gift card as the payment to use the gift card.");
    if (hasDue && !input.customerName?.trim() && !input.customerMobile?.trim()) {
      throw badRequest("Enter the customer's name or mobile number for a Due / Credit sale.");
    }
    const [items, recipeMap] = await Promise.all([
      tx.item.findMany({
        where: { id: { in: [...new Set(input.lines.map((l) => l.itemId))] }, businessUnitId: counter.businessUnitId },
        select: { id: true, name: true, itemType: true, purchasePrice: true },
      }),
      recipesForUnit(tx, counter.businessUnitId),
    ]);

    await lockWarehouse(tx, counter.warehouseId);
    // Service items (restaurant dishes, services) are sold without stock; retail items must be on hand.
    const service = new Set(items.filter((i) => isServiceItem(i.itemType)).map((i) => i.id));
    const names = new Map(items.map((i) => [i.id, i.name]));
    const needs = new Map<string, number>();
    for (const l of input.lines) if (!service.has(l.itemId)) needs.set(l.itemId, (needs.get(l.itemId) ?? 0) + l.qty);

    // Recipe BOM: the dish's raw kitchen ingredients leave stock too (even when the dish itself is Service).
    let recipeCost = 0;
    const costByItem: Record<string, number> = {};
    for (const l of input.lines) {
      const item = items.find((i) => i.id === l.itemId);
      costByItem[l.itemId] = (costByItem[l.itemId] ?? 0) + (item && !isServiceItem(item.itemType) ? l.qty * num(item.purchasePrice) : 0);
    }
    const allIngredientIds = new Set<string>();
    for (const l of input.lines) for (const ing of recipeMap.get(l.itemId) ?? []) allIngredientIds.add(ing.itemId);
    if (allIngredientIds.size > 0) {
      const ingItems = await tx.item.findMany({
        where: { id: { in: [...allIngredientIds] }, businessUnitId: counter.businessUnitId },
        select: { id: true, name: true, itemType: true, purchasePrice: true },
      });
      const ingById = new Map(ingItems.map((i) => [i.id, i]));
      for (const l of input.lines) {
        for (const ing of recipeMap.get(l.itemId) ?? []) {
          const item = ingById.get(ing.itemId);
          const unitCost = item ? num(item.purchasePrice) : (ing.unitCost ?? 0);
          // Ingredients of another unit or of Service type carry no stock here.
          if (!item || isServiceItem(item.itemType)) continue;
          recipeCost += l.qty * ing.qty * unitCost;
          costByItem[l.itemId] = (costByItem[l.itemId] ?? 0) + l.qty * ing.qty * unitCost;
          names.set(item.id, item.name);
          needs.set(ing.itemId, (needs.get(ing.itemId) ?? 0) + l.qty * ing.qty);
        }
      }
    }
    // Dishes and their ingredients are checked together, so ingredient stock cannot go below zero.
    await assertStockAvailable(tx, counter.warehouseId, needs, names);

    const date = today();
    const number = await officeDocumentNumber(tx, { businessUnitId: counter.businessUnitId, officeId: await warehouseOfficeId(tx, counter.warehouseId), docType: "POS_SALE", prefix: "POS-", date });
    const sale = await tx.posSale.create({
      data: {
        clientRef: input.clientRef,
        businessUnitId: counter.businessUnitId,
        counterId: counter.id,
        warehouseId: counter.warehouseId,
        number,
        saleDate: toDbDate(date),
        customerName: input.customerName ?? null,
        customerMobile: input.customerMobile ?? null,
        tableRef: input.tableRef ?? null,
        subtotal: priced.subtotal,
        discount: priced.discount,
        vatPercent: priced.vatPercent,
        vatAmount: priced.vatAmount,
        total: priced.total,
        paidAmount: settled.paidAmount,
        changeAmount: settled.changeAmount,
        paymentMethod: settled.primaryMethod,
        voucherCode: priced.usage.voucherCode ?? null,
        sessionId: session?.id ?? null,
        orderId: opts.orderId ?? null,
        promotions: {
          applied: priced.promotions,
          specialDiscount: priced.specialDiscount,
          manualDiscount: priced.manualDiscount,
          voucherAmount: priced.voucherAmount,
          pointsRedeemed: priced.pointsRedeemed,
          pointsAmount: priced.pointsAmount,
          pointsEarned: priced.pointsEarned,
          amountDue: priced.amountDue,
          // Freeze the cost at sale time; later item/recipe price changes must not rewrite history.
          stockCost: Math.round(Object.values(costByItem).reduce((sum, value) => sum + value, 0) * 100) / 100,
          costByItem,
          ...(input.orderType ? { orderType: input.orderType } : {}),
          ...(recipeCost > 0 ? { recipeCost: Math.round(recipeCost * 100) / 100 } : {}),
          ...(input.paymentSplits && input.paymentSplits.length > 0
            ? { paymentSplits: settled.rawSplits, netPaymentSplits: settled.netSplits }
            : {}),
          // Lines sold without VAT (VAT discount), for the VAT reports.
          exemptItemIds: priced.lines.filter((l) => l.vatExempt).map((l) => l.itemId),
        } as unknown as Prisma.InputJsonObject,
        createdBy: actorName(actor),
        lines: {
          create: priced.lines.map((l, i) => ({
            lineNo: i + 1,
            itemId: l.itemId,
            qty: l.qty,
            rate: l.rate,
            discount: l.discount,
            amount: l.amount,
          })),
        },
      },
    });
    await tx.stockEntry.createMany({
      data: [...needs].map(([itemId, qty]) => ({
        businessUnitId: counter.businessUnitId,
        warehouseId: counter.warehouseId,
        itemId,
        qty: -qty,
        source: "POS_SALE" as const,
        sourceId: sale.id,
        postingDate: toDbDate(date),
        remarks: number,
        createdBy: actorName(actor),
      })),
    });
    await commitPromotionUsage(tx, priced, actorName(actor));
    if (input.giftCardCode) {
      await redeemGiftCard(tx, {
        businessUnitId: counter.businessUnitId,
        code: input.giftCardCode,
        amount: voucherPaid,
        saleId: sale.id,
        reference: number,
        counterId: counter.id,
        sessionId: session?.id ?? null,
        by: actorName(actor),
      });
    }
    if (opts.afterSale) await opts.afterSale(tx, sale);
    return sale;
  });
  invalidateDueLedger(counter.businessUnitId);
  return getSale(actor, created.id);
}

/** Prices a cart the way the sale will be charged (shown on the terminal before payment). */
export async function quoteSale(actor: Actor, raw: unknown): Promise<PosQuote> {
  const input = quoteSchema.parse(raw);
  const counter = await requireCounter(actor, input.counterId);
  return db().$transaction(async (tx) => {
    const priced = await priceSale(tx, counter.businessUnitId, input);
    const balance = input.customerMobile ? await pointsBalance(tx, counter.businessUnitId, input.customerMobile) : null;
    const { usage: _usage, taxable: _taxable, ...quote } = priced;
    return { ...quote, pointsBalance: balance };
  });
}

export async function getSale(actor: Actor, id: string): Promise<PosSale> {
  const unitIds = await scopedBusinessUnitIds(actor);
  const sale = await db().posSale.findFirst({ where: { id, businessUnitId: { in: unitIds } }, include: saleInclude });
  if (!sale) throw notFound("Sale");
  return saleDto(sale, sale.orderId ? (await ordersOf([sale])).get(sale.orderId) : undefined);
}

/** Voids a sale: the items go back into the counter's warehouse. */
export async function voidSale(actor: Actor, id: string, raw: unknown): Promise<PosSale> {
  const { reason, managerPin } = voidSchema.parse(raw);
  const sale = await getSale(actor, id);
  if (sale.status === "VOIDED") throw badRequest(`${sale.number} is already voided.`);
  const row = await db().posSale.findUniqueOrThrow({
    where: { id },
    select: {
      businessUnitId: true,
      warehouseId: true,
      counterId: true,
      promotions: true,
      sessionId: true,
      paymentMethod: true,
      paidAmount: true,
      changeAmount: true,
      total: true,
      session: { select: { status: true } },
    },
  });
  await assertManagerPin(db(), row.businessUnitId, managerPin, "void a completed bill");
  await db().$transaction(async (tx) => {
    await lockDueLedger(tx, row.businessUnitId);
    await lockCounter(tx, row.counterId);
    const due = saleMethodBreakdown({ ...sale, promotions: row.promotions }).DUE;
    if (due > 0) {
      const key = (sale.customerMobile || sale.customerName || "").replace(/\s+/g, "").toLowerCase();
      const customer = (await dueLedgerForUnit(row.businessUnitId, { tx })).find((c) => c.mobile.replace(/\s+/g, "").toLowerCase() === key);
      if (customer && customer.collectedTotal > customer.dueTotal - due + 0.005) throw badRequest("This Due bill has collections against it. Reconcile the collections before voiding it.");
    }
    // Only one void wins: the status check and the update happen together.
    const flipped = await tx.posSale.updateMany({
      where: { id, status: "COMPLETED" },
      data: { status: "VOIDED", voidReason: reason, voidedBy: actorName(actor), voidedAt: new Date() },
    });
    if (flipped.count === 0) throw badRequest(`${sale.number} is already voided.`);
    // A bill with credit notes cannot be voided: the void would put the returned items back twice.
    const credit = await tx.posSaleReturn.findFirst({ where: { saleId: id }, select: { number: true } });
    if (credit) throw badRequest(`${sale.number} has a return (${credit.number}). Return the remaining items instead of voiding.`);
    // A sale of a closed shift: that shift's Z report is final, so the cash handed back leaves
    // the drawer of the shift open now (a Cash Out there). Same-shift voids need nothing: the
    // shift's totals leave voided sales out.
    const cashBack = Math.round(saleMethodBreakdown(row).CASH * 100) / 100;
    if (cashBack > 0.004 && row.session?.status === "CLOSED") {
      await tx.$queryRaw`SELECT id FROM pos_counters WHERE id = ${row.counterId}::uuid FOR UPDATE`;
      const open = await tx.posSession.findFirst({ where: { counterId: row.counterId, status: "OPEN" }, select: { number: true } });
      if (!open) throw badRequest(`${sale.number} was sold in a shift that is closed now. Open a shift at ${sale.counterName} first, so the ${cashBack.toFixed(2)} cash refund is counted in its drawer.`);
      await tx.posActivityLog.create({
        data: {
          businessUnitId: row.businessUnitId,
          counterId: row.counterId,
          type: "CASH_OUT",
          amount: cashBack,
          reference: open.number,
          saleId: id,
          reason: `Refund for void ${sale.number}`.slice(0, 300),
          actor: actorName(actor),
        },
      });
    }
    await releasePromotionUsage(tx, row.businessUnitId, row.promotions, actorName(actor));
    await restoreGiftCards(tx, id, `Void ${sale.number}`, actorName(actor));
    await tx.posActivityLog.create({
      data: {
        businessUnitId: row.businessUnitId,
        counterId: row.counterId,
        type: "SALE_VOID",
        qty: sale.lines.reduce((t, l) => t + l.qty, 0),
        amount: sale.total,
        customer: sale.customerName || sale.customerMobile || null,
        reference: sale.number,
        saleId: id,
        reason,
        actor: actorName(actor),
      },
    });
    // Put back exactly what the sale took out (service items never left stock).
    const moved = await tx.stockEntry.groupBy({ by: ["itemId"], where: { source: "POS_SALE", sourceId: id }, _sum: { qty: true } });
    const qty = new Map<string, number>();
    for (const m of moved) if (num(m._sum.qty) < 0) qty.set(m.itemId, -num(m._sum.qty));
    await tx.stockEntry.createMany({
      data: [...qty].map(([itemId, q]) => ({
        businessUnitId: row.businessUnitId,
        warehouseId: row.warehouseId,
        itemId,
        qty: q,
        source: "POS_RETURN" as const,
        sourceId: id,
        postingDate: toDbDate(today()),
        remarks: `Void ${sale.number}`,
        createdBy: actorName(actor),
      })),
    });
  });
  invalidateDueLedger(row.businessUnitId);
  return getSale(actor, id);
}

/** Active tables of the counter's floors (all floors when the counter names none). */
export async function counterTables(actor: Actor, counterId: string): Promise<PosTable[]> {
  return tablesOfCounter(await requireCounter(actor, counterId));
}

/** The active tables on the counter's floors (all floors when the counter names none). */
export async function tablesOfCounter(counter: { businessUnitId: string; floorName: string | null }): Promise<PosTable[]> {
  const floors = (counter.floorName ?? "")
    .split(",")
    .map((f) => f.trim().toLowerCase())
    .filter(Boolean);
  const rows = await setupRecordsForUnit(db(), counter.businessUnitId, "TABLE");
  return rows
    .filter((t) => t.isActive !== false)
    .filter((t) => floors.length === 0 || floors.includes(String(t.floorName ?? "").trim().toLowerCase()))
    .map((t) => ({
      id: t.id,
      tableName: String(t.tableName ?? ""),
      floorName: String(t.floorName ?? ""),
      capacity: Number(t.capacity) || 0,
      status: String(t.status ?? "Available"),
    }))
    .filter((t) => t.tableName);
}

/** Items a counter can sell, with their price (including outlet overrides) and the stock in its warehouse. */
export async function catalogOfCounter(counter: { id?: string; businessUnitId: string; warehouseId: string }) {
  const [items, stock, overrides] = await Promise.all([
    db().item.findMany({
      where: { businessUnitId: counter.businessUnitId, isActive: true },
      select: { id: true, code: true, barcode: true, name: true, imageUrl: true, uom: true, itemType: true, salesRate: true, category: { select: { name: true } } },
      orderBy: { name: "asc" },
    }),
    db().stockEntry.groupBy({ by: ["itemId"], where: { warehouseId: counter.warehouseId }, _sum: { qty: true } }),
    counter.id ? setupRecordsForUnit(db(), counter.businessUnitId, "OUTLET_OVERRIDE") : Promise.resolve([]),
  ]);
  const onHand = new Map(stock.map((s) => [s.itemId, Math.round(num(s._sum.qty) * 1000) / 1000]));
  const overrideMap = new Map<string, { price?: number; available: boolean }>();
  for (const ov of overrides) {
    if (ov.status === "Inactive" || ov.counterId !== counter.id) continue;
    const itemId = String(ov.itemId ?? "");
    if (!itemId) continue;
    const price = typeof ov.overridePrice === "number" && Number.isFinite(ov.overridePrice) && ov.overridePrice >= 0 ? ov.overridePrice : undefined;
    overrideMap.set(itemId, { price, available: ov.available !== false });
  }
  return items
    .filter((i) => overrideMap.get(i.id)?.available !== false)
    .map((i) => {
      const service = isServiceItem(i.itemType);
      const ov = overrideMap.get(i.id);
      return {
        id: i.id,
        code: i.code,
        barcode: i.barcode ?? null,
        name: i.name,
        imageUrl: i.imageUrl ?? null,
        uom: i.uom,
        category: i.category?.name ?? "Uncategorised",
        rate: ov?.price !== undefined ? ov.price : num(i.salesRate),
        isService: service,
        inStock: service ? 999_999 : (onHand.get(i.id) ?? 0),
      };
    });
}

export async function counterCatalog(actor: Actor, counterId: string) {
  return catalogOfCounter(await requireCounter(actor, counterId));
}
