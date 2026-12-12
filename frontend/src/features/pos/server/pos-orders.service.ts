import type { Prisma } from "@/generated/prisma/client";
import { randomUUID } from "node:crypto";
import { badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { officeDocumentNumber, warehouseOfficeId } from "@/features/sales/lib/sequence";
import { POS_PAYMENT_METHODS, type PosSale } from "../schemas/pos.schema";
import { saleMethodBreakdown } from "../lib/payment-splits";
import { dhakaDayEnd, dhakaDayStart, dhakaToday } from "../lib/dhaka-date";
import { POS_PROTOCOL } from "../lib/pos-protocol";
import {
  billOrderSchema,
  cancelOrderSchema,
  mergeOrderSchema,
  closeSessionSchema,
  collectDueSchema,
  createOrderSchema,
  openSessionSchema,
  ORDER_TYPE_LABELS,
  sessionCashSchema,
  ticketStatusSchema,
  updateOrderSchema,
  type PosCashMovementDto,
  type PosOrderDto,
  type PosOrderType,
  type PosSessionDto,
  type PosSessionTotals,
  type PosTableStatus,
  type PosTicketDto,
  type PosTicketStatus,
} from "../schemas/pos-orders.schema";
import { assertManagerPin, dueLedgerForUnit, getPosRuntimeConfig, getRawPosConfig, invalidateDueLedger } from "./pos-config.service";
import { assertCounterDevice } from "./pos-devices.service";
import { catalogOfCounter, createSale, getSale, listSales, requireCounter, tablesOfCounter } from "./pos.service";
import { lockCounter, lockDueLedger } from "./pos-locks";
import { activeBookingsByTable } from "./pos-reservations.service";
export { lockCounter } from "./pos-locks";

/**
 * Restaurant / counter flow on top of POS sales:
 *  - Cash sessions: a cashier opens the counter with a float and closes it with a count.
 *  - Orders: Pay Later (dine-in tabs, pick up, delivery) and held carts, kept on the server
 *    so every terminal and the ERP see them; billing an order makes a normal POS sale.
 *  - Kitchen tickets (KOT): order lines sent to the kitchen, tracked Queued → Preparing → Ready → Served.
 */

type Tx = Prisma.TransactionClient;
const num = (value: unknown) => Number(value ?? 0);
const round2 = (n: number) => Math.round(n * 100) / 100;
const actorName = (actor: Actor) => (actor.name ?? actor.id).slice(0, 150);
/** POS business days are Bangladesh calendar days, not UTC ones. */
const today = () => dhakaToday();
const OPEN_STATES = ["OPEN", "HELD"];
/** A BILLING claim this old is abandoned (a sale transaction times out after 20 s). */
const BILLING_STALE_MS = 2 * 60_000;

// ── Cash sessions ────────────────────────────────────────────────────────────

async function sessionTotals(
  client: Tx | ReturnType<typeof db>,
  sessionId: string,
  meta?: { counterId: string; number: string },
): Promise<PosSessionTotals> {
  const [sales, orders, cashRows, credits, cardSales] = await Promise.all([
    client.posSale.findMany({
      where: { sessionId },
      select: { status: true, total: true, paidAmount: true, changeAmount: true, paymentMethod: true, discount: true, vatAmount: true, promotions: true },
    }),
    client.posOrder.findMany({ where: { sessionId, status: { in: OPEN_STATES } }, select: { lines: { select: { qty: true, rate: true } } } }),
    meta
      ? client.posActivityLog.findMany({
          where: { counterId: meta.counterId, type: { in: ["CASH_IN", "CASH_OUT", "DUE_COLLECTION"] }, reference: meta.number },
          orderBy: { createdAt: "desc" },
          select: { id: true, type: true, amount: true, reason: true, customer: true, actor: true, createdAt: true },
        })
      : Promise.resolve([]),
    client.posSaleReturn.findMany({ where: { sessionId }, select: { refundMethod: true, refundAmount: true } }),
    client.posGiftCardTxn.findMany({ where: { sessionId, type: "ISSUE" }, select: { amount: true, paymentMethod: true } }),
  ]);
  const byMethod = Object.fromEntries(POS_PAYMENT_METHODS.map((m) => [m, 0])) as PosSessionTotals["byMethod"];
  const t = { saleCount: 0, salesTotal: 0, voidCount: 0, voidTotal: 0, discountTotal: 0, vatTotal: 0 };
  for (const s of sales) {
    const promo = (s.promotions && typeof s.promotions === "object" && !Array.isArray(s.promotions) ? s.promotions : {}) as { amountDue?: number };
    const due = promo.amountDue === undefined ? num(s.total) : num(promo.amountDue);
    if (s.status === "VOIDED") {
      t.voidCount += 1;
      t.voidTotal += due;
      continue;
    }
    t.saleCount += 1;
    t.salesTotal += due;
    t.discountTotal += num(s.discount);
    t.vatTotal += num(s.vatAmount);
    const breakdown = saleMethodBreakdown(s);
    for (const m of POS_PAYMENT_METHODS) byMethod[m] += breakdown[m];
  }
  // Money back for part returns leaves the drawer / card / MFS takings; store credit moves no money.
  let returnTotal = 0;
  for (const c of credits) {
    returnTotal += num(c.refundAmount);
    if (c.refundMethod !== "VOUCHER") byMethod[c.refundMethod] -= num(c.refundAmount);
  }
  // Gift cards sold here brought money in.
  let giftCardTotal = 0;
  for (const g of cardSales) {
    giftCardTotal += num(g.amount);
    byMethod[g.paymentMethod ?? "CASH"] += num(g.amount);
  }
  for (const m of POS_PAYMENT_METHODS) byMethod[m] = round2(byMethod[m]);
  let cashIn = 0;
  let cashOut = 0;
  let dueCashCollected = 0;
  const cashMovements: PosCashMovementDto[] = [];
  for (const c of cashRows) {
    const amt = round2(num(c.amount));
    if (c.type === "DUE_COLLECTION") {
      if ((c.reason ?? "").startsWith("CASH")) dueCashCollected += amt;
      continue;
    }
    if (c.type === "CASH_IN") cashIn += amt;
    else cashOut += amt;
    cashMovements.push({
      id: c.id,
      type: c.type === "CASH_IN" ? "CASH_IN" : "CASH_OUT",
      amount: amt,
      reason: c.reason ?? "",
      actor: c.actor,
      createdAt: c.createdAt.toISOString(),
    });
  }
  return {
    saleCount: t.saleCount,
    salesTotal: round2(t.salesTotal),
    byMethod,
    voidCount: t.voidCount,
    voidTotal: round2(t.voidTotal),
    discountTotal: round2(t.discountTotal),
    vatTotal: round2(t.vatTotal),
    openOrders: orders.length,
    openOrdersTotal: round2(orders.reduce((sum, o) => sum + o.lines.reduce((s, l) => s + num(l.qty) * num(l.rate), 0), 0)),
    cashIn: round2(cashIn),
    cashOut: round2(cashOut),
    dueCashCollected: round2(dueCashCollected),
    returnCount: credits.length,
    returnTotal: round2(returnTotal),
    giftCardCount: cardSales.length,
    giftCardTotal: round2(giftCardTotal),
    cashMovements,
  };
}

/** Cash that should be in the drawer: float + net cash sales + cash in − cash out + Due collected in cash. */
function drawerCash(openingCash: number, totals: PosSessionTotals) {
  return round2(openingCash + totals.byMethod.CASH + (totals.cashIn ?? 0) - (totals.cashOut ?? 0) + (totals.dueCashCollected ?? 0));
}

type SessionRow = Prisma.PosSessionGetPayload<{ include: { counter: { select: { name: true } } } }>;

function sessionDto(s: SessionRow, totals: PosSessionTotals): PosSessionDto {
  const closing = s.closingCash === null ? null : num(s.closingCash);
  const expected = s.expectedCash === null ? null : num(s.expectedCash);
  return {
    id: s.id,
    number: s.number,
    counterId: s.counterId,
    counterName: s.counter.name,
    status: s.status === "CLOSED" ? "CLOSED" : "OPEN",
    openingCash: num(s.openingCash),
    openingNote: s.openingNote,
    openedBy: s.openedBy,
    openedAt: s.openedAt.toISOString(),
    closingCash: closing,
    expectedCash: expected,
    variance: closing !== null && expected !== null ? round2(closing - expected) : null,
    closingNote: s.closingNote,
    closedBy: s.closedBy,
    closedAt: s.closedAt?.toISOString() ?? null,
    totals,
  };
}

/** Closed sessions keep the totals frozen at closing; open ones are worked out live. */
async function totalsOf(s: SessionRow): Promise<PosSessionTotals> {
  if (s.status === "CLOSED" && s.summary && typeof s.summary === "object") return s.summary as unknown as PosSessionTotals;
  return sessionTotals(db(), s.id, { counterId: s.counterId, number: s.number });
}

/** The session open at a counter now, with live totals; null when the counter is closed. */
export async function currentSession(actor: Actor, counterId: string, verified?: boolean): Promise<PosSessionDto | null> {
  if (!verified) await requireCounter(actor, counterId);
  const row = await db().posSession.findFirst({ where: { counterId, status: "OPEN" }, include: { counter: { select: { name: true } } } });
  return row ? sessionDto(row, await totalsOf(row)) : null;
}

export async function openSession(actor: Actor, raw: unknown, deviceToken: string | null = null): Promise<PosSessionDto> {
  const input = openSessionSchema.parse(raw);
  const counter = await requireCounter(actor, input.counterId);
  if (!counter.isActive) throw badRequest(`${counter.name} is inactive.`);
  await assertCounterDevice(counter, deviceToken);
  const created = await db().$transaction(async (tx) => {
    await lockCounter(tx, counter.id);
    const open = await tx.posSession.findFirst({ where: { counterId: counter.id, status: "OPEN" }, select: { number: true, openedBy: true } });
    if (open) throw badRequest(`${counter.name} already has an open session (${open.number}, opened by ${open.openedBy}). Close it first.`);
    const number = await officeDocumentNumber(tx, { businessUnitId: counter.businessUnitId, officeId: await warehouseOfficeId(tx, counter.warehouseId), docType: "POS_SESSION", prefix: "SES-", date: today() });
    return tx.posSession.create({
      data: {
        businessUnitId: counter.businessUnitId,
        counterId: counter.id,
        number,
        openingCash: input.openingCash,
        openingNote: input.openingNote,
        openedBy: actorName(actor),
      },
      include: { counter: { select: { name: true } } },
    });
  });
  return sessionDto(created, await sessionTotals(db(), created.id));
}

/** Closes the counter's session: counts the cash, freezes the totals for the Z report. */
export async function closeSession(actor: Actor, raw: unknown, deviceToken: string | null = null): Promise<PosSessionDto> {
  const input = closeSessionSchema.parse(raw);
  const counter = await requireCounter(actor, input.counterId);
  await assertCounterDevice(counter, deviceToken);
  const closed = await db().$transaction(async (tx) => {
    await lockCounter(tx, counter.id);
    const open = await tx.posSession.findFirst({ where: { counterId: counter.id, status: "OPEN" } });
    if (!open) throw badRequest(`${counter.name} has no open session.`);
    const totals = await sessionTotals(tx, open.id, { counterId: counter.id, number: open.number });
    const expectedCash = drawerCash(num(open.openingCash), totals);
    return tx.posSession.update({
      where: { id: open.id },
      data: {
        status: "CLOSED",
        closingCash: input.closingCash,
        closingNote: input.closingNote,
        expectedCash,
        summary: totals as unknown as Prisma.InputJsonObject,
        closedBy: actorName(actor),
        closedAt: new Date(),
      },
      include: { counter: { select: { name: true } } },
    });
  });
  return sessionDto(closed, await totalsOf(closed));
}

/** Records a Cash In or petty Cash Out drawer movement inside the counter's active open shift. */
export async function recordSessionCash(actor: Actor, raw: unknown, deviceToken: string | null = null): Promise<PosSessionDto> {
  const input = sessionCashSchema.parse(raw);
  const counter = await requireCounter(actor, input.counterId);
  await assertCounterDevice(counter, deviceToken);
  await db().$transaction(async (tx) => {
    // Locked so two Cash Outs at once cannot both pass the drawer check.
    await lockCounter(tx, counter.id);
    const open = await tx.posSession.findFirst({ where: { counterId: counter.id, status: "OPEN" }, select: { id: true, number: true, openingCash: true } });
    if (!open) throw badRequest(`${counter.name} has no open cash session. Open a shift first.`);
    if (input.type === "CASH_OUT") {
      const totals = await sessionTotals(tx, open.id, { counterId: counter.id, number: open.number });
      const inDrawer = drawerCash(num(open.openingCash), totals);
      if (input.amount > inDrawer + 0.005) throw badRequest(`Only ${inDrawer.toFixed(2)} cash is in the drawer.`);
    }
    await tx.posActivityLog.create({
      data: {
        businessUnitId: counter.businessUnitId,
        counterId: counter.id,
        type: input.type,
        amount: input.amount,
        reference: open.number,
        reason: input.reason,
        actor: actorName(actor),
      },
    });
  });
  const updated = await currentSession(actor, counter.id);
  if (!updated) throw notFound("Session");
  return updated;
}

/** Collects an outstanding customer Due / Credit balance at a counter (adds to cash drawer when collected in CASH). */
export async function collectCustomerDue(actor: Actor, raw: unknown, deviceToken: string | null = null) {
  const input = collectDueSchema.parse(raw);
  const counter = await requireCounter(actor, input.counterId);
  await assertCounterDevice(counter, deviceToken);
  await db().$transaction(async (tx) => {
    await lockDueLedger(tx, counter.businessUnitId);
    await lockCounter(tx, counter.id);
    const open = await tx.posSession.findFirst({ where: { counterId: counter.id, status: "OPEN" }, select: { number: true } });
    // Cash taken with no shift open never reaches a drawer count (expected cash is per session).
    if (input.method === "CASH" && !open) throw badRequest(`${counter.name} has no open cash session. Open a shift to collect Due in cash.`);
    const key = input.customerMobile.replace(/\s+/g, "").toLowerCase();
    const owed = (await dueLedgerForUnit(counter.businessUnitId, { tx })).find((c) => c.mobile.replace(/\s+/g, "").toLowerCase() === key);
    if (!owed || owed.balance <= 0.004) throw badRequest("This customer has no outstanding Due balance.");
    if (input.amount > owed.balance + 0.005) throw badRequest(`The customer owes only ${owed.balance.toFixed(2)}.`);
    const reason = input.note ? `${input.method} · ${input.note}` : input.method;
    await tx.posActivityLog.create({
      data: {
        businessUnitId: counter.businessUnitId,
        counterId: counter.id,
        type: "DUE_COLLECTION",
        amount: input.amount,
        customer: input.customerMobile,
        reference: open?.number ?? input.method,
        reason,
        actor: actorName(actor),
      },
    });
  });
  invalidateDueLedger(counter.businessUnitId);
  const [session, dueCustomers] = await Promise.all([currentSession(actor, counter.id, true), dueLedgerForUnit(counter.businessUnitId)]);
  return { session, dueCustomers };
}

export async function listSessions(
  actor: Actor,
  filters: { from?: string; to?: string; counterId?: string; status?: string } = {},
): Promise<PosSessionDto[]> {
  const unitIds = await scopedBusinessUnitIds(actor);
  const range =
    filters.from || filters.to
      ? {
          openedAt: {
            ...(filters.from ? { gte: dhakaDayStart(filters.from) } : {}),
            ...(filters.to ? { lt: dhakaDayEnd(filters.to) } : {}),
          },
        }
      : {};
  const rows = await db().posSession.findMany({
    where: {
      businessUnitId: { in: unitIds },
      ...(filters.counterId ? { counterId: filters.counterId } : {}),
      ...(filters.status === "OPEN" || filters.status === "CLOSED" ? { status: filters.status } : {}),
      ...range,
    },
    include: { counter: { select: { name: true } } },
    orderBy: { openedAt: "desc" },
    take: 500,
  });
  return Promise.all(rows.map(async (r) => sessionDto(r, await totalsOf(r))));
}

export async function getSession(actor: Actor, id: string): Promise<PosSessionDto> {
  const unitIds = await scopedBusinessUnitIds(actor);
  const row = await db().posSession.findFirst({ where: { id, businessUnitId: { in: unitIds } }, include: { counter: { select: { name: true } } } });
  if (!row) throw notFound("Session");
  return sessionDto(row, await totalsOf(row));
}

// ── Orders ───────────────────────────────────────────────────────────────────

export const orderInclude = {
  counter: { select: { name: true } },
  lines: { orderBy: { lineNo: "asc" }, include: { ticket: { select: { number: true, status: true } } } },
} satisfies Prisma.PosOrderInclude;
type OrderRow = Prisma.PosOrderGetPayload<{ include: typeof orderInclude }>;

async function itemInfo(itemIds: string[]) {
  const items = await db().item.findMany({
    where: { id: { in: [...new Set(itemIds)] } },
    select: { id: true, code: true, name: true, category: { select: { name: true } } },
  });
  return new Map(items.map((i) => [i.id, { code: i.code, name: i.name, category: i.category?.name ?? "Uncategorised" }]));
}

export function tablesOf(value: unknown): { id: string; name: string }[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((t): t is { id: unknown; name: unknown } => !!t && typeof t === "object")
    .map((t) => ({ id: String(t.id ?? ""), name: String(t.name ?? "") }))
    .filter((t) => t.id && t.name);
}

export async function orderDtos(rows: OrderRow[]): Promise<PosOrderDto[]> {
  const info = await itemInfo(rows.flatMap((r) => r.lines.map((l) => l.itemId)));
  return rows.map((o) => {
    const lines = o.lines.map((l) => {
      const item = info.get(l.itemId);
      const qty = num(l.qty);
      const rate = num(l.rate);
      return {
        id: l.id,
        itemId: l.itemId,
        itemCode: item?.code ?? "",
        itemName: item?.name ?? "Unknown item",
        category: item?.category ?? "Uncategorised",
        qty,
        rate,
        amount: round2(qty * rate),
        note: l.note,
        ticketId: l.ticketId,
        ticketNumber: l.ticket?.number ?? null,
        kitchenStatus: (l.ticket?.status as PosTicketStatus | undefined) ?? null,
      };
    });
    return {
      id: o.id,
      number: o.number,
      counterId: o.counterId,
      counterName: o.counter.name,
      sessionId: o.sessionId,
      orderType: o.orderType as PosOrderType,
      status: o.status as PosOrderDto["status"],
      tables: tablesOf(o.tables),
      tableRef: o.tableRef,
      guestCount: o.guestCount,
      customerName: o.customerName,
      customerMobile: o.customerMobile,
      deliveryAddress: o.deliveryAddress,
      note: o.note,
      saleId: o.saleId,
      cancelReason: o.cancelReason,
      total: round2(lines.reduce((s, l) => s + l.amount, 0)),
      itemCount: lines.reduce((s, l) => s + l.qty, 0),
      pendingCount: lines.filter((l) => !l.ticketId).length,
      createdBy: o.createdBy,
      createdAt: o.createdAt.toISOString(),
      updatedAt: o.updatedAt.toISOString(),
      billedAt: o.billedAt?.toISOString() ?? null,
      lines,
    };
  });
}

export async function listOrders(
  actor: Actor,
  filters: { counterId?: string; statuses?: string[]; from?: string; unitIds?: readonly string[] } = {},
): Promise<PosOrderDto[]> {
  const unitIds = filters.unitIds ? [...filters.unitIds] : await scopedBusinessUnitIds(actor);
  const rows = await db().posOrder.findMany({
    where: {
      businessUnitId: { in: unitIds },
      ...(filters.counterId ? { counterId: filters.counterId } : {}),
      ...(filters.statuses?.length ? { status: { in: filters.statuses } } : {}),
      ...(filters.from ? { createdAt: { gte: dhakaDayStart(filters.from) } } : {}),
    },
    include: orderInclude,
    orderBy: { createdAt: "desc" },
    take: 500,
  });
  return orderDtos(rows);
}

async function requireOrder(actor: Actor, id: string) {
  const unitIds = await scopedBusinessUnitIds(actor);
  const order = await db().posOrder.findFirst({ where: { id, businessUnitId: { in: unitIds } }, include: orderInclude });
  if (!order) throw notFound("Order");
  return order;
}

export async function getOrder(actor: Actor, id: string): Promise<PosOrderDto> {
  return (await orderDtos([await requireOrder(actor, id)]))[0];
}

/** Sale prices from the item master; only active items of the counter's business unit. */
export async function priceLines(businessUnitId: string, lines: { itemId: string; qty: number; note: string | null }[]) {
  const items = await db().item.findMany({
    where: { id: { in: [...new Set(lines.map((l) => l.itemId))] }, businessUnitId, isActive: true },
    select: { id: true, salesRate: true },
  });
  const rate = new Map(items.map((i) => [i.id, num(i.salesRate)]));
  for (const l of lines) if (!rate.has(l.itemId)) throw badRequest("An item on the order is not sold in this business unit.");
  return lines.map((l) => ({ itemId: l.itemId, qty: l.qty, note: l.note, rate: rate.get(l.itemId) ?? 0 }));
}

/** A dine-in table can carry only one running order. */
async function assertTablesFree(tx: Tx, counterId: string, tables: { id: string; name: string }[], exceptOrderId?: string) {
  if (tables.length === 0) return;
  const running = await tx.posOrder.findMany({
    where: { counterId, status: { in: [...OPEN_STATES, "BILLING"] }, orderType: "DINE_IN", ...(exceptOrderId ? { id: { not: exceptOrderId } } : {}) },
    select: { number: true, tables: true },
  });
  const wanted = new Set(tables.map((t) => t.id));
  for (const o of running) {
    const clash = tablesOf(o.tables).find((t) => wanted.has(t.id));
    if (clash) throw badRequest(`Table ${clash.name} already has a running order (${o.number}).`);
  }
}

/**
 * Where an order change comes from. A till prints its own kitchen tokens and, on a Secure
 * counter, must be an activated PC. The Waiter App takes no money, so it needs no device;
 * its tokens are printed by a till of the counter (claimKitchenPrints).
 */
export interface OrderSource {
  waiter?: boolean;
}

/** Sends the order's unsent lines to the kitchen as one ticket; null when nothing was waiting. */
export async function sendPendingToKitchen(tx: Tx, order: { id: string; businessUnitId: string; counterId: string }, actor: Actor, source: OrderSource = {}) {
  const pending = await tx.posOrderLine.findMany({ where: { orderId: order.id, ticketId: null }, select: { id: true } });
  if (pending.length === 0) return null;
  const counter = await tx.posCounter.findUniqueOrThrow({ where: { id: order.counterId }, select: { warehouseId: true } });
  const number = await officeDocumentNumber(tx, { businessUnitId: order.businessUnitId, officeId: await warehouseOfficeId(tx, counter.warehouseId), docType: "POS_KOT", prefix: "KOT-", date: today() });
  const ticket = await tx.posKitchenTicket.create({
    data: {
      businessUnitId: order.businessUnitId,
      counterId: order.counterId,
      orderId: order.id,
      number,
      createdBy: actorName(actor),
      printedAt: source.waiter ? null : new Date(),
    },
  });
  await tx.posOrderLine.updateMany({ where: { id: { in: pending.map((l) => l.id) } }, data: { ticketId: ticket.id } });
  return ticket;
}

export async function createOrder(actor: Actor, raw: unknown, deviceToken: string | null = null, source: OrderSource = {}): Promise<PosOrderDto> {
  const input = createOrderSchema.parse(raw);
  const counter = await requireCounter(actor, input.counterId);
  if (!counter.isActive) throw badRequest(`${counter.name} is inactive.`);
  if (!source.waiter) await assertCounterDevice(counter, deviceToken);
  const lines = await priceLines(counter.businessUnitId, input.lines);
  const tables = input.orderType === "DINE_IN" ? input.tables : [];

  const created = await db().$transaction(async (tx) => {
    await lockCounter(tx, counter.id);
    if (input.clientRef) {
      const known = await tx.posOrder.findUnique({ where: { id: input.clientRef } });
      if (known) {
        if (known.counterId !== counter.id || known.businessUnitId !== counter.businessUnitId) throw badRequest("This order request belongs to another counter.");
        return known;
      }
    }
    await assertTablesFree(tx, counter.id, tables);
    const session = await tx.posSession.findFirst({ where: { counterId: counter.id, status: "OPEN" }, select: { id: true } });
    const number = await officeDocumentNumber(tx, { businessUnitId: counter.businessUnitId, officeId: await warehouseOfficeId(tx, counter.warehouseId), docType: "POS_ORDER", prefix: "ORD-", date: today() });
    const order = await tx.posOrder.create({
      data: {
        ...(input.clientRef ? { id: input.clientRef } : {}),
        businessUnitId: counter.businessUnitId,
        counterId: counter.id,
        sessionId: session?.id ?? null,
        number,
        orderType: input.orderType,
        status: input.hold ? "HELD" : "OPEN",
        tables: tables as unknown as Prisma.InputJsonArray,
        tableRef: tables.map((t) => t.name).join(", ") || null,
        guestCount: input.guestCount ?? null,
        customerName: input.customerName,
        customerMobile: input.customerMobile,
        deliveryAddress: input.orderType === "DELIVERY" ? input.deliveryAddress : null,
        note: input.note,
        createdBy: actorName(actor),
        updatedBy: actorName(actor),
        lines: { create: lines.map((l, i) => ({ lineNo: i + 1, itemId: l.itemId, qty: l.qty, rate: l.rate, note: l.note })) },
      },
    });
    if (input.sendToKitchen && !input.hold) await sendPendingToKitchen(tx, order, actor, source);
    return order;
  });
  return getOrder(actor, created.id);
}

/** Changes a running or held order: details, the lines not yet sent to the kitchen, hold, send to kitchen. */
export async function updateOrder(
  actor: Actor,
  id: string,
  raw: unknown,
  deviceToken: string | null = null,
  source: OrderSource = {},
): Promise<PosOrderDto> {
  const input = updateOrderSchema.parse(raw);
  const order = await requireOrder(actor, id);
  if (!OPEN_STATES.includes(order.status)) throw badRequest(`${order.number} is ${order.status.toLowerCase()} and can no longer change.`);
  const counter = await requireCounter(actor, order.counterId);
  if (!source.waiter) await assertCounterDevice(counter, deviceToken);
  const pending = input.pendingLines ? await priceLines(order.businessUnitId, input.pendingLines) : null;
  const orderType = input.orderType ?? (order.orderType as PosOrderType);
  const tables = orderType === "DINE_IN" ? (input.tables ?? tablesOf(order.tables)) : [];

  await db().$transaction(async (tx) => {
    await lockCounter(tx, order.counterId);
    const fresh = await tx.posOrder.findUniqueOrThrow({ where: { id }, select: { status: true } });
    if (!OPEN_STATES.includes(fresh.status)) throw badRequest(`${order.number} was just ${fresh.status.toLowerCase()} at another terminal.`);
    await assertTablesFree(tx, order.counterId, tables, id);

    if (pending) {
      await tx.posOrderLine.deleteMany({ where: { orderId: id, ticketId: null } });
      const last = await tx.posOrderLine.aggregate({ where: { orderId: id }, _max: { lineNo: true } });
      const start = last._max.lineNo ?? 0;
      if (pending.length > 0) {
        await tx.posOrderLine.createMany({
          data: pending.map((l, i) => ({ orderId: id, lineNo: start + i + 1, itemId: l.itemId, qty: l.qty, rate: l.rate, note: l.note })),
        });
      }
    }
    const lineCount = await tx.posOrderLine.count({ where: { orderId: id } });
    if (lineCount === 0) throw badRequest("An order needs at least one item. Cancel the order instead.");
    const sent = await tx.posOrderLine.count({ where: { orderId: id, ticketId: { not: null } } });
    if (input.hold && sent > 0) throw badRequest("Part of this order is already in the kitchen, so it cannot be put on hold.");

    await tx.posOrder.update({
      where: { id },
      data: {
        orderType,
        tables: tables as unknown as Prisma.InputJsonArray,
        tableRef: tables.map((t) => t.name).join(", ") || null,
        ...(input.guestCount !== undefined ? { guestCount: input.guestCount } : {}),
        ...(input.customerName !== undefined ? { customerName: input.customerName } : {}),
        ...(input.customerMobile !== undefined ? { customerMobile: input.customerMobile } : {}),
        ...(input.deliveryAddress !== undefined ? { deliveryAddress: orderType === "DELIVERY" ? input.deliveryAddress : null } : {}),
        ...(input.note !== undefined ? { note: input.note } : {}),
        ...(input.hold !== undefined ? { status: input.hold ? "HELD" : "OPEN" } : {}),
        updatedBy: actorName(actor),
      },
    });
    if (input.sendToKitchen) {
      await sendPendingToKitchen(tx, { id, businessUnitId: order.businessUnitId, counterId: order.counterId }, actor, source);
      // Food in the kitchen = a running order, not a held cart.
      await tx.posOrder.updateMany({ where: { id, status: "HELD" }, data: { status: "OPEN" } });
    }
  });
  return getOrder(actor, id);
}

/**
 * Merges another running order into this one (two tables of one party → one bill). Every line —
 * sent or not — and every kitchen token moves over, the tables join, and the other order closes
 * as MERGED. Both orders must be open at the same counter.
 */
export async function mergeOrders(actor: Actor, id: string, raw: unknown, deviceToken: string | null = null): Promise<PosOrderDto> {
  const { sourceOrderId } = mergeOrderSchema.parse(raw);
  if (sourceOrderId === id) throw badRequest("Pick a different order to merge.");
  const target = await requireOrder(actor, id);
  const source = await requireOrder(actor, sourceOrderId);
  if (source.counterId !== target.counterId) throw badRequest("Only orders of the same counter can be merged.");
  const counter = await requireCounter(actor, target.counterId);
  await assertCounterDevice(counter, deviceToken);
  await db().$transaction(async (tx) => {
    await lockCounter(tx, target.counterId);
    const fresh = await tx.posOrder.findMany({ where: { id: { in: [id, sourceOrderId] } }, select: { id: true, number: true, status: true } });
    for (const o of fresh) if (!OPEN_STATES.includes(o.status)) throw badRequest(`${o.number} is ${o.status.toLowerCase()} and cannot be merged.`);
    const moving = await tx.posOrderLine.findMany({ where: { orderId: sourceOrderId }, orderBy: { lineNo: "asc" }, select: { id: true } });
    const last = await tx.posOrderLine.aggregate({ where: { orderId: id }, _max: { lineNo: true } });
    const start = last._max.lineNo ?? 0;
    for (const [i, l] of moving.entries()) await tx.posOrderLine.update({ where: { id: l.id }, data: { orderId: id, lineNo: start + i + 1 } });
    await tx.posKitchenTicket.updateMany({ where: { orderId: sourceOrderId }, data: { orderId: id } });
    const seen = new Set<string>();
    const tables = [...tablesOf(target.tables), ...tablesOf(source.tables)].filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)));
    const guests = (target.guestCount ?? 0) + (source.guestCount ?? 0);
    await tx.posOrder.update({
      where: { id },
      data: {
        tables: tables as unknown as Prisma.InputJsonArray,
        tableRef: tables.map((t) => t.name).join(", ") || target.tableRef,
        ...(guests > 0 ? { guestCount: guests } : {}),
        customerName: target.customerName ?? source.customerName,
        customerMobile: target.customerMobile ?? source.customerMobile,
        // Food in the kitchen from either order makes the merged one a running order.
        status: target.status === "HELD" && source.status === "HELD" ? "HELD" : "OPEN",
        updatedBy: actorName(actor),
      },
    });
    await tx.posOrder.update({
      where: { id: sourceOrderId },
      data: { status: "MERGED", tables: [] as unknown as Prisma.InputJsonArray, cancelReason: `Merged into ${target.number}`, updatedBy: actorName(actor) },
    });
    await tx.posActivityLog.create({
      data: {
        businessUnitId: target.businessUnitId,
        counterId: target.counterId,
        type: "ORDER_MERGE",
        reference: target.number,
        reason: `${source.number} (${source.tableRef ?? "no table"}) merged into ${target.number}`,
        actor: actorName(actor),
      },
    });
  });
  return getOrder(actor, id);
}

