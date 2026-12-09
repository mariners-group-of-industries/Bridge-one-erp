import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { findSelf } from "@/features/ess/server/identity";
import { db } from "@/lib/prisma/client";
import { branchFeature } from "./branch-config.service";
import { distributorStock, num, r3, toDbDate, type Tx } from "./common";
import { dhakaDay, dhakaDayBounds } from "./field-day.service";

type Client = Tx | ReturnType<typeof db>;

/** Undelivered orders older than this many days no longer hold stock. */
export const ORDER_HOLD_DAYS = 6;

/**
 * Branch Config › Stock Check in Secondary Sales: what a distributor can still
 * take orders for, per item — stock less what open retail orders of the last
 * 6 days still wait for. `exceptOrderId` leaves one order out (when editing it).
 */
export async function orderableStock(client: Client, distributorId: string, day: string, exceptOrderId?: string) {
  const since = new Date(toDbDate(day).getTime() - ORDER_HOLD_DAYS * 86_400_000);
  const [stock, open] = await Promise.all([
    distributorStock(client, distributorId),
    client.rtmOrderLine.findMany({
      where: { order: { distributorId, status: { in: ["PENDING", "APPROVED"] }, orderDate: { gte: since }, ...(exceptOrderId ? { id: { not: exceptOrderId } } : {}) } },
      select: { itemId: true, qty: true, deliveredQty: true },
    }),
  ]);
  const held = new Map<string, number>();
  for (const l of open) held.set(l.itemId, (held.get(l.itemId) ?? 0) + Math.max(0, num(l.qty) - num(l.deliveredQty)));
  const out = new Map<string, number>();
  for (const [itemId, qty] of stock) out.set(itemId, r3(Math.max(0, qty - (held.get(itemId) ?? 0))));
  return out;
}

/** Refuses an order line (free goods included) above what the distributor can still supply. */
export function assertOrderable(available: Map<string, number>, lines: { itemId: string; qty: number }[], names: Map<string, string>) {
  const wanted = new Map<string, number>();
  for (const l of lines) wanted.set(l.itemId, (wanted.get(l.itemId) ?? 0) + l.qty);
  for (const [itemId, qty] of wanted) {
    const have = available.get(itemId) ?? 0;
    if (qty > have + 1e-9) throw badRequest(`${names.get(itemId) ?? "An item"}: the distributor can supply only ${r3(have)} (stock less open orders of the last ${ORDER_HOLD_DAYS} days).`);
  }
}

/**
 * Branch Config › Active Field Day Required for Order: a sales person saving their
 * own order must be checked in on My Field Day today and not checked out yet.
 * Office users (not in the sales force) are not held to it.
 */
export async function assertActiveFieldDay(actor: Actor, businessUnitId: string) {
  if (!(await branchFeature(businessUnitId, "activeFieldDayRequiredForOrder"))) return;
  const self = await findSelf(actor);
  if (!self) return;
  if ((await db().salesTerritoryEmployee.count({ where: { employeeId: self.id, node: { isActive: true } } })) === 0) return;
  const today = await db().rtmVisit.findMany({ where: { employeeId: self.id, visitedAt: dhakaDayBounds(dhakaDay()), kind: { in: ["CHECK_IN", "CHECK_OUT"] } }, select: { kind: true } });
  if (!today.some((v) => v.kind === "CHECK_IN")) throw badRequest("Check in on My Field Day first: this branch takes orders only during an active field day.");
  if (today.some((v) => v.kind === "CHECK_OUT")) throw badRequest("You have checked out for today: this branch takes orders only during an active field day.");
}
