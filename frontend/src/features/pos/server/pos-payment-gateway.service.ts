import { randomUUID } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { z } from "zod";
import { badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { dhakaDayEnd, dhakaDayStart } from "../lib/dhaka-date";
import { requireCounter } from "./pos.service";
import { resolveSetupUnit, setupRecordsForUnit } from "./pos-setup.service";

const num = (v: unknown) => Number(v ?? 0);
const r2 = (n: number) => Math.round(n * 100) / 100;
const actorName = (actor: Actor) => (actor.name ?? actor.id).slice(0, 150);

export const PAYMENT_PROVIDERS = ["BKASH", "NAGAD", "SSLCOMMERZ", "CARD_TERMINAL"] as const;
export type PosGatewayProvider = (typeof PAYMENT_PROVIDERS)[number];
export type PosPaymentIntentStatus = "PENDING" | "CONFIRMED" | "FAILED" | "REFUNDED";

export const createIntentSchema = z.object({
  counterId: z.guid("Select a counter."),
  provider: z.enum(PAYMENT_PROVIDERS),
  amount: z.number().finite().positive("Amount must be greater than 0.").max(1_000_000_000),
  reference: z.string().trim().max(120).optional(),
  saleId: z.guid().optional(),
  saleNumber: z.string().trim().max(80).optional(),
});

export const updateIntentSchema = z.object({
  businessUnitId: z.guid().optional(),
  intentId: z.string().trim().min(1).max(80),
  action: z.enum(["CONFIRM", "FAIL", "REFUND"]),
  providerTxnId: z.string().trim().max(120).optional(),
  fee: z.number().finite().min(0).max(1_000_000).optional(),
  note: z.string().trim().max(250).optional(),
});

export interface PosPaymentIntentDto {
  id: string;
  counterId: string;
  counterName: string;
  provider: PosGatewayProvider;
  amount: number;
  fee: number;
  netAmount: number;
  status: PosPaymentIntentStatus;
  reference: string;
  providerTxnId: string | null;
  saleId: string | null;
  saleNumber: string | null;
  note: string | null;
  createdBy: string;
  createdAt: string;
  settledAt: string | null;
}

/** Creates a pending digital/card payment intent before gateway confirmation. */
export async function createPaymentIntent(actor: Actor, raw: unknown): Promise<PosPaymentIntentDto> {
  const input = createIntentSchema.parse(raw);
  const counter = await requireCounter(actor, input.counterId);
  const id = randomUUID();
  const amount = r2(input.amount);
  const dto: PosPaymentIntentDto = {
    id,
    counterId: counter.id,
    counterName: counter.name,
    provider: input.provider,
    amount,
    fee: 0,
    netAmount: amount,
    status: "PENDING",
    reference: input.reference?.trim() || `TXN-${Date.now().toString().slice(-6)}`,
    providerTxnId: null,
    saleId: input.saleId ?? null,
    saleNumber: input.saleNumber ?? null,
    note: null,
    createdBy: actorName(actor),
    createdAt: new Date().toISOString(),
    settledAt: null,
  };

  await db().posSetupRecord.create({
    data: {
      businessUnitId: counter.businessUnitId,
      kind: "PAYMENT_TXN",
      recordKey: id,
      sortOrder: 0,
      data: dto as unknown as Prisma.InputJsonObject,
      createdBy: dto.createdBy,
      updatedBy: dto.createdBy,
    },
  });
  return dto;
}

/** Updates a gateway payment intent to CONFIRMED, FAILED, or REFUNDED with provider transaction reference & fee. */
export async function updatePaymentIntentStatus(actor: Actor, raw: unknown): Promise<PosPaymentIntentDto> {
  const input = updateIntentSchema.parse(raw);
  const unitId = await resolveSetupUnit(actor, input.businessUnitId);
  const row = await db().posSetupRecord.findFirst({
    where: { businessUnitId: unitId, kind: "PAYMENT_TXN", recordKey: input.intentId },
  });
  if (!row) throw notFound("Payment transaction");

  const cur = row.data as unknown as PosPaymentIntentDto;
  if (input.action === "CONFIRM" && cur.status === "REFUNDED") {
    throw badRequest("A refunded transaction cannot be confirmed again.");
  }
  const fee = input.fee !== undefined ? r2(input.fee) : cur.fee;
  const nextStatus: PosPaymentIntentStatus =
    input.action === "CONFIRM" ? "CONFIRMED" : input.action === "FAIL" ? "FAILED" : "REFUNDED";
  const next: PosPaymentIntentDto = {
    ...cur,
    status: nextStatus,
    fee,
    netAmount: r2(Math.max(0, cur.amount - fee)),
    providerTxnId: input.providerTxnId?.trim() || cur.providerTxnId,
    note: input.note?.trim() || cur.note,
    settledAt: nextStatus === "CONFIRMED" || nextStatus === "REFUNDED" ? new Date().toISOString() : cur.settledAt,
  };

  await db().posSetupRecord.update({
    where: { id: row.id },
    data: { data: next as unknown as Prisma.InputJsonObject, updatedBy: actorName(actor) },
  });
  return next;
}

export async function listPaymentIntents(actor: Actor, businessUnitId?: string | null): Promise<PosPaymentIntentDto[]> {
  const unitId = await resolveSetupUnit(actor, businessUnitId);
  const rows = await setupRecordsForUnit(db(), unitId, "PAYMENT_TXN");
  return rows
    .map((r) => r as unknown as PosPaymentIntentDto)
    .sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));
}