export async function cancelOrder(actor: Actor, id: string, raw: unknown): Promise<PosOrderDto> {
  const { reason, managerPin } = cancelOrderSchema.parse(raw);
  const order = await requireOrder(actor, id);
  await assertManagerPin(db(), order.businessUnitId, managerPin, "cancel a running order");
  const [dto] = await orderDtos([order]);
  await db().$transaction(async (tx) => {
    const flipped = await tx.posOrder.updateMany({
      where: { id, OR: [{ status: { in: OPEN_STATES } }, { status: "BILLING", updatedAt: { lt: new Date(Date.now() - BILLING_STALE_MS) } }] },
      data: { status: "CANCELLED", cancelReason: reason, cancelledAt: new Date(), updatedBy: actorName(actor) },
    });
    if (flipped.count === 0) throw badRequest(`${order.number} can no longer be cancelled.`);
    await tx.posKitchenTicket.updateMany({ where: { orderId: id, status: { in: ["QUEUED", "PREPARING", "READY"] } }, data: { status: "CANCELLED" } });
    await tx.posActivityLog.create({
      data: {
        businessUnitId: order.businessUnitId,
        counterId: order.counterId,
        type: "ORDER_CANCEL",
        qty: dto.itemCount,
        amount: dto.total,
        customer: order.customerName || order.customerMobile || order.tableRef || null,
        reference: order.number,
        reason,
        actor: actorName(actor),
      },
    });
  });
  return getOrder(actor, id);
}

