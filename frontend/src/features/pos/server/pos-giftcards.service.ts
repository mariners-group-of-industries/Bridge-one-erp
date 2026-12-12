import { randomInt } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { fromDbDate, toDbDate } from "@/features/sales/lib/dates";
import { giftCardIssueSchema, type PosGiftCardDto } from "../schemas/pos.schema";
import { dhakaToday } from "../lib/dhaka-date";
import { lockCounter } from "./pos-locks";
import { assertCounterDevice } from "./pos-devices.service";
import { requireCounter } from "./pos.service";

/**
 * Gift cards / store credit. A card's balance is money the business owes the holder: selling a
 * card takes the money in (ISSUE), a bill paid with it spends it (REDEEM), a voided bill gives it
 * back (RESTORE) and a part return can be refunded onto a card (REFUND). Every change is a
 * PosGiftCardTxn row; the card row keeps the running balance and is locked while it changes.
 */

type Tx = Prisma.TransactionClient;
const num = (v: unknown) => Number(v ?? 0);
const r2 = (n: number) => Math.round(n * 100) / 100;
const actorName = (actor: Actor) => (actor.name ?? actor.id).slice(0, 150);
const normCode = (code: string) => code.trim().toUpperCase();

type CardRow = Prisma.PosGiftCardGetPayload<object>;

export function giftCardDto(c: CardRow): PosGiftCardDto {
  return {
    id: c.id,
    code: c.code,
    initialValue: num(c.initialValue),
    balance: num(c.balance),
    status: c.status,
    customerName: c.customerName,
    customerMobile: c.customerMobile,
    expiresOn: c.expiresOn ? fromDbDate(c.expiresOn) : null,
    createdAt: c.createdAt.toISOString(),
  };
}

