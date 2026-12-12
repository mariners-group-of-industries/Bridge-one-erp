import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { officeDocumentNumber, warehouseOfficeId } from "@/features/sales/lib/sequence";
import { dhakaToday } from "../lib/dhaka-date";
import type { PosOrderDto } from "../schemas/pos-orders.schema";
import {
  declineGuestOrderSchema,
  guestOrderSchema,
  qrLinksSchema,
  type GuestMenu,
  type GuestOrderStatus,
  type QrLinks,
} from "../schemas/pos-qr.schema";
import { lockCounter, orderDtos, orderInclude, priceLines, sendPendingToKitchen, tablesOf, type OrderSource } from "./pos-orders.service";
import { requireCounter, tablesOfCounter } from "./pos.service";

/**
 * QR menu. Each table gets a QR code with a signed token (counter + table), so the guest
 * page needs no login and a guest cannot order for another restaurant or table. A guest
 * order waits as PENDING; staff accept it (it joins the table's running order, or starts
 * one, and goes to the kitchen) or decline it with a reason the guest sees.
 */

const num = (value: unknown) => Number(value ?? 0);
const round2 = (n: number) => Math.round(n * 100) / 100;
const today = () => dhakaToday();
const actorName = (actor: Actor) => (actor.name ?? actor.id).slice(0, 150);
/** The serial at the end of the number, without zeros: "QR-1104261200012" → "12". */
const guestCode = (number: string) => number.slice(-5).replace(/^0+(?=\d)/, "");

/** Pending guest orders older than this are stale: staff no longer see them, guests may order again. */
const PENDING_WINDOW_MS = 3 * 3_600_000;
/** Guest orders a table may have waiting at once. */
const MAX_PENDING_PER_TABLE = 3;

// ── Table tokens ─────────────────────────────────────────────────────────────
// Short on purpose (a long token makes a dense QR code that cheap phones read badly):
// base64url(1 | counter uuid bytes | table key) "." base64url(first 12 bytes of an HMAC).

const TOKEN_VERSION = 1;

function secret(): string {
  const key = process.env.POS_QR_SECRET || process.env.JWT_PRIVATE_KEY;
  if (!key) throw new Error("POS_QR_SECRET (or JWT_PRIVATE_KEY) is not set");
  return key;
}

const mac = (body: Buffer) => createHmac("sha256", secret()).update("pos-qr:").update(body).digest().subarray(0, 12);

export function tableToken(counterId: string, tableKey: string): string {
  const body = Buffer.concat([Buffer.from([TOKEN_VERSION]), Buffer.from(counterId.replace(/-/g, ""), "hex"), Buffer.from(tableKey, "utf8")]);
  return `${body.toString("base64url")}.${mac(body).toString("base64url")}`;
}

const INVALID = "This QR code is not valid any more. Please ask the staff for help.";

export function readTableToken(token: string): { counterId: string; tableKey: string } {
  const [b, s, extra] = String(token).split(".");
  if (!b || !s || extra !== undefined || token.length > 300) throw badRequest(INVALID);
  const body = Buffer.from(b, "base64url");
  const sig = Buffer.from(s, "base64url");
  const want = mac(body);
  if (body.length < 18 || body[0] !== TOKEN_VERSION || sig.length !== want.length || !timingSafeEqual(sig, want)) throw badRequest(INVALID);
  const hex = body.subarray(1, 17).toString("hex");
  const counterId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  return { counterId, tableKey: body.subarray(17).toString("utf8") };
}

/** The counter and table a guest token points at; refuses inactive counters and removed tables. */
async function guestTable(token: string) {
  const { counterId, tableKey } = readTableToken(token);
  const counter = await db().posCounter.findUnique({ where: { id: counterId }, select: { id: true, name: true, businessUnitId: true, warehouseId: true, floorName: true, isActive: true } });
  if (!counter || !counter.isActive) throw badRequest("This restaurant is not taking orders here right now. Please ask the staff.");
  const table = (await tablesOfCounter(counter)).find((t) => t.id === tableKey);
  if (!table) throw badRequest(INVALID);
  return { counter, table };
}

// ── Staff: links for the QR codes ────────────────────────────────────────────

export async function qrLinks(actor: Actor, raw: unknown): Promise<QrLinks> {
  const { counterId } = qrLinksSchema.parse(raw);
  const counter = await requireCounter(actor, counterId);
  const tables = await tablesOfCounter(counter);
  return {
    counterId: counter.id,
    counterName: counter.name,
    tables: tables.map((t) => {
      const token = tableToken(counter.id, t.id);
      return { tableId: t.id, tableName: t.tableName, floorName: t.floorName, token, path: `/menu/${token}` };
    }),
  };
}

