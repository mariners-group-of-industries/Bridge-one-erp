import { badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import type { PosTicketDto } from "../schemas/pos-orders.schema";
import {
  waiterAddItemsSchema,
  waiterOpenTableSchema,
  type WaiterBoard,
  type WaiterCounter,
  type WaiterMenuItem,
} from "../schemas/pos-waiter.schema";
import { createOrder, floorStatus, getOrder, listOrders, listTickets, setTicketStatus, updateOrder } from "./pos-orders.service";
import { counterCatalog, listCounters, requireCounter } from "./pos.service";
import { listGuestOrders } from "./pos-qr.service";

/**
 * Waiter App: dine-in orders taken at the table. Built on the counter's order flow, with
 * two differences: no activated PC is needed (a waiter takes no money), and the kitchen
 * tokens are printed by a till of the counter instead of the phone.
 */

const WAITER = { waiter: true } as const;

export async function waiterCounters(actor: Actor): Promise<WaiterCounter[]> {
  return (await listCounters(actor)).filter((c) => c.isActive).map((c) => ({ id: c.id, code: c.code, name: c.name }));
}

function localMenuPhoto(code: string | null | undefined): string | null {
  const c = String(code ?? "").trim();
  if (!c) return null;
  const base = c.replace(/-\d+$/, "").toLowerCase();
  return base.startsWith("mz-") ? `/menu-images/${base}.jpg` : null;
}

export async function waiterMenu(actor: Actor, counterId: string): Promise<WaiterMenuItem[]> {
  return (await counterCatalog(actor, counterId)).map((i) => ({
    id: i.id,
    code: i.code,
    name: i.name,
    imageUrl: i.imageUrl ?? localMenuPhoto(i.code),
    category: i.category,
    rate: i.rate,
  }));
}

export async function waiterBoard(actor: Actor, counterId: string): Promise<WaiterBoard> {
  await requireCounter(actor, counterId);
  const [floor, orders, tickets, guestOrders] = await Promise.all([
    floorStatus(actor, counterId),
    listOrders(actor, { counterId, statuses: ["OPEN", "HELD", "BILLING"] }),
    listTickets(actor, { counterId, statuses: ["QUEUED", "PREPARING", "READY"], sinceHours: 12 }),
    listGuestOrders(actor, counterId),
  ]);
  return { floor, orders: orders.filter((o) => o.orderType === "DINE_IN"), tickets, guestOrders, serverTime: new Date().toISOString() };
}

/** Seats guests at a free table and sends their first round to the kitchen. */
export async function waiterOpenTable(actor: Actor, raw: unknown) {
  const input = waiterOpenTableSchema.parse(raw);
  const tables = (await floorStatus(actor, input.counterId)).filter((t) => t.id === input.tableId);
  const table = tables[0];
  if (!table) throw badRequest("That table is not on this counter's floor.");
  if (table.orderId) throw badRequest(`Table ${table.tableName} already has a running order (${table.orderNumber}). Open it to add items.`);
  return createOrder(
    actor,
    {
      counterId: input.counterId,
      orderType: "DINE_IN",
      tables: [{ id: table.id, name: table.tableName }],
      guestCount: input.guestCount ?? null,
      note: input.note,
      lines: input.lines,
      sendToKitchen: true,
    },
    null,
    WAITER,
  );
}

/** Adds a round to a running table order and sends it to the kitchen. */
export async function waiterAddItems(actor: Actor, orderId: string, raw: unknown) {
  const input = waiterAddItemsSchema.parse(raw);
  const order = await getOrder(actor, orderId);
  if (order.orderType !== "DINE_IN") throw badRequest(`${order.number} is not a dine-in order.`);
  if (order.status === "BILLING") throw badRequest(`${order.number} is being billed at the till right now. Try again in a moment.`);
  // Lines the till saved but did not send yet go to the kitchen with this round.
  const unsent = order.lines.filter((l) => !l.ticketId).map((l) => ({ itemId: l.itemId, qty: l.qty, note: l.note }));
  return updateOrder(
    actor,
    orderId,
    {
      pendingLines: [...unsent, ...input.lines],
      sendToKitchen: true,
      ...(input.guestCount ? { guestCount: input.guestCount } : {}),
    },
    null,
    WAITER,
  );
}

/** The waiter carried a ready token to the table. */
export async function waiterServeTicket(actor: Actor, ticketId: string): Promise<PosTicketDto> {
  const unitIds = await scopedBusinessUnitIds(actor);
  const ticket = await db().posKitchenTicket.findFirst({ where: { id: ticketId, businessUnitId: { in: unitIds } }, select: { status: true, number: true } });
  if (!ticket) throw notFound("Kitchen ticket");
  if (ticket.status !== "READY") throw badRequest(`${ticket.number} is ${ticket.status.toLowerCase()}, not ready yet.`);
  return setTicketStatus(actor, ticketId, { status: "SERVED" });
}