/** Takes payment for a running order: makes the POS sale (stock leaves now) and closes the order. */
export async function billOrder(
  actor: Actor,
  id: string,
  raw: unknown,
  deviceToken: string | null = null,
): Promise<{ order: PosOrderDto; sale: PosSale }> {
  const input = billOrderSchema.parse(raw);
  const initial = await requireOrder(actor, id);
  const counter = await requireCounter(actor, initial.counterId);
  await assertCounterDevice(counter, deviceToken);
  // Read the lines and claim under the same counter lock used by order edits.
  // A waiter adding a round cannot slip between the snapshot and the claim.
  const claim = await db().$transaction(async (tx) => {
    await lockCounter(tx, counter.id);
    const order = await tx.posOrder.findUniqueOrThrow({ where: { id }, include: orderInclude });
    const known = input.clientRef ? await tx.posSale.findUnique({ where: { clientRef: input.clientRef } }) : null;
    if (known) {
      if (known.orderId !== id || known.counterId !== counter.id) throw badRequest("This bill request belongs to another order.");
      return { order, saleId: known.id };
    }
    if (order.status === "BILLED" && order.saleId && !input.clientRef) return { order, saleId: order.saleId };
    // Only one terminal bills an order: claim it first, give it back if the sale fails.
    // A claim older than BILLING_STALE_MS is left over from a crashed terminal or server and may be
    // taken over: billing commits in one transaction (well under that limit), so nothing is half done.
    const claimed = await tx.posOrder.updateMany({
      where: { id, OR: [{ status: { in: OPEN_STATES } }, { status: "BILLING", updatedAt: { lt: new Date(Date.now() - BILLING_STALE_MS) } }] },
      data: { status: "BILLING" },
    });
    if (claimed.count === 0) throw badRequest(`${order.number} is already billed, cancelled or being billed at another terminal.`);
    return { order, saleId: null };
  });
  const order = claim.order;
  if (claim.saleId) return { order: await getOrder(actor, id), sale: await getSale(actor, claim.saleId) };
  const restoreStatus = OPEN_STATES.includes(order.status) ? order.status : "OPEN";
  let sale: PosSale | null = null;
  let partialBilled = false;
  try {
    const splitRequested = Array.isArray(input.splitLines) && input.splitLines.length > 0;
    const splitByLineId = new Map<string, number>();
    if (splitRequested) {
      const orderLineMap = new Map(order.lines.map((l) => [l.id, num(l.qty)]));
      for (const sp of input.splitLines!) {
        const maxQty = orderLineMap.get(sp.lineId);
        if (maxQty === undefined) throw badRequest("Selected item does not belong to this order.");
        const nextQty = (splitByLineId.get(sp.lineId) ?? 0) + sp.qty;
        if (nextQty > maxQty + 0.001) throw badRequest("Split quantity exceeds ordered quantity.");
        splitByLineId.set(sp.lineId, nextQty);
      }
    }

    const linesToBill: { lineId: string; itemId: string; qty: number; rate: number }[] = [];
    const remainingUpdates: { lineId: string; remainingQty: number }[] = [];

    for (const l of order.lines) {
      const lineQty = num(l.qty);
      const takeQty = splitRequested ? Math.min(lineQty, splitByLineId.get(l.id) ?? 0) : lineQty;
      const rem = round2(lineQty - takeQty);
      if (takeQty > 0.004) linesToBill.push({ lineId: l.id, itemId: l.itemId, qty: takeQty, rate: num(l.rate) });
      if (rem > 0.004) remainingUpdates.push({ lineId: l.id, remainingQty: rem });
    }
    if (linesToBill.length === 0) throw badRequest("Select at least one item to bill.");
    partialBilled = remainingUpdates.length > 0;

    const merged = new Map<string, { itemId: string; qty: number; rate: number }>();
    for (const l of linesToBill) {
      const key = `${l.itemId}:${l.rate}`;
      const cur = merged.get(key);
      if (cur) cur.qty += l.qty;
      else merged.set(key, { itemId: l.itemId, qty: l.qty, rate: l.rate });
    }

    sale = await createSale(
      actor,
      {
        clientRef: input.clientRef,
        counterId: order.counterId,
        customerName: input.customerName ?? order.customerName,
        customerMobile: input.customerMobile ?? order.customerMobile,
        tableRef: order.tableRef ?? `${ORDER_TYPE_LABELS[order.orderType as PosOrderType] ?? "Order"} ${order.number}`,
        discount: input.discount,
        vatPercent: input.vatPercent,
        paymentMethod: input.paymentMethod,
        paidAmount: input.paidAmount,
        paymentSplits: input.paymentSplits,
        voucherCode: input.voucherCode,
        redeemPoints: input.redeemPoints,
        redeemOtp: input.redeemOtp,
        giftCardCode: input.giftCardCode,
        managerPin: input.managerPin,
        orderType: order.orderType as PosOrderType,
        lines: [...merged.values()].map((l) => ({ ...l, discount: 0 })),
      },
      deviceToken,
      {
        orderId: id,
        // The sale and the order change commit together: no billed sale with a still-open order
        // (double billing) and no order stuck in BILLING if this step fails.
        afterSale: async (tx, created) => {
          if (partialBilled) {
            const remSet = new Map(remainingUpdates.map((r) => [r.lineId, r.remainingQty]));
            for (const l of linesToBill) {
              const rem = remSet.get(l.lineId) ?? 0;
              if (rem <= 0.004) await tx.posOrderLine.delete({ where: { id: l.lineId } });
              else await tx.posOrderLine.update({ where: { id: l.lineId }, data: { qty: rem } });
            }
            await tx.posOrder.update({ where: { id }, data: { status: "OPEN", updatedBy: actorName(actor) } });
          } else {
            await tx.posOrder.update({
              where: { id },
              data: { status: "BILLED", saleId: created.id, billedAt: new Date(), updatedBy: actorName(actor) },
            });
          }
        },
      },
    );
    return { order: await getOrder(actor, id), sale };
  } catch (err) {
    // The sale and the order change roll back together, so only an unsaved sale gets here.
    if (!sale) await db().posOrder.updateMany({ where: { id, status: "BILLING" }, data: { status: restoreStatus } });
    throw err;
  }
}

