import { badRequest } from "@/lib/api/errors";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/prisma/client";
import type { PosDueCustomerDto, PosRuntimeConfig } from "../schemas/pos-orders.schema";
import { saleMethodBreakdown } from "../lib/payment-splits";
import { managerPinMatches, pinLockMinutes, recordPinResult } from "./manager-pin";
import { setupRecordsForUnit } from "./pos-setup.service";

const num = (v: unknown) => Number(v ?? 0) || 0;
const r2 = (n: number) => Math.round(n * 100) / 100;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export interface StoredRecipeIngredient {
  itemId: string;
  itemName?: string;
  qty: number;
  uom?: string;
  unitCost?: number;
}

export interface StoredRecipe {
  dishItemId: string;
  dishName?: string;
  ingredients: StoredRecipeIngredient[];
  status?: string;
}

/** Reads BU-wide POS config (manager PIN, Mushak 6.3 / BIN, aggregator commission rates) without exposing raw PIN to clients. */
export async function getRawPosConfig(client: Prisma.TransactionClient | ReturnType<typeof db>, businessUnitId: string) {
  const rows = await setupRecordsForUnit(client, businessUnitId, "POS_CONFIG");
  const cfg = (rows[0] ?? {}) as Record<string, unknown>;
  const pinHash = str(cfg.managerPinHash);
  const legacyPin = str(cfg.managerPin);
  return {
    /** The stored PIN (hash, or the plain PIN of an old setup): never send it to a browser. */
    pin: { hash: pinHash, legacy: legacyPin },
    hasManagerPin: pinHash.length > 0 || legacyPin.length > 0,
    mushakEnabled: cfg.mushakEnabled === true,
    binNumber: str(cfg.binNumber) || null,
    foodpandaCommissionPct: Math.max(0, Math.min(100, num(cfg.foodpandaCommissionPct ?? 22))),
    pathaoCommissionPct: Math.max(0, Math.min(100, num(cfg.pathaoCommissionPct ?? 18))),
    kitchenLateMinutes: kitchenLateMinutesOf(cfg),
  };
}

/** Minutes after which a queued or cooking kitchen ticket is late: POS setup, 5 to 180, default 20. */
export function kitchenLateMinutesOf(cfg: Record<string, unknown> | undefined): number {
  const v = Math.round(num(cfg?.kitchenLateMinutes));
  return v > 0 ? Math.max(5, Math.min(180, v)) : 20;
}

export async function getPosRuntimeConfig(businessUnitId: string): Promise<PosRuntimeConfig> {
  const raw = await getRawPosConfig(db(), businessUnitId);
  return {
    hasManagerPin: raw.hasManagerPin,
    mushakEnabled: raw.mushakEnabled,
    binNumber: raw.binNumber,
    foodpandaCommissionPct: raw.foodpandaCommissionPct,
    pathaoCommissionPct: raw.pathaoCommissionPct,
    kitchenLateMinutes: raw.kitchenLateMinutes,
  };
}

/** Enforces Manager PIN for protected actions (Void bill, Cancel running order, >15% discount) when configured for the BU. */
export async function assertManagerPin(
  client: Prisma.TransactionClient | ReturnType<typeof db>,
  businessUnitId: string,
  pin: string | null | undefined,
  actionLabel: string,
) {
  const cfg = await getRawPosConfig(client, businessUnitId);
  if (!cfg.hasManagerPin) return;
  const locked = pinLockMinutes(businessUnitId);
  if (locked > 0) throw badRequest(`Too many wrong Manager PINs. Try again in ${locked} minute${locked === 1 ? "" : "s"}.`);
  const typed = (pin ?? "").trim();
  if (!typed) throw badRequest(`Manager PIN required to ${actionLabel}. Enter a valid PIN and try again.`);
  const ok = await managerPinMatches(typed, cfg.pin);
  recordPinResult(businessUnitId, ok);
  if (!ok) throw badRequest(`Manager PIN required to ${actionLabel}. Enter a valid PIN and try again.`);
}

/** Loads active dish -> ingredient BOM recipes for auto-deduction and food-cost tracking. */
export async function recipesForUnit(client: Prisma.TransactionClient | ReturnType<typeof db>, businessUnitId: string) {
  const rows = await setupRecordsForUnit(client, businessUnitId, "RECIPE");
  const map = new Map<string, StoredRecipeIngredient[]>();
  for (const r of rows) {
    if (String(r.status ?? "Active").toLowerCase() === "inactive") continue;
    const dishItemId = str(r.dishItemId);
    const ings = Array.isArray(r.ingredients) ? r.ingredients : [];
    const parsed: StoredRecipeIngredient[] = ings
      .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
      .map((x) => ({
        itemId: str(x.itemId),
        itemName: str(x.itemName),
        qty: num(x.qty),
        uom: str(x.uom),
        unitCost: num(x.unitCost),
      }))
      .filter((x) => x.itemId && x.qty > 0);
    if (dishItemId && parsed.length > 0) map.set(dishItemId, parsed);
  }
  return map;
}