// ── Guest (public) ───────────────────────────────────────────────────────────

function localMenuPhoto(code: string | null | undefined): string | null {
  const c = String(code ?? "").trim();
  if (!c) return null;
  const base = c.replace(/-\d+$/, "").toLowerCase();
  return base.startsWith("mz-") ? `/menu-images/${base}.jpg` : null;
}

export async function submitGuestAction(token: string, raw: unknown) {
  const input = z
    .object({
      kind: z.enum(["WAITER_CALL", "BILL_REQUEST", "FEEDBACK"]),
      rating: z.number().int().min(1).max(5).optional(),
      comment: z.string().trim().max(300).optional(),
    })
    .parse(raw);

  const { counter, table } = await guestTable(token);
  const label =
    input.kind === "WAITER_CALL"
      ? `Waiter Call · ${table.tableName}`
      : input.kind === "BILL_REQUEST"
        ? `Bill Request · ${table.tableName}`
        : `Guest Review (${input.rating ?? 5}★) · ${table.tableName}`;

  await db().posSetupRecord.create({
    data: {
      businessUnitId: counter.businessUnitId,
      kind: "CUSTOMER_FEEDBACK",
      recordKey: randomUUID(),
      sortOrder: 0,
      data: {
        name: label,
        status: "Active",
        actionType: input.kind,
        counterId: counter.id,
        tableId: table.id,
        tableName: table.tableName,
        rating: input.rating ?? null,
        comment: input.comment ?? null,
        createdAt: new Date().toISOString(),
      } as Prisma.InputJsonObject,
      createdBy: "QR Guest",
      updatedBy: "QR Guest",
    },
  });

  return { ok: true, label };
}

export async function guestMenu(token: string): Promise<GuestMenu> {
  const { counter, table } = await guestTable(token);
  const [items, session] = await Promise.all([
    db().item.findMany({
      where: { businessUnitId: counter.businessUnitId, isActive: true },
      select: { id: true, code: true, name: true, imageUrl: true, salesRate: true, category: { select: { name: true } } },
      orderBy: { name: "asc" },
    }),
    db().posSession.findFirst({ where: { counterId: counter.id, status: "OPEN" }, select: { id: true } }),
  ]);
  return {
    counterName: counter.name,
    tableName: table.tableName,
    ordering: !!session,
    // Items without a price are not for sale to guests.
    items: items
      .filter((i) => num(i.salesRate) > 0)
      .map((i) => ({
        id: i.id,
        name: i.name,
        imageUrl: i.imageUrl ?? localMenuPhoto(i.code),
        category: i.category?.name ?? "Other",
        rate: num(i.salesRate),
      })),
  };
}

const GUEST = (tableName: string) => `QR guest · ${tableName}`.slice(0, 150);

export async function placeGuestOrder(token: string, raw: unknown): Promise<GuestOrderStatus> {
  const input = guestOrderSchema.parse(raw);
  const { counter, table } = await guestTable(token);
  const lines = await priceLines(counter.businessUnitId, input.lines);
  if (lines.some((l) => l.rate <= 0)) throw badRequest("An item on the order is not on the menu.");
  const tables = [{ id: table.id, name: table.tableName }];

  const created = await db().$transaction(async (tx) => {
    await lockCounter(tx, counter.id);
    const session = await tx.posSession.findFirst({ where: { counterId: counter.id, status: "OPEN" }, select: { id: true } });
    if (!session) throw badRequest("The restaurant is not taking orders right now. Please ask the staff.");
    const waiting = await tx.posOrder.findMany({
      where: { counterId: counter.id, status: "PENDING", createdAt: { gte: new Date(Date.now() - PENDING_WINDOW_MS) } },
      select: { tables: true },
    });
    if (waiting.filter((o) => tablesOf(o.tables).some((t) => t.id === table.id)).length >= MAX_PENDING_PER_TABLE) {
      throw badRequest("Your earlier orders are still waiting for the staff. Please wait a moment.");
    }
    const number = await officeDocumentNumber(tx, { businessUnitId: counter.businessUnitId, officeId: await warehouseOfficeId(tx, counter.warehouseId), docType: "POS_QR", prefix: "QR-", date: today() });
    return tx.posOrder.create({
      data: {
        businessUnitId: counter.businessUnitId,
        counterId: counter.id,
        sessionId: session.id,
        number,
        orderType: "DINE_IN",
        status: "PENDING",
        tables: tables as unknown as Prisma.InputJsonArray,
        tableRef: table.tableName,
        guestCount: input.guestCount ?? null,
        customerName: input.customerName,
        note: input.note,
        createdBy: GUEST(table.tableName),
        updatedBy: GUEST(table.tableName),
        lines: { create: lines.map((l, i) => ({ lineNo: i + 1, itemId: l.itemId, qty: l.qty, rate: l.rate, note: l.note })) },
      },
      select: { id: true },
    });
  });
  return guestOrderStatus(token, created.id);
}