// ── Kitchen tickets ─────────────────────────────────────────────────────────

const ticketInclude = {
  counter: { select: { name: true } },
  order: { select: { number: true, orderType: true, tableRef: true, customerName: true } },
  lines: { orderBy: { lineNo: "asc" }, select: { itemId: true, qty: true, note: true } },
} satisfies Prisma.PosKitchenTicketInclude;

export async function listTickets(
  actor: Actor,
  filters: { counterId?: string; statuses?: string[]; sinceHours?: number; unitIds?: readonly string[]; ticketIds?: string[] } = {},
): Promise<PosTicketDto[]> {
  const unitIds = filters.unitIds ? [...filters.unitIds] : await scopedBusinessUnitIds(actor);
  const statuses = filters.statuses?.length ? filters.statuses : ["QUEUED", "PREPARING", "READY"];
  const since = new Date(Date.now() - (filters.sinceHours ?? 24) * 3_600_000);
  const rows = await db().posKitchenTicket.findMany({
    where: {
      businessUnitId: { in: unitIds },
      ...(filters.ticketIds ? { id: { in: filters.ticketIds } } : {}),
      ...(filters.counterId ? { counterId: filters.counterId } : {}),
      status: { in: statuses },
      createdAt: { gte: since },
    },
    include: ticketInclude,
    orderBy: { createdAt: "asc" },
    take: 300,
  });
  const [info, lateByUnit] = await Promise.all([
    itemInfo(rows.flatMap((r) => r.lines.map((l) => l.itemId))),
    kitchenLateByUnit([...new Set(rows.map((r) => r.businessUnitId))]),
  ]);
  return rows.map((t) => ({
    id: t.id,
    number: t.number,
    status: t.status as PosTicketStatus,
    lateAfterMin: lateByUnit.get(t.businessUnitId) ?? 20,
    counterId: t.counterId,
    counterName: t.counter.name,
    orderId: t.orderId,
    orderNumber: t.order.number,
    orderType: t.order.orderType as PosOrderType,
    tableRef: t.order.tableRef,
    customerName: t.order.customerName,
    createdBy: t.createdBy,
    createdAt: t.createdAt.toISOString(),
    startedAt: t.startedAt?.toISOString() ?? null,
    readyAt: t.readyAt?.toISOString() ?? null,
    servedAt: t.servedAt?.toISOString() ?? null,
    lines: t.lines.map((l) => ({ itemName: info.get(l.itemId)?.name ?? "Unknown item", qty: num(l.qty), note: l.note })),
  }));
}

