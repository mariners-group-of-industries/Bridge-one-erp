import { z } from "zod";
import { badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { DATE, actorName, distributorInOffice, fromDbDate, num, r2, r3, requireEmployee, requireOutlet, toDbDate, unitIds, type Client } from "./common";
import { logOrderVisit } from "./field-day.service";
import { branchFeature } from "./branch-config.service";
import { orderableStock } from "./order-stock";
import { territoryFilters } from "./territory.service";
import { outletInScope, srAreaScope } from "./sr-scope";
import { randomUUID } from "node:crypto";
import { validateAttachment, type UploadedFile } from "@/features/configuration/entity-master-data/supplier/server/supplier.service";
import { getStorage } from "@/lib/storage";
import { activeNoOrderReasons } from "./no-order-reason.service";
import { activeOffersFor, freeUnits, productDiscount, specialDiscount, specialText, type ActiveOffer } from "./offer.service";

/**
 * Retail Order as on Managerium: pick Base Point › Route › Market and a date, and
 * the market's outlets are listed with what each one ordered that day. "+" opens
 * Create Retail Order for one outlet: every item with a price in Standard Price
 * Setup (TP and MRP as of the order date), its item offer, the special discounts
 * (whole-order offers) and "No Order" for an outlet that ordered nothing.
 */

const optUuid = z.preprocess((v) => (v === "" || v === null ? undefined : v), z.guid().optional());
const date = z.string().regex(DATE, "Pick a date.");

// ── Prices and offers ────────────────────────────────────────────────────────

export interface PricedItem {
  id: string;
  code: string;
  name: string;
  uom: string;
  categoryId: string | null;
  category: string | null;
  /** Trade price: what the outlet pays. */
  tp: number;
  mrp: number;
}

/** Items with a current Standard Price Setup row (the latest on or before `day`). */
export async function pricedItems(client: Client, businessUnitIds: string[], day: string): Promise<PricedItem[]> {
  const prices = await client.standardPrice.findMany({
    where: { businessUnitId: { in: businessUnitIds }, effectiveFrom: { lte: toDbDate(day) }, item: { isActive: true } },
    select: { itemId: true, tradingPrice: true, mrp: true, item: { select: { code: true, name: true, uom: true, categoryId: true, category: { select: { name: true } } } } },
    orderBy: { effectiveFrom: "desc" },
  });
  const byItem = new Map<string, PricedItem>();
  for (const p of prices) {
    if (byItem.has(p.itemId)) continue;
    byItem.set(p.itemId, { id: p.itemId, code: p.item.code, name: p.item.name, uom: p.item.uom, categoryId: p.item.categoryId, category: p.item.category?.name ?? null, tp: num(p.tradingPrice), mrp: num(p.mrp) });
  }
  return [...byItem.values()].filter((i) => i.tp > 0).sort((a, b) => a.name.localeCompare(b.name));
}

export interface PricedLine {
  itemId: string;
  qty: number;
  rate: number;
  amount: number;
  discount: number;
  offerId: string | null;
  /** Free goods from an Offer (rate 0). */
  isFree: boolean;
  /** Free goods: the item's name (it may have no price, so the page may not list it). */
  name?: string;
}

/**
 * Prices an order: TP from Standard Price Setup; per line the best Product Discount
 * and the free goods of an Offer (Offer & Discount); then the Special Discount —
 * the one picked, or else the best auto-applied one — when the order amount is in
 * its From–To range. A Special Discount marked "only discount" replaces the item
 * discounts. Used by "Apply Offer" and again on save.
 */
export async function priceLines(
  client: Client,
  input: { businessUnitId: string; date: string; outletId: string; channelId: string | null; lines: { itemId: string; qty: number }[]; specialOfferId?: string },
) {
  const [items, offers] = await Promise.all([
    pricedItems(client, [input.businessUnitId], input.date),
    activeOffersFor(client, { businessUnitId: input.businessUnitId, day: input.date, outletId: input.outletId, channelId: input.channelId }),
  ]);
  const price = new Map(items.map((i) => [i.id, i]));
  const lines: PricedLine[] = [];
  const free: PricedLine[] = [];
  for (const l of input.lines) {
    if (!(l.qty > 0)) continue;
    const item = price.get(l.itemId);
    if (!item) throw badRequest("Some items have no price in Standard Price Setup for this date.");
    const amount = r2(l.qty * item.tp);
    let best: { id: string; discount: number } | null = null;
    let gift: { id: string; itemId: string; qty: number } | null = null;
    for (const o of offers) {
      for (const ol of o.items) {
        if (ol.itemId !== l.itemId) continue;
        if (o.kind === "PRODUCT") {
          const discount = productDiscount(ol, l.qty, item.tp);
          if (discount > 0 && (!best || discount > best.discount)) best = { id: o.id, discount };
        } else if (o.kind === "OFFER") {
          const units = freeUnits(ol, l.qty);
          if (units > 0 && (!gift || units > gift.qty)) gift = { id: o.id, itemId: ol.freeItemId, qty: units };
        }
      }
    }
    lines.push({ itemId: l.itemId, qty: r3(l.qty), rate: item.tp, amount, discount: best?.discount ?? 0, offerId: best?.id ?? null, isFree: false });
    if (gift) free.push({ itemId: gift.itemId, qty: r3(gift.qty), rate: 0, amount: 0, discount: 0, offerId: gift.id, isFree: true });
  }
  if (!lines.length) throw badRequest("Enter an order quantity for at least one item.");
  const subtotal = r2(lines.reduce((t, l) => t + l.amount, 0));
  const lineDiscount = r2(lines.reduce((t, l) => t + l.discount, 0));
  const specials = offers.filter((o) => o.kind === "SPECIAL");
  const baseOf = (o: ActiveOffer) => (o.isOnlyDiscount ? subtotal : r2(subtotal - lineDiscount));
  let picked: ActiveOffer | null = null;
  if (input.specialOfferId) {
    picked = specials.find((o) => o.id === input.specialOfferId) ?? null;
    if (!picked) throw badRequest("The special discount is not valid for this outlet on this date.");
    if (specialDiscount(picked, baseOf(picked)) <= 0) throw badRequest(`${picked.name} is for orders of ${picked.minAmount}${picked.maxAmount !== null ? ` to ${picked.maxAmount}` : "+"} Tk.`);
  } else {
    for (const o of specials.filter((x) => x.isAutoApplied)) if (specialDiscount(o, baseOf(o)) > (picked ? specialDiscount(picked, baseOf(picked)) : 0)) picked = o;
  }
  if (picked?.isOnlyDiscount) for (const l of lines) Object.assign(l, { discount: 0, offerId: null });
  const itemDiscount = r2(lines.reduce((t, l) => t + l.discount, 0));
  const special = picked ? { id: picked.id, name: picked.name, discount: specialDiscount(picked, baseOf(picked)), auto: !input.specialOfferId } : null;
  const discount = r2(itemDiscount + (special?.discount ?? 0));
  if (free.length) {
    const names = new Map((await client.item.findMany({ where: { id: { in: free.map((l) => l.itemId) } }, select: { id: true, name: true } })).map((i) => [i.id, i.name]));
    for (const l of free) l.name = names.get(l.itemId);
  }
  return { lines: [...lines, ...free], subtotal, itemDiscount, special, discount, total: r2(subtotal - discount) };
}

// ── Outlet list (Base Point › Route › Market) ────────────────────────────────

const sheetSchema = z.object({
  date,
  basePointId: optUuid,
  aboveId: optUuid,
  routeId: optUuid,
  marketId: optUuid,
  srId: optUuid,
});

export type SheetStatus = "PENDING" | "ORDERED" | "NO_ORDER";

/** The picked base point / route / market (the most specific) and every node under it. */
export async function areaUnder(actor: Actor, f: { basePointId?: string; routeId?: string; marketId?: string; aboveId?: string }) {
  // The most specific pick: market › route › base point › territory (or a layer above).
  const nodeId = f.marketId || f.routeId || f.basePointId || f.aboveId;
  if (!nodeId) throw badRequest("Pick the base point.");
  const territory = await territoryFilters(actor);
  const path = new Map<string, string[]>();
  for (const l of territory.layers) for (const n of l.nodes) path.set(n.id, n.path);
  if (!path.has(nodeId)) throw badRequest("Unknown base point, route or market.");
  // A signed-in SR: only their Base Points and what is under them (territoryFilters is already limited).
  const allowed = await srAreaScope(actor);
  return { territory, nodeId, under: [...path].filter(([id, p]) => p.includes(nodeId) && (!allowed || allowed.has(id))).map(([id]) => id) };
}

/** Outlets (approved or not) whose area in Outlet Setup is the picked node or below it. */
export async function outletsInArea(actor: Actor, f: { basePointId?: string; routeId?: string; marketId?: string; aboveId?: string }) {
  const { under } = await areaUnder(actor, f);
  const rows = await db().rtmOutlet.findMany({
    where: { businessUnitId: { in: await unitIds(actor) }, areas: { some: { nodeId: { in: under } } }, ...distributorInOffice() },
    select: { id: true, distributor: { select: { id: true, code: true, name: true } } },
  });
  return rows;
}

/**
 * The outlets of the picked base point / route / market (by their area in Outlet
 * Setup) with that day's order: "Pending" until an order or "No Order" is saved.
 */
export async function retailOrderSheet(actor: Actor, raw: unknown) {
  const f = sheetSchema.parse(raw);
  const units = await unitIds(actor);
  const { territory, under } = await areaUnder(actor, f);

  const day = toDbDate(f.date);
  const outlets = await db().rtmOutlet.findMany({
    where: { businessUnitId: { in: units }, isActive: true, approvalStatus: "APPROVED", areas: { some: { nodeId: { in: under } } }, ...distributorInOffice() },
    select: {
      id: true,
      code: true,
      name: true,
      phone: true,
      areas: { orderBy: { lineNo: "asc" }, select: { nodeId: true } },
      orders: {
        where: { orderDate: day, status: { not: "CANCELLED" } },
        orderBy: { createdAt: "desc" },
        select: { id: true, number: true, status: true, total: true, srId: true, sr: { select: { name: true, employeeCode: true } }, lines: { select: { qty: true } } },
      },
      noOrders: { where: { orderDate: day }, select: { id: true, reason: true, note: true, srId: true, sr: { select: { name: true, employeeCode: true } } } },
    },
    orderBy: { name: "asc" },
    take: 3000,
  });

  const coveringSr = (areaIds: string[]) => {
    const main = areaIds.find((id) => under.includes(id)) ?? areaIds[0];
    return main ? territory.salesForce.filter((s) => s.nodeIds.includes(main)) : [];
  };

  const rows = outlets.map((o) => {
    const order = o.orders[0] ?? null;
    const none = o.noOrders[0] ?? null;
    const covering = coveringSr(o.areas.map((a) => a.nodeId));
    const doc = order ?? none;
    const sr = doc?.sr ? { id: doc.srId!, name: doc.sr.name, code: doc.sr.employeeCode } : covering.length === 1 ? { id: covering[0].id, name: covering[0].name, code: covering[0].code } : null;
    const status: SheetStatus = order ? "ORDERED" : none ? "NO_ORDER" : "PENDING";
    return {
      outletId: o.id,
      outletCode: o.code,
      outletName: o.name,
      outletPhone: o.phone,
      srId: sr?.id ?? null,
      sr: sr?.name ?? null,
      srCode: sr?.code ?? null,
      /** Everyone covering the outlet's market, to filter by Sales Force. */
      srIds: [...new Set([...(doc?.srId ? [doc.srId] : []), ...covering.map((s) => s.id)])],
      date: f.date,
      status,
      orderId: order?.id ?? null,
      orderNumber: order?.number ?? null,
      orderStatus: order?.status ?? null,
      itemQty: order ? r3(order.lines.reduce((t, l) => t + num(l.qty), 0)) : 0,
      total: order ? num(order.total) : 0,
      noOrderId: none?.id ?? null,
      noOrderReason: none ? noOrderText(none) : null,
    };
  });
  return f.srId ? rows.filter((r) => r.srIds.includes(f.srId!)) : rows;
}

// ── Create Retail Order form ─────────────────────────────────────────────────

const formSchema = z.object({ outletId: z.guid("Pick an outlet."), date });

/** Everything Create Retail Order shows for one outlet on one day. */
export async function retailOrderForm(actor: Actor, raw: unknown) {
  const f = formSchema.parse(raw);
  const outlet = await requireOutlet(actor, f.outletId);
  const [detail, items, offers, territory, existing, none, noOrderReasons] = await Promise.all([
    db().rtmOutlet.findUniqueOrThrow({
      where: { id: outlet.id },
      select: {
        phone: true,
        address: true,
        channel: { select: { name: true } },
        distributor: { select: { code: true, name: true } },
        areas: { orderBy: { lineNo: "asc" }, select: { nodeId: true } },
      },
    }),
    pricedItems(db(), [outlet.businessUnitId], f.date),
    activeOffersFor(db(), { businessUnitId: outlet.businessUnitId, day: f.date, outletId: outlet.id, channelId: outlet.channelId }),
    territoryFilters(actor),
    db().rtmOrder.findFirst({ where: { outletId: outlet.id, orderDate: toDbDate(f.date), status: { not: "CANCELLED" } }, select: { id: true, number: true } }),
    db().rtmNoOrder.findUnique({ where: { outletId_orderDate: { outletId: outlet.id, orderDate: toDbDate(f.date) } }, select: { id: true, reason: true, note: true, imageKey: true } }),
    activeNoOrderReasons(outlet.businessUnitId),
  ]);
  // Branch Config › Stock Check in Secondary Sales: only what the distributor can still supply.
  const available = (await branchFeature(outlet.businessUnitId, "stockCheckInSecondarySales")) ? await orderableStock(db(), outlet.distributorId, f.date) : null;
  const names = new Map<string, string>();
  for (const l of territory.layers) for (const n of l.nodes) names.set(n.id, n.name);
  const main = detail.areas[0]?.nodeId;
  const pathNames = main ? (territory.layers.flatMap((l) => l.nodes).find((n) => n.id === main)?.path ?? []).map((id) => names.get(id) ?? "") : [];
  const salesForce = main ? territory.salesForce.filter((s) => s.nodeIds.includes(main)) : [];

  /** What each item gets: its Product Discount and its Offer (free goods). */
  const itemOffer = new Map<string, { text: string[]; minQty: number }>();
  const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  for (const o of offers)
    for (const ol of o.items) {
      const entry = itemOffer.get(ol.itemId) ?? { text: [], minQty: 0 };
      if (o.kind === "PRODUCT") entry.text.push(`${o.name}: ${ol.discountBy === "PERCENT" ? `${fmt(ol.discountValue)}%` : `${fmt(ol.discountValue)} Tk/unit`}${ol.maxQty ? ` (up to ${fmt(ol.maxQty)})` : ""}`);
      else if (o.kind === "OFFER") {
        const freeName = ol.freeItemId === ol.itemId ? "free" : `free ${items.find((i) => i.id === ol.freeItemId)?.name ?? "item"}`;
        entry.text.push(`${o.name}: buy ${fmt(ol.buyQty)} get ${fmt(ol.freeQty)} ${freeName}`);
        entry.minQty = entry.minQty ? Math.min(entry.minQty, ol.buyQty) : ol.buyQty;
      }
      itemOffer.set(ol.itemId, entry);
    }

  return {
    outlet: {
      id: outlet.id,
      code: outlet.code,
      name: outlet.name,
      phone: detail.phone,
      address: detail.address,
      channel: detail.channel?.name ?? null,
      distributor: `${detail.distributor.code} · ${detail.distributor.name}`,
      area: pathNames.filter(Boolean).join(" › "),
    },
    date: f.date,
    salesForce: salesForce.map((s) => ({ id: s.id, code: s.code, name: s.name })),
    categories: [...new Map(items.filter((i) => i.categoryId).map((i) => [i.categoryId!, { id: i.categoryId!, name: i.category ?? "" }])).values()].sort((a, b) => a.name.localeCompare(b.name)),
    items: items
      .filter((i) => !available || (available.get(i.id) ?? 0) > 0)
      .map((i) => {
        const o = itemOffer.get(i.id);
        return { ...i, offer: o?.text.join(" · ") || null, minQty: o?.minQty ?? 0, available: available ? (available.get(i.id) ?? 0) : null };
      }),
    /** Branch Config › Stock Check in Secondary Sales is on: items are limited to `available`. */
    stockChecked: available !== null,
    specialDiscounts: offers.filter((o) => o.kind === "SPECIAL").map((o) => ({ id: o.id, name: specialText(o), auto: o.isAutoApplied })),
    existingOrder: existing,
    noOrder: none ? { id: none.id, reason: none.reason, note: none.note, hasImage: Boolean(none.imageKey) } : null,
    /** Configuration › Order Configuration; empty = the SR writes a free-text reason. */
    noOrderReasons,
  };
}

// ── Apply Offer, Save, No Order ──────────────────────────────────────────────

const lineSchema = z.object({ itemId: z.guid(), qty: z.coerce.number().finite().min(0) });
const priceSchema = z.object({
  outletId: z.guid("Pick an outlet."),
  orderDate: date,
  specialOfferId: optUuid,
  lines: z.array(lineSchema).max(500),
});

/** "Apply Offer": the order priced with its offers, nothing saved. */
export async function previewRetailOrder(actor: Actor, raw: unknown) {
  const input = priceSchema.parse(raw);
  const outlet = await requireOutlet(actor, input.outletId);
  return priceLines(db(), { businessUnitId: outlet.businessUnitId, date: input.orderDate, outletId: outlet.id, channelId: outlet.channelId, lines: input.lines, specialOfferId: input.specialOfferId });
}

/** The phone's position when the sales rep saves in the field (logged as their visit). */
const fieldPosition = {
  latitude: z.coerce.number().min(-90).max(90).optional(),
  longitude: z.coerce.number().min(-180).max(180).optional(),
};
const saveSchema = priceSchema.extend({ srId: optUuid, remarks: z.string().trim().max(500).optional().transform((v) => v || undefined), ...fieldPosition });

/** The outlet's order for the day, if it has one (one order per outlet per day). */
export async function assertNoOrderYet(client: Client, outletId: string, day: string) {
  const existing = await client.rtmOrder.findFirst({ where: { outletId, orderDate: toDbDate(day), status: { not: "CANCELLED" } }, select: { number: true } });
  if (existing) throw badRequest(`This outlet already has order ${existing.number} on ${day}. Cancel it to order again.`);
}

export const retailOrderInput = saveSchema;

const noOrderSchema = z.object({
  outletId: z.guid("Pick an outlet."),
  orderDate: date,
  srId: optUuid,
  /** One of the unit's No Order reasons (Configuration › Order Configuration). */
  reasonId: optUuid,
  /** Free text: the reason itself when the unit has no reasons set up, else the SR's note. */
  reason: z.string().trim().max(500).optional().transform((v) => v || undefined),
  ...fieldPosition,
});

/** A No Order's reason as lists show it: the reason's label, then what the SR wrote. */
export const noOrderText = (n: { reason: string | null; note?: string | null }) => [n.reason, n.note].filter(Boolean).join(": ") || null;

/**
 * "No Order": the outlet was visited on the day and ordered nothing. When the unit has
 * No Order reasons, one must be picked; it can ask for a written reason and a photo.
 */
export async function markNoOrder(actor: Actor, raw: unknown, image?: Required<UploadedFile>) {
  const input = noOrderSchema.parse(raw);
  const outlet = await requireOutlet(actor, input.outletId);
  if (input.srId) await requireEmployee(actor, input.srId);
  await assertNoOrderYet(db(), outlet.id, input.orderDate);
  const reasons = await activeNoOrderReasons(outlet.businessUnitId);
  let label: string | null = input.reason ?? null;
  let note: string | null = null;
  let reasonId: string | null = null;
  if (reasons.length) {
    const picked = reasons.find((r) => r.id === input.reasonId);
    if (!picked) throw badRequest("Pick the No Order reason.");
    if (picked.isReasonRequired && !input.reason) throw badRequest(`"${picked.label}" needs a written reason.`);
    if (picked.isImageRequired && !image) throw badRequest(`"${picked.label}" needs a photo of the outlet.`);
    reasonId = picked.id;
    label = picked.label;
    note = input.reason ?? null;
  } else if (input.reasonId) throw badRequest("This business unit has no No Order reasons.");

  let file: { imageKey: string; imageName: string; imageType: string } | null = null;
  if (image) {
    const mimeType = validateAttachment(image);
    if (!mimeType.startsWith("image/")) throw badRequest("The photo must be a PNG, JPEG or WebP image.");
    const key = `rtm-no-orders/${outlet.id}/${randomUUID()}`;
    await getStorage().put(key, image.bytes);
    file = { imageKey: key, imageName: (image.name.replace(/[\u0000-\u001f\u007f"\\/]/g, "_").trim() || "photo").slice(0, 255), imageType: mimeType };
  }

  const day = toDbDate(input.orderDate);
  const where = { outletId_orderDate: { outletId: outlet.id, orderDate: day } };
  const old = await db().rtmNoOrder.findUnique({ where, select: { imageKey: true } });
  const data = { srId: input.srId ?? null, reasonId, reason: label, note, ...(file ?? { imageKey: null, imageName: null, imageType: null }) };
  try {
    await db().rtmNoOrder.upsert({ where, create: { businessUnitId: outlet.businessUnitId, outletId: outlet.id, orderDate: day, createdBy: actorName(actor), ...data }, update: data });
  } catch (error) {
    if (file) await getStorage().delete(file.imageKey).catch(() => undefined);
    throw error;
  }
  if (old?.imageKey && old.imageKey !== file?.imageKey) await getStorage().delete(old.imageKey).catch(() => undefined);
  const text = noOrderText({ reason: label, note });
  await logOrderVisit(actor, { srId: input.srId, outletId: outlet.id, latitude: input.latitude, longitude: input.longitude, remarks: `No Order${text ? `: ${text}` : ""}` });
  return { outletId: outlet.id, orderDate: input.orderDate };
}

/** The photo taken with a No Order. */
export async function readNoOrderImage(actor: Actor, id: string) {
  const row = await db().rtmNoOrder.findFirst({ where: { id, businessUnitId: { in: await unitIds(actor) }, ...(await outletInScope(actor)) }, select: { imageKey: true, imageName: true, imageType: true } });
  if (!row?.imageKey) throw notFound("No Order photo");
  const bytes = await getStorage().get(row.imageKey);
  if (!bytes) throw notFound("No Order photo");
  return { bytes, mimeType: row.imageType ?? "application/octet-stream", originalName: row.imageName ?? "photo" };
}

/** Undo "No Order" so the outlet is Pending again. */
export async function clearNoOrder(actor: Actor, id: string) {
  const units = await unitIds(actor);
  const row = await db().rtmNoOrder.findFirst({ where: { id, businessUnitId: { in: units }, ...(await outletInScope(actor)) }, select: { id: true, orderDate: true, imageKey: true } });
  if (!row) throw notFound("No Order");
  await db().rtmNoOrder.delete({ where: { id } });
  if (row.imageKey) await getStorage().delete(row.imageKey).catch(() => undefined);
  return { orderDate: fromDbDate(row.orderDate) };
}