/** What the guest's phone shows for an order it sent: waiting, accepted (with kitchen progress) or declined. */
export async function guestOrderStatus(token: string, orderId: string): Promise<GuestOrderStatus> {
  const { counter, table } = await guestTable(token);
  const order = await db().posOrder.findFirst({
    where: { id: orderId, counterId: counter.id },
    select: {
      id: true,
      number: true,
      status: true,
      tables: true,
      cancelReason: true,
      createdAt: true,
      lines: { orderBy: { lineNo: "asc" }, select: { itemId: true, qty: true, rate: true, note: true, ticket: { select: { status: true } } } },
    },
  });
  // Only the table that sent it may look.
  if (!order || !tablesOf(order.tables).some((t) => t.id === table.id) || !order.number.startsWith("QR-")) throw notFound("Order");

  // Accepted into a running order: the lines moved there; the accept log lists them.
  let lines = order.lines;
  if (order.status === "MERGED") {
    const log = await db().posActivityLog.findFirst({ where: { counterId: counter.id, type: "QR_ACCEPT", reference: order.number }, select: { saleId: true, reason: true } });
    const ids = (log?.reason?.match(/lines:([0-9a-f,-]+)/)?.[1] ?? "").split(",").filter(Boolean);
    lines =
      log?.saleId && ids.length
        ? await db().posOrderLine.findMany({
            where: { id: { in: ids }, orderId: log.saleId },
            orderBy: { lineNo: "asc" },
            select: { itemId: true, qty: true, rate: true, note: true, ticket: { select: { status: true } } },
          })
        : [];
  }
  const names = new Map(
    (await db().item.findMany({ where: { id: { in: [...new Set(lines.map((l) => l.itemId))] } }, select: { id: true, name: true } })).map((i) => [i.id, i.name]),
  );
  const kitchen = lines.map((l) => l.ticket?.status).filter((s): s is string => !!s && s !== "CANCELLED");
  const RANK = ["QUEUED", "PREPARING", "READY", "SERVED"] as const;
  // The order is as far along as its slowest line.
  const slowest = kitchen.length ? RANK[Math.min(...kitchen.map((s) => Math.max(0, RANK.indexOf(s as (typeof RANK)[number]))))] : null;
  const state = order.status === "PENDING" ? "WAITING" : order.status === "REJECTED" || order.status === "CANCELLED" ? "DECLINED" : "ACCEPTED";
  return {
    id: order.id,
    code: guestCode(order.number),
    state,
    kitchen: state === "ACCEPTED" ? slowest : null,
    declineReason: state === "DECLINED" ? order.cancelReason : null,
    total: round2(lines.reduce((s, l) => s + num(l.qty) * num(l.rate), 0)),
    lines: lines.map((l) => ({ name: names.get(l.itemId) ?? "Item", qty: num(l.qty), rate: num(l.rate), note: l.note })),
    createdAt: order.createdAt.toISOString(),
  };
}

// ── Staff: accept / decline ──────────────────────────────────────────────────

/** Guest orders waiting for staff at a counter (all counters in scope when none is given), oldest first. */
export async function listGuestOrders(actor: Actor, counterId?: string): Promise<PosOrderDto[]> {
  const unitIds = await scopedBusinessUnitIds(actor);
  const rows = await db().posOrder.findMany({
    where: {
      businessUnitId: { in: unitIds },
      ...(counterId ? { counterId } : {}),
      status: "PENDING",
      createdAt: { gte: new Date(Date.now() - PENDING_WINDOW_MS) },
    },
    include: orderInclude,
    orderBy: { createdAt: "asc" },
    take: 100,
  });
  return orderDtos(rows);
}

async function requirePending(actor: Actor, id: string) {
  const unitIds = await scopedBusinessUnitIds(actor);
  const order = await db().posOrder.findFirst({ where: { id, businessUnitId: { in: unitIds } }, select: { id: true, number: true, status: true, counterId: true, businessUnitId: true, tables: true, tableRef: true, note: true, guestCount: true, customerName: true } });
  if (!order) throw notFound("Guest order");
  if (order.status !== "PENDING") throw badRequest(`${order.number} was already ${order.status === "REJECTED" ? "declined" : "accepted"}.`);
  return order;
}

export interface AcceptResult {
  /** The running order the guest's items are now on. */
  order: PosOrderDto;
  /** True when they joined an order already running at the table. */
  merged: boolean;
}

/**
 * Accepts a guest order. If the table already has a running order the items join it (one bill
 * per table); otherwise the guest order becomes the table's running order. Either way the
 * items go to the kitchen now. From a phone (`waiter`) the till prints the token.
 */