/** Each unit's kitchen late limit (POS setup), for the units of a ticket list. */
async function kitchenLateByUnit(unitIds: string[]): Promise<Map<string, number>> {
  const configs = await Promise.all(unitIds.map(async (id) => [id, (await getRawPosConfig(db(), id)).kitchenLateMinutes] as const));
  return new Map(configs);
}

const TICKET_FLOW = ["QUEUED", "PREPARING", "READY", "SERVED"] as const;

const NEXT_STAMP: Partial<Record<PosTicketStatus, "startedAt" | "readyAt" | "servedAt">> = {
  PREPARING: "startedAt",
  READY: "readyAt",
  SERVED: "servedAt",
};

export async function setTicketStatus(actor: Actor, id: string, raw: unknown): Promise<PosTicketDto> {
  const { status } = ticketStatusSchema.parse(raw);
  const unitIds = await scopedBusinessUnitIds(actor);
  const ticket = await db().posKitchenTicket.findFirst({ where: { id, businessUnitId: { in: unitIds } }, select: { status: true, number: true, counterId: true } });
  if (!ticket) throw notFound("Kitchen ticket");
  if (ticket.status === "CANCELLED") throw badRequest(`${ticket.number} was cancelled with its order.`);
  // Tickets only move forward (a step may be skipped); they are cancelled only with their order.
  if (status === "CANCELLED") throw badRequest("Cancel the order to cancel its kitchen ticket.");
  const rank = TICKET_FLOW.indexOf(status);
  const current = TICKET_FLOW.indexOf(ticket.status as (typeof TICKET_FLOW)[number]);
  if (rank < current) throw badRequest(`${ticket.number} is already ${ticket.status.toLowerCase()}.`);
  if (rank > current) {
    const stamp = NEXT_STAMP[status];
    // Guarded on the earlier states, so two screens pressing at once cannot move it backwards.
    const moved = await db().posKitchenTicket.updateMany({
      where: { id, status: { in: [...TICKET_FLOW.slice(0, rank)] } },
      data: { status, ...(stamp ? { [stamp]: new Date() } : {}) },
    });
    if (moved.count === 0) throw badRequest(`${ticket.number} was just updated on another screen.`);
  }
  const [dto] = await listTickets(actor, { counterId: ticket.counterId, statuses: [status], sinceHours: 24 * 30 }).then((list) => list.filter((t) => t.id === id));
  if (!dto) throw notFound("Kitchen ticket");
  return dto;
}

