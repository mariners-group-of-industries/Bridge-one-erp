import type { Prisma } from "@/generated/prisma/client";
import { badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { hashManagerPin, isHashedPin } from "./manager-pin";

/**
 * POS setup data that the setup screens edit as lists (discounts & offers, vouchers, points,
 * sales setup, counter messages, floors & tables, recipes …). One `pos_setup_records` row per
 * list entry, scoped to a business unit; the entry's own fields live in `data`.
 */
export const POS_SETUP_KINDS = [
  // Discount & Offer
  "SPECIAL_DISCOUNT",
  "PRODUCT_DISCOUNT",
  "OFFER",
  "VAT_DISCOUNT",
  "VOUCHER",
  "POINT_OFFER",
  "POINT_REDEMPTION",
  // Counter setup sub-tabs
  "COUNTER_MESSAGE",
  "CURRENCY_NOTE",
  "SEQUENCE",
  "ACTIVATION_KEY",
  // Point Redeem OTP
  "REDEEM_OTP",
  // Floor & Table
  "FLOOR",
  "TABLE",
  // Sales setup tabs
  "SELLING_PRICE_UPDATE",
  "ITEM_SALES_SETUP",
  "VAT_SETUP",
  "SALES_TARGET",
  "RETURN_POLICY",
  // World-class POS: dish recipes/food cost BOM & global terminal/Mushak/PIN config
  "RECIPE",
  "POS_CONFIG",
  // Restaurant & Retail expansion: modifiers, combos, multi-outlet overrides, wastage, payment txns, guest feedback
  "MODIFIER_GROUP",
  "COMBO_MEAL",
  "OUTLET_OVERRIDE",
  "POS_WASTAGE",
  "PAYMENT_TXN",
  "CUSTOMER_FEEDBACK",
] as const;
export type PosSetupKind = (typeof POS_SETUP_KINDS)[number];

/** Fields the server keeps up to date itself (a setup screen can never overwrite them). */
const SERVER_FIELDS: Partial<Record<PosSetupKind, string[]>> = {
  VOUCHER: ["usedCount", "usedAmount", "pendingAmount"],
};

const MAX_ITEMS = 2000;
const MAX_ITEM_BYTES = 20_000;

export type SetupItem = { id: string } & Record<string, unknown>;

export const SETUP_PAGE_KINDS: readonly PosSetupKind[] = POS_SETUP_KINDS;

export function parseKind(raw: string, allowed: readonly PosSetupKind[] = SETUP_PAGE_KINDS): PosSetupKind {
  const kind = raw.toUpperCase().replace(/-/g, "_");
  if (!(allowed as readonly string[]).includes(kind)) throw notFound("Setup list");
  return kind as PosSetupKind;
}

/** Business units the actor may access where the POS module is enabled. */
export async function posBusinessUnitIds(actor: Actor, requestedId?: string | null): Promise<string[]> {
  const ids = await scopedBusinessUnitIds(actor, requestedId || undefined);
  if (ids.length === 0) return [];
  const enabled = await db().businessUnit.findMany({
    where: { id: { in: ids }, NOT: { disabledModules: { has: "pos" } } },
    select: { id: true },
  });
  return enabled.map((u) => u.id);
}

/** The business unit to read / write: the one asked for (if the actor may use it and POS is enabled), else the first enabled unit. */
export async function resolveSetupUnit(actor: Actor, businessUnitId?: string | null): Promise<string> {
  const ids = await posBusinessUnitIds(actor, businessUnitId || undefined);
  if (ids.length === 0) throw notFound("Business unit");
  if (businessUnitId) return businessUnitId;
  const first = await db().businessUnit.findFirst({ where: { id: { in: ids } }, orderBy: { name: "asc" }, select: { id: true } });
  return first!.id;
}

export async function listSetupBusinessUnits(actor: Actor) {
  const ids = await posBusinessUnitIds(actor);
  return db().businessUnit.findMany({ where: { id: { in: ids } }, orderBy: { name: "asc" }, select: { id: true, name: true } });
}

function rowToItem(row: { recordKey: string; data: Prisma.JsonValue }): SetupItem {
  const data = (row.data && typeof row.data === "object" && !Array.isArray(row.data) ? row.data : {}) as Record<string, unknown>;
  return { ...data, id: row.recordKey };
}

const hasText = (v: unknown) => typeof v === "string" && v.trim().length > 0;

/** What a setup screen may see of a POS config entry: whether a manager PIN is set, never the PIN. */
function publicConfigItem(item: SetupItem): SetupItem {
  const { managerPin, managerPinHash, ...rest } = item;
  return { ...rest, id: item.id, hasManagerPin: hasText(managerPinHash) || hasText(managerPin) };
}

/**
 * A POS config entry as saved. `managerPin` typed → stored as a hash; `clearManagerPin: true` →
 * no PIN; neither → the stored PIN stays (the screen never has it, so it cannot send it back).
 */
function applyManagerPin(fields: Record<string, unknown>, prev: Record<string, unknown> | undefined): void {
  const typed = typeof fields.managerPin === "string" ? fields.managerPin.trim() : "";
  const clear = fields.clearManagerPin === true;
  delete fields.managerPin;
  delete fields.managerPinHash;
  delete fields.clearManagerPin;
  delete fields.hasManagerPin;
  if (clear) return;
  if (typed) {
    if (typed.length < 4 || typed.length > 20) throw badRequest("The Manager PIN must be 4 to 20 characters.");
    fields.managerPinHash = hashManagerPin(typed);
    return;
  }
  if (hasText(prev?.managerPinHash)) fields.managerPinHash = prev!.managerPinHash;
  else if (hasText(prev?.managerPin)) {
    // An older save may already have hashed it (argon2) into managerPin; a plain PIN is hashed now.
    const old = String(prev!.managerPin).trim();
    fields.managerPinHash = isHashedPin(old) ? old : hashManagerPin(old);
  }
}

export async function listSetupRecords(actor: Actor, kind: PosSetupKind, businessUnitId?: string | null): Promise<SetupItem[]> {
  const unitId = await resolveSetupUnit(actor, businessUnitId);
  const rows = await db().posSetupRecord.findMany({
    where: { businessUnitId: unitId, kind },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: { recordKey: true, data: true },
  });
  const items = rows.map(rowToItem);
  return kind === "POS_CONFIG" ? items.map(publicConfigItem) : items;
}

/** Active records of one kind for a business unit (server-side use: the terminal, reports). */
export async function setupRecordsForUnit(
  tx: Prisma.TransactionClient | ReturnType<typeof db>,
  businessUnitId: string,
  kind: PosSetupKind,
): Promise<SetupItem[]> {
  const rows = await tx.posSetupRecord.findMany({
    where: { businessUnitId, kind },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: { recordKey: true, data: true },
  });
  return rows.map(rowToItem);
}

function validateItems(raw: unknown): SetupItem[] {
  const items = (raw && typeof raw === "object" && "items" in raw ? (raw as { items: unknown }).items : raw) as unknown;
  if (!Array.isArray(items)) throw badRequest("Send the list as { items: [...] }.");
  if (items.length > MAX_ITEMS) throw badRequest(`A list can hold at most ${MAX_ITEMS} entries.`);
  const seen = new Set<string>();
  return items.map((item, i) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw badRequest(`Entry ${i + 1} is not a record.`);
    const id = (item as { id?: unknown }).id;
    if (typeof id !== "string" && typeof id !== "number") throw badRequest(`Entry ${i + 1} has no id.`);
    const key = String(id).trim();
    if (!key || key.length > 80) throw badRequest(`Entry ${i + 1} has an invalid id.`);
    if (seen.has(key)) throw badRequest(`Two entries share the id "${key}".`);
    seen.add(key);
    if (JSON.stringify(item).length > MAX_ITEM_BYTES) throw badRequest(`Entry ${i + 1} is too large.`);
    return { ...(item as Record<string, unknown>), id: key };
  });
}