export async function acceptGuestOrder(actor: Actor, id: string, source: OrderSource = { waiter: true }): Promise<AcceptResult> {
  const request = await requirePending(actor, id);
  await requireCounter(actor, request.counterId);
  const tableIds = new Set(tablesOf(request.tables).map((t) => t.id));

  const result = await db().$transaction(async (tx) => {
    await lockCounter(tx, request.counterId);
    const fresh = await tx.posOrder.findUniqueOrThrow({ where: { id }, select: { status: true } });
    if (fresh.status !== "PENDING") throw badRequest(`${request.number} was just handled by someone else.`);
    const running = (
      await tx.posOrder.findMany({
        where: { counterId: request.counterId, orderType: "DINE_IN", status: { in: ["OPEN", "HELD", "BILLING"] } },
        select: { id: true, number: true, status: true, tables: true, note: true },
        orderBy: { createdAt: "asc" },
      })
    ).find((o) => tablesOf(o.tables).some((t) => tableIds.has(t.id)));
    if (running?.status === "BILLING") throw badRequest(`Table ${request.tableRef} is being billed at the till right now. Try again in a moment.`);
    const session = await tx.posSession.findFirst({ where: { counterId: request.counterId, status: "OPEN" }, select: { id: true } });

    if (running) {
      const moving = await tx.posOrderLine.findMany({ where: { orderId: id }, orderBy: { lineNo: "asc" }, select: { id: true } });
      const last = await tx.posOrderLine.aggregate({ where: { orderId: running.id }, _max: { lineNo: true } });
      const start = last._max.lineNo ?? 0;
      for (const [i, l] of moving.entries()) await tx.posOrderLine.update({ where: { id: l.id }, data: { orderId: running.id, lineNo: start + i + 1 } });
      const guestNote = request.note ? `Guest: ${request.note}` : null;
      await tx.posOrder.update({
        where: { id: running.id },
        data: {
          status: "OPEN",
          updatedBy: actorName(actor),
          ...(guestNote ? { note: [running.note, guestNote].filter(Boolean).join(" · ").slice(0, 300) } : {}),
        },
      });
      await tx.posOrder.update({ where: { id }, data: { status: "MERGED", updatedBy: actorName(actor) } });
      await sendPendingToKitchen(tx, { id: running.id, businessUnitId: request.businessUnitId, counterId: request.counterId }, actor, source);
      await tx.posActivityLog.create({
        data: {
          businessUnitId: request.businessUnitId,
          counterId: request.counterId,
          type: "QR_ACCEPT",
          reference: request.number,
          saleId: running.id,
          itemName: id,
          customer: request.tableRef,
          reason: `Added to ${running.number} lines:${moving.map((l) => l.id).join(",")}`.slice(0, 300),
          actor: actorName(actor),
        },
      });
      return { orderId: running.id, merged: true };
    }

    await tx.posOrder.update({ where: { id }, data: { status: "OPEN", sessionId: session?.id ?? null, updatedBy: actorName(actor) } });
    await sendPendingToKitchen(tx, { id, businessUnitId: request.businessUnitId, counterId: request.counterId }, actor, source);
    await tx.posActivityLog.create({
      data: { businessUnitId: request.businessUnitId, counterId: request.counterId, type: "QR_ACCEPT", reference: request.number, saleId: id, itemName: id, customer: request.tableRef, reason: "New table order", actor: actorName(actor) },
    });
    return { orderId: id, merged: false };
  });

  const [order] = await orderDtos([await db().posOrder.findUniqueOrThrow({ where: { id: result.orderId }, include: orderInclude })]);
  return { order, merged: result.merged };
}

export async function declineGuestOrder(actor: Actor, id: string, raw: unknown): Promise<PosOrderDto> {
  const { reason } = declineGuestOrderSchema.parse(raw);
  const request = await requirePending(actor, id);
  await requireCounter(actor, request.counterId);
  await db().$transaction(async (tx) => {
    const flipped = await tx.posOrder.updateMany({
      where: { id, status: "PENDING" },
      data: { status: "REJECTED", cancelReason: reason, cancelledAt: new Date(), updatedBy: actorName(actor) },
    });
    if (flipped.count === 0) throw badRequest(`${request.number} was just handled by someone else.`);
    await tx.posActivityLog.create({
      data: { businessUnitId: request.businessUnitId, counterId: request.counterId, type: "QR_DECLINE", reference: request.number, customer: request.tableRef, reason, actor: actorName(actor) },
    });
  });
  const [order] = await orderDtos([await db().posOrder.findUniqueOrThrow({ where: { id }, include: orderInclude })]);
  return order;
}