/** Unprinted tokens older than this are left alone (the kitchen has long seen them on screen). */
const CLAIM_WINDOW_MS = 60 * 60_000;

/**
 * Kitchen tokens of the counter that no till has printed yet (sent from the Waiter App).
 * Each token is handed to one till only: the first till to claim it prints it.
 */
export async function claimKitchenPrints(actor: Actor, counterId: string, deviceToken: string | null = null, acknowledge = false): Promise<PosTicketDto[]> {
  const counter = await requireCounter(actor, counterId);
  await assertCounterDevice(counter, deviceToken);
  if (acknowledge) {
    const leases = await db().$transaction(async (tx) => {
      await lockCounter(tx, counterId);
      const waiting = await tx.posKitchenTicket.findMany({ where: { counterId, printedAt: null, status: { in: ["QUEUED", "PREPARING", "READY"] }, createdAt: { gte: new Date(Date.now() - CLAIM_WINDOW_MS) } }, orderBy: { createdAt: "asc" }, take: 100 });
      const claims: { ticketId: string; claimId: string }[] = [];
      for (const ticket of waiting) {
        if (claims.length === 20) break;
        const where = { businessUnitId_kind_recordKey: { businessUnitId: counter.businessUnitId, kind: "KOT_PRINT_LEASE", recordKey: ticket.id } };
        const lease = await tx.posSetupRecord.findUnique({ where });
        if (lease && lease.updatedAt.getTime() > Date.now() - 120_000) continue;
        const claimId = randomUUID();
        const data = { claimId, counterId };
        await tx.posSetupRecord.upsert({ where, create: { businessUnitId: counter.businessUnitId, kind: "KOT_PRINT_LEASE", recordKey: ticket.id, data, createdBy: actorName(actor), updatedBy: actorName(actor) }, update: { data, updatedBy: actorName(actor) } });
        claims.push({ ticketId: ticket.id, claimId });
      }
      return claims;
    });
    if (!leases.length) return [];
    const claimById = new Map(leases.map((l) => [l.ticketId, l.claimId]));
    return (await listTickets(actor, { counterId, ticketIds: [...claimById.keys()], sinceHours: 2 })).map((t) => ({ ...t, printClaimId: claimById.get(t.id) }));
  }
  const mine = await db().$transaction(async (tx) => {
    await lockCounter(tx, counterId);
    const waiting = await tx.posKitchenTicket.findMany({
      where: { counterId, printedAt: null, status: { in: ["QUEUED", "PREPARING"] }, createdAt: { gte: new Date(Date.now() - CLAIM_WINDOW_MS) } },
      select: { id: true },
      orderBy: { createdAt: "asc" },
      take: 20,
    });
    const mine: string[] = [];
    for (const t of waiting) {
      // Old tills must also respect a job currently leased to an updated till.
      const lease = await tx.posSetupRecord.findUnique({ where: { businessUnitId_kind_recordKey: { businessUnitId: counter.businessUnitId, kind: "KOT_PRINT_LEASE", recordKey: t.id } } });
      if (lease && lease.updatedAt.getTime() > Date.now() - 120_000) continue;
      const claimed = await tx.posKitchenTicket.updateMany({ where: { id: t.id, printedAt: null }, data: { printedAt: new Date() } });
      if (claimed.count === 1) mine.push(t.id);
    }
    return mine;
  });
  if (mine.length === 0) return [];
  const tickets = await listTickets(actor, { counterId, ticketIds: mine, statuses: ["QUEUED", "PREPARING"], sinceHours: 2 });
  const wanted = new Set(mine);
  return tickets.filter((t) => wanted.has(t.id));
}