export interface SettlementReconciliationResult {
  recordedCard: number;
  recordedMfs: number;
  settledGross: number;
  settledFees: number;
  settledNet: number;
  pendingAmount: number;
  refundedAmount: number;
  difference: number;
  transactions: PosPaymentIntentDto[];
}

/** Compares POS non-cash sales (Card + MFS) against confirmed gateway settlements and fees. */
export async function getSettlementReconciliation(
  actor: Actor,
  businessUnitId: string | null,
  from: string,
  to: string,
): Promise<SettlementReconciliationResult> {
  const unitId = await resolveSetupUnit(actor, businessUnitId);
  const fromDt = dhakaDayStart(from);
  const toDt = dhakaDayEnd(to);

  const [sales, txns] = await Promise.all([
    db().posSale.findMany({
      where: { businessUnitId: unitId, status: "COMPLETED", soldAt: { gte: fromDt, lt: toDt } },
      select: { paymentMethod: true, paidAmount: true, total: true, promotions: true },
    }),
    listPaymentIntents(actor, unitId),
  ]);

  let recordedCard = 0;
  let recordedMfs = 0;
  for (const s of sales) {
    const promo = (s.promotions && typeof s.promotions === "object" && !Array.isArray(s.promotions) ? s.promotions : {}) as {
      netPaymentSplits?: { method: string; amount: number }[];
      amountDue?: number;
    };
    if (Array.isArray(promo.netPaymentSplits) && promo.netPaymentSplits.length > 0) {
      for (const sp of promo.netPaymentSplits) {
        if (sp.method === "CARD") recordedCard += num(sp.amount);
        else if (sp.method === "MFS") recordedMfs += num(sp.amount);
      }
    } else {
      const amt = promo.amountDue !== undefined ? num(promo.amountDue) : num(s.total);
      if (s.paymentMethod === "CARD") recordedCard += amt;
      else if (s.paymentMethod === "MFS") recordedMfs += amt;
    }
  }

  const inRangeTxns = txns.filter((t) => {
    const at = new Date(t.createdAt);
    return at >= fromDt && at < toDt;
  });

  let settledGross = 0;
  let settledFees = 0;
  let settledNet = 0;
  let pendingAmount = 0;
  let refundedAmount = 0;
  for (const t of inRangeTxns) {
    if (t.status === "CONFIRMED") {
      settledGross += num(t.amount);
      settledFees += num(t.fee);
      settledNet += num(t.netAmount);
    } else if (t.status === "PENDING") {
      pendingAmount += num(t.amount);
    } else if (t.status === "REFUNDED") {
      refundedAmount += num(t.amount);
    }
  }

  recordedCard = r2(recordedCard);
  recordedMfs = r2(recordedMfs);
  settledGross = r2(settledGross);
  settledFees = r2(settledFees);
  settledNet = r2(settledNet);
  pendingAmount = r2(pendingAmount);
  refundedAmount = r2(refundedAmount);

  return {
    recordedCard,
    recordedMfs,
    settledGross,
    settledFees,
    settledNet,
    pendingAmount,
    refundedAmount,
    difference: r2(recordedCard + recordedMfs - settledGross),
    transactions: inRangeTxns,
  };
}