const actorName = (actor: Actor) => (actor.name ?? actor.id).slice(0, 150);

/**
 * Saves a whole list: new entries are added, changed ones updated, missing ones deleted.
 * Server-kept fields (voucher usage) always keep their stored values.
 */
export async function replaceSetupRecords(
  actor: Actor,
  kind: PosSetupKind,
  raw: unknown,
  businessUnitId?: string | null,
): Promise<SetupItem[]> {
  const items = validateItems(raw);
  const unitId = await resolveSetupUnit(actor, businessUnitId);
  const by = actorName(actor);
  const serverFields = SERVER_FIELDS[kind] ?? [];

  await db().$transaction(async (tx) => {
    // Checkouts update vouchers and OTPs: wait for them so their usage is not overwritten.
    if (kind === "VOUCHER" || kind === "REDEEM_OTP") {
      await tx.$queryRaw`SELECT 1 FROM "pos_setup_records" WHERE "businessUnitId" = ${unitId}::uuid AND "kind" IN ('VOUCHER', 'REDEEM_OTP') FOR UPDATE`;
    }
    const existing = await tx.posSetupRecord.findMany({
      where: { businessUnitId: unitId, kind },
      select: { id: true, recordKey: true, data: true, sortOrder: true },
    });
    const byKey = new Map(existing.map((r) => [r.recordKey, r]));
    const keep = new Set(items.map((i) => i.id));

    const gone = existing.filter((r) => !keep.has(r.recordKey)).map((r) => r.id);
    if (gone.length) await tx.posSetupRecord.deleteMany({ where: { id: { in: gone } } });

    const fresh: Prisma.PosSetupRecordCreateManyInput[] = [];
    for (const [sortOrder, item] of items.entries()) {
      const { id: recordKey, ...fields } = item;
      const prev = byKey.get(recordKey);
      const prevData = (prev?.data ?? {}) as Record<string, unknown>;
      for (const f of serverFields) {
        if (prev && f in prevData) fields[f] = prevData[f];
      }
      // One config entry per unit: if the screen renamed it, the PIN carries over from the stored one.
      if (kind === "POS_CONFIG") applyManagerPin(fields, (prev ?? existing[0])?.data as Record<string, unknown> | undefined);
      const data = fields as Prisma.InputJsonObject;
      if (!prev) {
        fresh.push({ businessUnitId: unitId, kind, recordKey, sortOrder, data, createdBy: by, updatedBy: by });
      } else if (prev.sortOrder !== sortOrder || JSON.stringify(prevData) !== JSON.stringify(data)) {
        await tx.posSetupRecord.update({ where: { id: prev.id }, data: { sortOrder, data, updatedBy: by } });
      }
    }
    if (fresh.length) await tx.posSetupRecord.createMany({ data: fresh });
  });

  return listSetupRecords(actor, kind, unitId);
}