/** Mark printed only after the desktop printer accepted the ticket. Failed jobs can be claimed again. */
export async function acknowledgeKitchenPrint(actor: Actor, input: { counterId: string; ticketId: string; claimId: string; printed: boolean }, deviceToken: string | null = null) {
  const counter = await requireCounter(actor, input.counterId);
  await assertCounterDevice(counter, deviceToken);
  await db().$transaction(async (tx) => {
    await lockCounter(tx, counter.id);
    const ticket = await tx.posKitchenTicket.findFirst({ where: { id: input.ticketId, counterId: counter.id } });
    if (!ticket) throw notFound("Kitchen ticket");
    if (ticket.printedAt) return;
    const where = { businessUnitId_kind_recordKey: { businessUnitId: counter.businessUnitId, kind: "KOT_PRINT_LEASE", recordKey: ticket.id } };
    const lease = await tx.posSetupRecord.findUnique({ where });
    if (!lease || (lease.data as { claimId?: string }).claimId !== input.claimId) throw badRequest("This print claim has expired. Refresh the print queue.");
    if (input.printed) await tx.posKitchenTicket.update({ where: { id: ticket.id }, data: { printedAt: new Date() } });
    await tx.posSetupRecord.delete({ where });
  });
}

// ── Floor: tables with what is happening at them ────────────────────────────