/**
 * The till's live poll asks for the ledger every few seconds and it reads every Due bill ever
 * made, so it is kept for a short while per business unit. Due sales and collections made
 * through this server drop the cached copy at once (invalidateDueLedger).
 */
const DUE_LEDGER_TTL_MS = 15_000;
const dueLedgerCache = new Map<string, { at: number; value: Promise<PosDueCustomerDto[]> }>();

export function invalidateDueLedger(businessUnitId: string): void {
  dueLedgerCache.delete(businessUnitId);
}

/**
 * Summarizes customer Due / Credit sales minus Due collections for a business unit.
 * Pass `tx` to read inside a transaction (always fresh, never cached).
 */
export async function dueLedgerForUnit(businessUnitId: string, opts: { tx?: Prisma.TransactionClient } = {}): Promise<PosDueCustomerDto[]> {
  if (opts.tx) return loadDueLedger(businessUnitId, opts.tx);
  const hit = dueLedgerCache.get(businessUnitId);
  if (hit && Date.now() - hit.at < DUE_LEDGER_TTL_MS) return hit.value;
  const value = loadDueLedger(businessUnitId);
  dueLedgerCache.set(businessUnitId, { at: Date.now(), value });
  value.catch(() => {
    if (dueLedgerCache.get(businessUnitId)?.value === value) dueLedgerCache.delete(businessUnitId);
  });
  return value;
}

async function loadDueLedger(businessUnitId: string, client: Prisma.TransactionClient | ReturnType<typeof db> = db()): Promise<PosDueCustomerDto[]> {
  const [sales, collections, returned] = await Promise.all([
    // Every Due bill ever made (not just the latest N sales): collections are all-time too,
    // so a capped window made old balances silently vanish once the unit passed the cap.
    client.posSale.findMany({
      where: {
        businessUnitId,
        status: "COMPLETED",
        OR: [{ paymentMethod: "DUE" }, { promotions: { path: ["paymentSplits"], array_contains: [{ method: "DUE" }] } }],
      },
      orderBy: { soldAt: "desc" },
      select: {
        id: true,
        customerName: true,
        customerMobile: true,
        paymentMethod: true,
        paidAmount: true,
        changeAmount: true,
        total: true,
        promotions: true,
        soldAt: true,
      },
    }),
    client.posActivityLog.findMany({
      where: { businessUnitId, type: "DUE_COLLECTION" },
      select: { customer: true, amount: true },
    }),
    // Part returns of Due bills cut the bill's Due instead of paying money back.
    client.posSaleReturn.groupBy({
      by: ["saleId"],
      where: { businessUnitId, dueReduced: { gt: 0 } },
      _sum: { dueReduced: true },
    }),
  ]);
  const reducedBySale = new Map(returned.map((r) => [r.saleId, num(r._sum.dueReduced)]));

  const byCustomer = new Map<string, { mobile: string; name: string; dueTotal: number; collectedTotal: number; billCount: number; lastSaleAt: string }>();

  const normKey = (mobile: string | null | undefined, name: string | null | undefined) => {
    const m = (mobile ?? "").replace(/\s+/g, "").trim();
    const n = (name ?? "").trim();
    return m || n.toLowerCase();
  };

  for (const s of sales) {
    const breakdown = saleMethodBreakdown(s);
    const dueAmt = r2((breakdown.DUE ?? 0) - (reducedBySale.get(s.id) ?? 0));
    if (dueAmt <= 0.004) continue;
    const key = normKey(s.customerMobile, s.customerName);
    if (!key) continue;
    const cur = byCustomer.get(key) ?? {
      mobile: (s.customerMobile ?? "").trim() || key,
      name: (s.customerName ?? "").trim() || (s.customerMobile ?? "Customer"),
      dueTotal: 0,
      collectedTotal: 0,
      billCount: 0,
      lastSaleAt: s.soldAt.toISOString(),
    };
    if (!cur.name && s.customerName) cur.name = s.customerName.trim();
    cur.dueTotal = r2(cur.dueTotal + dueAmt);
    cur.billCount += 1;
    byCustomer.set(key, cur);
  }

  for (const c of collections) {
    // The terminal sends back the ledger's `mobile`, which for name-only customers is the name key
    // ("john doe"); normKey's mobile branch strips spaces, so try it as a mobile, then as a name.
    const cur = byCustomer.get(normKey(c.customer, null)) ?? byCustomer.get(normKey(null, c.customer));
    if (cur) cur.collectedTotal = r2(cur.collectedTotal + num(c.amount));
  }

  return [...byCustomer.values()]
    .map((c) => ({ ...c, balance: Math.max(0, r2(c.dueTotal - c.collectedTotal)) }))
    .filter((c) => c.balance > 0.004 || c.collectedTotal > 0)
    .sort((a, b) => b.balance - a.balance || b.lastSaleAt.localeCompare(a.lastSaleAt));
}