/** The card row, locked for this transaction (two tills cannot spend the same balance). */
async function lockedCard(tx: Tx, businessUnitId: string, code: string): Promise<CardRow> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "pos_gift_cards" WHERE "businessUnitId" = ${businessUnitId}::uuid AND "code" = ${normCode(code)} FOR UPDATE`;
  if (!rows[0]) throw badRequest(`Gift card ${normCode(code)} was not found.`);
  return tx.posGiftCard.findUniqueOrThrow({ where: { id: rows[0].id } });
}

function assertUsable(card: CardRow) {
  if (card.status !== "ACTIVE") throw badRequest(`Gift card ${card.code} is blocked.`);
  if (card.expiresOn && fromDbDate(card.expiresOn) < dhakaToday()) throw badRequest(`Gift card ${card.code} expired on ${fromDbDate(card.expiresOn)}.`);
}

async function newCode(tx: Tx, businessUnitId: string): Promise<string> {
  for (let i = 0; i < 8; i++) {
    const code = Array.from({ length: 12 }, () => randomInt(10)).join("");
    if (!(await tx.posGiftCard.findFirst({ where: { businessUnitId, code }, select: { id: true } }))) return code;
  }
  throw badRequest("Could not make a free gift card code. Try again.");
}

/** Sells a gift card at a till: the money goes into the open cash session. */
export async function issueGiftCard(actor: Actor, raw: unknown, deviceToken: string | null = null): Promise<PosGiftCardDto> {
  const input = giftCardIssueSchema.parse(raw);
  const counter = await requireCounter(actor, input.counterId);
  await assertCounterDevice(counter, deviceToken);
  if (input.expiresOn && input.expiresOn < dhakaToday()) throw badRequest("The expiry date is in the past.");
  const card = await db().$transaction(async (tx) => {
    await lockCounter(tx, counter.id);
    const session = await tx.posSession.findFirst({ where: { counterId: counter.id, status: "OPEN" }, select: { id: true, number: true } });
    if (!session) throw badRequest("Open the cash session before selling a gift card.");
    const code = input.code ? normCode(input.code) : await newCode(tx, counter.businessUnitId);
    if (await tx.posGiftCard.findFirst({ where: { businessUnitId: counter.businessUnitId, code }, select: { id: true } })) {
      throw badRequest(`Gift card ${code} already exists.`);
    }
    const amount = r2(input.amount);
    const created = await tx.posGiftCard.create({
      data: {
        businessUnitId: counter.businessUnitId,
        code,
        initialValue: amount,
        balance: amount,
        customerName: input.customerName ?? null,
        customerMobile: input.customerMobile ?? null,
        expiresOn: input.expiresOn ? toDbDate(input.expiresOn) : null,
        createdBy: actorName(actor),
      },
    });
    await tx.posGiftCardTxn.create({
      data: {
        businessUnitId: counter.businessUnitId,
        cardId: created.id,
        counterId: counter.id,
        sessionId: session.id,
        type: "ISSUE",
        amount,
        paymentMethod: input.paymentMethod,
        reference: session.number,
        createdBy: actorName(actor),
      },
    });
    return created;
  });
  return giftCardDto(card);
}

/** Balance check at the till. */
export async function giftCardByCode(actor: Actor, counterId: string, code: string): Promise<PosGiftCardDto> {
  const counter = await requireCounter(actor, counterId);
  const card = await db().posGiftCard.findFirst({ where: { businessUnitId: counter.businessUnitId, code: normCode(code) } });
  if (!card) throw notFound("Gift card");
  return giftCardDto(card);
}

/** Spends `amount` of a card on a sale (inside the sale's transaction). */
export async function redeemGiftCard(
  tx: Tx,
  input: { businessUnitId: string; code: string; amount: number; saleId: string; reference: string; counterId: string; sessionId: string | null; by: string },
): Promise<void> {
  const card = await lockedCard(tx, input.businessUnitId, input.code);
  assertUsable(card);
  const amount = r2(input.amount);
  if (num(card.balance) + 0.004 < amount) throw badRequest(`Gift card ${card.code} has only ${num(card.balance).toFixed(2)} left.`);
  await tx.posGiftCard.update({ where: { id: card.id }, data: { balance: r2(num(card.balance) - amount) } });
  await tx.posGiftCardTxn.create({
    data: {
      businessUnitId: input.businessUnitId,
      cardId: card.id,
      counterId: input.counterId,
      sessionId: input.sessionId,
      type: "REDEEM",
      amount: -amount,
      saleId: input.saleId,
      reference: input.reference,
      createdBy: input.by,
    },
  });
}

/** A voided bill gives back what it spent on gift cards. */
export async function restoreGiftCards(tx: Tx, saleId: string, reference: string, by: string): Promise<void> {
  const spent = await tx.posGiftCardTxn.findMany({ where: { saleId, type: "REDEEM" }, select: { cardId: true, amount: true, businessUnitId: true } });
  for (const t of spent) {
    const card = await tx.posGiftCard.findUniqueOrThrow({ where: { id: t.cardId }, select: { code: true } });
    const locked = await lockedCard(tx, t.businessUnitId, card.code);
    const back = r2(-num(t.amount));
    await tx.posGiftCard.update({ where: { id: locked.id }, data: { balance: r2(num(locked.balance) + back) } });
    await tx.posGiftCardTxn.create({
      data: { businessUnitId: t.businessUnitId, cardId: t.cardId, type: "RESTORE", amount: back, saleId, reference, createdBy: by },
    });
  }
}

/** Store credit for a part return: loads an existing card, or issues a new one. Returns the card code. */
export async function creditGiftCard(
  tx: Tx,
  input: {
    businessUnitId: string;
    code?: string;
    amount: number;
    returnId: string;
    reference: string;
    counterId: string;
    sessionId: string | null;
    customerName: string | null;
    customerMobile: string | null;
    by: string;
  },
): Promise<string> {
  const amount = r2(input.amount);
  let card: CardRow;
  if (input.code) {
    card = await lockedCard(tx, input.businessUnitId, input.code);
    assertUsable(card);
    await tx.posGiftCard.update({ where: { id: card.id }, data: { balance: r2(num(card.balance) + amount) } });
  } else {
    card = await tx.posGiftCard.create({
      data: {
        businessUnitId: input.businessUnitId,
        code: await newCode(tx, input.businessUnitId),
        initialValue: amount,
        balance: amount,
        customerName: input.customerName,
        customerMobile: input.customerMobile,
        createdBy: input.by,
      },
    });
  }
  await tx.posGiftCardTxn.create({
    data: {
      businessUnitId: input.businessUnitId,
      cardId: card.id,
      counterId: input.counterId,
      sessionId: input.sessionId,
      type: "REFUND",
      amount,
      returnId: input.returnId,
      reference: input.reference,
      createdBy: input.by,
    },
  });
  return card.code;
}
