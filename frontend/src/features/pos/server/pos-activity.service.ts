import { z } from "zod";
import { notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";

/** Terminal events the browser reports (the server records SALE_VOID itself). */
export const TERMINAL_LOG_TYPES = ["DELETE_ITEM", "SALES_PAGE_CLEAR", "HOLD_DELETE", "EXCHANGE_ITEM", "RETURN_ITEM"] as const;
export const LOG_TYPE_LABELS: Record<string, string> = {
  HOLD_DELETE: "Hold Delete",
  EXCHANGE_ITEM: "Exchange Item",
  RETURN_ITEM: "Return Item",
  SALES_PAGE_CLEAR: "Sales Page Clear",
  DELETE_ITEM: "Delete Item",
  SALE_VOID: "Sale Void",
};

const text = (max: number) => z.string().trim().max(max).optional().transform((v) => v || undefined);
const logSchema = z.object({
  counterId: z.guid(),
  type: z.enum(TERMINAL_LOG_TYPES),
  itemId: z.guid().optional(),
  itemName: text(200),
  qty: z.number().finite().min(0).max(1_000_000).optional(),
  amount: z.number().finite().min(0).max(1_000_000_000).optional(),
  customer: text(150),
  reason: text(300),
});

const actorName = (actor: Actor) => (actor.name ?? actor.id).slice(0, 150);

export async function logTerminalActivity(actor: Actor, raw: unknown): Promise<void> {
  const input = logSchema.parse(raw);
  const unitIds = await scopedBusinessUnitIds(actor);
  const counter = await db().posCounter.findFirst({ where: { id: input.counterId, businessUnitId: { in: unitIds } }, select: { businessUnitId: true } });
  if (!counter) throw notFound("Counter");
  await db().posActivityLog.create({
    data: {
      businessUnitId: counter.businessUnitId,
      counterId: input.counterId,
      type: input.type,
      itemId: input.itemId ?? null,
      itemName: input.itemName ?? null,
      qty: input.qty ?? null,
      amount: input.amount ?? null,
      customer: input.customer ?? null,
      reason: input.reason ?? null,
      actor: actorName(actor),
    },
  });
}