// ── Item lookup for offers (product discount, VAT discount, point exclusions) ──

export interface SetupItemOption {
  id: string;
  code: string;
  barcode: string | null;
  name: string;
  category: string;
  salesRate: number;
  purchasePrice: number;
}

/** Items of the business unit matching a code / barcode / name, or every item of a category (max 300). */
export async function searchSetupItems(
  actor: Actor,
  businessUnitId: string | null,
  filters: { q?: string | null; category?: string | null },
): Promise<{ items: SetupItemOption[]; categories: string[] }> {
  const unitId = await resolveSetupUnit(actor, businessUnitId);
  const q = (filters.q ?? "").trim().slice(0, 100);
  const category = (filters.category ?? "").trim().slice(0, 100);
  const [categories, items] = await Promise.all([
    db().itemCategory.findMany({ where: { businessUnitId: unitId }, select: { name: true }, orderBy: { name: "asc" }, distinct: ["name"] }),
    q || category
      ? db().item.findMany({
          where: {
            businessUnitId: unitId,
            isActive: true,
            ...(category ? { category: { name: { equals: category, mode: "insensitive" } } } : {}),
            ...(q
              ? {
                  OR: [
                    { code: { equals: q, mode: "insensitive" } },
                    { barcode: { equals: q, mode: "insensitive" } },
                    { name: { contains: q, mode: "insensitive" } },
                  ],
                }
              : {}),
          },
          select: { id: true, code: true, barcode: true, name: true, salesRate: true, purchasePrice: true, category: { select: { name: true } } },
          orderBy: { name: "asc" },
          take: 300,
        })
      : Promise.resolve([]),
  ]);
  return {
    categories: categories.map((c) => c.name),
    items: items.map((i) => ({
      id: i.id,
      code: i.code,
      barcode: i.barcode,
      name: i.name,
      category: i.category?.name ?? "Uncategorised",
      salesRate: Number(i.salesRate),
      purchasePrice: Number(i.purchasePrice ?? 0),
    })),
  };
}