export async function floorStatus(
  actor: Actor,
  counterId: string,
  preloadedCounter?: { businessUnitId: string; floorName: string | null },
): Promise<PosTableStatus[]> {
  const counter = preloadedCounter ?? (await requireCounter(actor, counterId));
  const [tables, bookings] = await Promise.all([tablesOfCounter(counter), activeBookingsByTable(counter.businessUnitId)]);
  const running = await db().posOrder.findMany({
    where: { counterId, status: { in: OPEN_STATES }, orderType: "DINE_IN" },
    select: {
      id: true,
      number: true,
      guestCount: true,
      tables: true,
      createdAt: true,
      lines: { select: { qty: true, rate: true } },
      tickets: { select: { status: true } },
    },
  });
  const byTable = new Map<string, (typeof running)[number]>();
  for (const o of running) for (const t of tablesOf(o.tables)) byTable.set(t.id, o);
  return tables.map((t) => {
    const o = byTable.get(t.id);
    const booking = bookings.get(t.id);
    const reserved = /reserv/i.test(t.status) || !!booking;
    return {
      id: t.id,
      tableName: t.tableName,
      floorName: t.floorName,
      capacity: t.capacity,
      state: o ? (o.tickets.some((k) => k.status === "READY") ? "READY" : "OCCUPIED") : reserved ? "RESERVED" : "FREE",
      orderId: o?.id ?? null,
      orderNumber: o?.number ?? null,
      orderTotal: o ? round2(o.lines.reduce((s, l) => s + num(l.qty) * num(l.rate), 0)) : 0,
      guestCount: o?.guestCount ?? null,
      since: o?.createdAt.toISOString() ?? null,
      reservation: booking ? { id: booking.id, guestName: booking.guestName, guests: booking.guests, at: booking.reservedFor.toISOString() } : null,
    };
  });
}

// ── Single-roundtrip terminal bootstrap & live refresh ──────────────────────

/** Loads session, catalog, tables, running orders, kitchen tickets, floor, today's sales, runtime config & due ledger after one auth check. */
export async function terminalBootstrap(actor: Actor, counterId: string) {
  const counter = await requireCounter(actor, counterId);
  const unitIds = [counter.businessUnitId];
  const d = today();
  const [session, catalog, tables, orders, tickets, floor, sales, config, dueCustomers] = await Promise.all([
    currentSession(actor, counterId, true),
    catalogOfCounter(counter),
    tablesOfCounter(counter),
    listOrders(actor, { counterId, statuses: ["OPEN", "HELD", "BILLING"], unitIds }),
    listTickets(actor, { counterId, unitIds }),
    floorStatus(actor, counterId, counter),
    listSales(actor, { counterId, from: d, to: d, unitIds, take: 250 }),
    getPosRuntimeConfig(counter.businessUnitId),
    dueLedgerForUnit(counter.businessUnitId),
  ]);
  return { protocol: POS_PROTOCOL, session, catalog, tables, orders, tickets, floor, sales, config, dueCustomers };
}

/** Fast single-request live poll for orders, kitchen tickets, floor status, today's sales, shift totals & due ledger. */
export async function terminalLive(actor: Actor, counterId: string) {
  const counter = await requireCounter(actor, counterId);
  const unitIds = [counter.businessUnitId];
  const d = today();
  const [session, orders, tickets, floor, sales, config, dueCustomers] = await Promise.all([
    currentSession(actor, counterId, true),
    listOrders(actor, { counterId, statuses: ["OPEN", "HELD", "BILLING"], unitIds }),
    listTickets(actor, { counterId, unitIds }),
    floorStatus(actor, counterId, counter),
    listSales(actor, { counterId, from: d, to: d, unitIds, take: 250 }),
    getPosRuntimeConfig(counter.businessUnitId),
    dueLedgerForUnit(counter.businessUnitId),
  ]);
  return { protocol: POS_PROTOCOL, session, orders, tickets, floor, sales, config, dueCustomers };
}
