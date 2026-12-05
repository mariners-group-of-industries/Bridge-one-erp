import { randomUUID } from "node:crypto";
import { z } from "zod";
import { badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { getStorage } from "@/lib/storage";
import { validateAttachment, type UploadedFile } from "@/features/configuration/entity-master-data/supplier/server/supplier.service";
import { DATE, actorName, fromDbDate, num, r2, toDbDate, unitIds, type Client } from "./common";
import { categoryPaths, itemRow, ITEM_SELECT } from "./masters.service";

/**
 * RTM Offer & Discount (Managerium), three tabs:
 *
 * - SPECIAL  Special Discount: a discount on the whole order (percent or Tk) when the
 *            order amount is between From Amount and To Amount; for the outlets of
 *            Outlet Setup, or every outlet when "Is Open". "Is Auto Applied" gives it
 *            without picking it on the order; "Is Only Discount Applied" drops the
 *            item discounts of an order that gets it.
 * - PRODUCT  Product Discount: per item, percent of the trade price or Tk per unit,
 *            on up to Max Quantity units of an order.
 * - OFFER    Offer (Item Offer): every Buy Qty of an item gives Free Qty of an item
 *            (the same one unless another is set), at most Max Quantity free.
 *
 * Every kind covers a Sales Setup node (Layer › Layer Wise) and every node below
 * it, between its start and end. Retail orders and direct deliveries are priced
 * with them (see `priceLines` in retail-order.service.ts).
 */

export const OFFER_KINDS = ["SPECIAL", "PRODUCT", "OFFER"] as const;
export type OfferKind = (typeof OFFER_KINDS)[number];
const PREFIX: Record<OfferKind, string> = { SPECIAL: "SD-", PRODUCT: "PD-", OFFER: "OF-" };

const blank = (v: unknown) => (v === "" || v === null ? undefined : v);
const text = (max: number) => z.string().trim().max(max).optional().transform((v) => v || undefined);
const optUuid = z.preprocess(blank, z.guid().optional());
const money = (label: string) => z.preprocess(blank, z.coerce.number({ error: `Enter the ${label}.` }).finite().min(0, `The ${label} cannot be negative.`));
const optQty = z.preprocess(blank, z.coerce.number().finite().positive().optional());
const optPct = z.preprocess(blank, z.coerce.number().finite().min(0).max(100).optional());
/** A date and time as the page's datetime-local gives it (Asia/Dhaka). */
const when = (label: string) => z.string({ error: `Pick the ${label}.` }).regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, `Pick the ${label}.`);
const discountBy = z.enum(["PERCENT", "AMOUNT"], { error: "Pick Discount By." });

/** Dhaka is UTC+6 all year. */
const instant = (local: string) => new Date(`${local}:00+06:00`);
const local = (d: Date | null) => (d ? new Date(d.getTime() + 6 * 3_600_000).toISOString().slice(0, 16) : null);

const common = {
  name: z.string().trim().min(1, "Enter the offer name.").max(150),
  layerId: optUuid,
  nodeId: optUuid,
  startAt: when("start date"),
  endAt: when("end date"),
  remarks: text(500),
  isActive: z.boolean().default(true),
};

const specialSchema = z.object({
  kind: z.literal("SPECIAL"),
  ...common,
  isOpen: z.boolean().default(false),
  isOnlyDiscount: z.boolean().default(false),
  isAutoApplied: z.boolean().default(false),
  minAmount: money("From Amount"),
  maxAmount: money("To Amount"),
  discountBy,
  discountValue: z.coerce.number().finite().positive("Enter the discount."),
  outletIds: z.array(z.guid()).max(5000).default([]),
});

const productSchema = z.object({
  kind: z.literal("PRODUCT"),
  ...common,
  paymentType: z.enum(["ALL", "CASH", "CREDIT"], { error: "Pick the payment type." }),
  items: z
    .array(
      z.object({
        itemId: z.guid(),
        discountBy,
        discountValue: z.coerce.number().finite().positive("Every item needs a discount value."),
        internalPercent: optPct,
        supplierPercent: optPct,
        maxQty: optQty,
      }),
    )
    .min(1, "Add at least one item.")
    .max(2000),
});

const offerSchema = z.object({
  kind: z.literal("OFFER"),
  ...common,
  offerType: z.enum(["ITEM"]).default("ITEM"),
  channelId: optUuid,
  items: z
    .array(
      z.object({
        itemId: z.guid(),
        buyQty: z.coerce.number().finite().positive("Every item needs a Buy Qty."),
        freeItemId: optUuid,
        freeQty: z.coerce.number().finite().positive("Every item needs a Free Qty."),
        maxQty: optQty,
      }),
    )
    .min(1, "Add at least one item.")
    .max(2000),
});

const saveSchema = z
  .discriminatedUnion("kind", [specialSchema, productSchema, offerSchema])
  .refine((o) => o.endAt > o.startAt, { message: "The end must be after the start.", path: ["endAt"] })
  .refine((o) => !o.layerId || o.nodeId, { message: "Pick the Layer Wise (which one of the layer).", path: ["nodeId"] })
  .refine((o) => o.kind !== "SPECIAL" || o.maxAmount >= o.minAmount, { message: "To Amount must be at least the From Amount.", path: ["maxAmount"] })
  .refine((o) => o.kind !== "SPECIAL" || o.discountBy !== "PERCENT" || o.discountValue <= 100, { message: "A percentage is at most 100.", path: ["discountValue"] })
  .refine((o) => o.kind !== "SPECIAL" || o.isOpen || o.outletIds.length > 0, { message: "Add outlets in Outlet Setup, or tick Is Open for every outlet.", path: ["outletIds"] })
  .refine((o) => o.kind !== "PRODUCT" || o.items.every((i) => i.discountBy !== "PERCENT" || i.discountValue <= 100), { message: "A percentage is at most 100.", path: ["items"] })
  .refine(
    (o) => o.kind !== "PRODUCT" || o.items.every((i) => (i.internalPercent === undefined && i.supplierPercent === undefined) || Math.abs((i.internalPercent ?? 0) + (i.supplierPercent ?? 0) - 100) < 0.001),
    { message: "Internal and supplier contribution must add up to 100%.", path: ["items"] },
  );

type SaveInput = z.infer<typeof saveSchema>;

const listSchema = z.object({
  kind: z.enum(OFFER_KINDS).default("SPECIAL"),
  layerId: optUuid,
  nodeId: optUuid,
  status: z.enum(["all", "active", "inactive"]).default("all"),
  from: z.preprocess(blank, z.string().regex(DATE).optional()),
  to: z.preprocess(blank, z.string().regex(DATE).optional()),
});

async function primaryUnit(actor: Actor) {
  const [id] = await unitIds(actor);
  if (!id) throw badRequest("You do not have access to any business unit.");
  return id;
}

const discountOf = (o: { discountBy: string | null; discountPercent: unknown; discountAmount: unknown }) =>
  o.discountBy === "AMOUNT" ? num(o.discountAmount) : o.discountBy === "PERCENT" ? num(o.discountPercent) : num(o.discountPercent) || num(o.discountAmount);

// ── List ─────────────────────────────────────────────────────────────────────

export async function listRtmOffers(actor: Actor, raw: unknown) {
  const f = listSchema.parse(raw);
  const units = await unitIds(actor);
  const rows = await db().rtmOffer.findMany({
    where: {
      businessUnitId: { in: units },
      kind: f.kind,
      ...(f.nodeId ? { nodeId: f.nodeId } : f.layerId ? { layerId: f.layerId } : {}),
      ...(f.status === "active" ? { isActive: true } : f.status === "inactive" ? { isActive: false } : {}),
      ...(f.to ? { validFrom: { lte: toDbDate(f.to) } } : {}),
      ...(f.from ? { validTo: { gte: toDbDate(f.from) } } : {}),
    },
    include: {
      layer: { select: { name: true } },
      node: { select: { name: true } },
      channel: { select: { name: true } },
      _count: { select: { items: true, outlets: true } },
    },
    orderBy: [{ createdAt: "desc" }],
  });
  return rows.map((o) => ({
    id: o.id,
    kind: o.kind as OfferKind,
    code: o.code ?? "",
    name: o.name,
    layer: o.layer?.name ?? "All",
    layerWise: o.node?.name ?? "All",
    channel: o.channel?.name ?? "All",
    remarks: o.remarks,
    startAt: local(o.startAt) ?? `${fromDbDate(o.validFrom)}T00:00`,
    endAt: local(o.endAt) ?? `${fromDbDate(o.validTo)}T23:59`,
    minAmount: o.minAmount === null ? null : num(o.minAmount),
    maxAmount: o.maxAmount === null ? null : num(o.maxAmount),
    discountBy: o.discountBy,
    discountValue: discountOf(o),
    paymentType: o.paymentType,
    offerType: o.offerType,
    isOpen: o.isOpen,
    isOnlyDiscount: o.isOnlyDiscount,
    isAutoApplied: o.isAutoApplied,
    isActive: o.isActive,
    items: o._count.items,
    outlets: o._count.outlets,
    createdBy: o.createdBy,
    createdAt: o.createdAt.toISOString(),
    updatedAt: o.updatedAt.toISOString(),
  }));
}

// ── One offer ────────────────────────────────────────────────────────────────

/** Trade price (Standard Price Setup) of each item today. */
async function tradePrices(client: Client, businessUnitId: string, itemIds: string[]) {
  if (!itemIds.length) return new Map<string, number>();
  const rows = await client.standardPrice.findMany({
    where: { businessUnitId, itemId: { in: itemIds }, effectiveFrom: { lte: new Date() } },
    select: { itemId: true, tradingPrice: true },
    orderBy: { effectiveFrom: "desc" },
  });
  const out = new Map<string, number>();
  for (const r of rows) if (!out.has(r.itemId)) out.set(r.itemId, num(r.tradingPrice));
  return out;
}

export async function getRtmOffer(actor: Actor, id: string) {
  const units = await unitIds(actor);
  const o = await db().rtmOffer.findFirst({
    where: { id, businessUnitId: { in: units } },
    include: {
      layer: { select: { name: true } },
      node: { select: { name: true } },
      channel: { select: { name: true } },
      items: { orderBy: { lineNo: "asc" }, include: { item: { select: ITEM_SELECT }, freeItem: { select: { id: true, code: true, name: true, uom: true } } } },
      outlets: { include: { outlet: { select: { id: true, code: true, name: true, channel: { select: { name: true } }, distributor: { select: { name: true } } } } } },
    },
  });
  if (!o) throw notFound("Offer");
  const [{ paths }, prices] = await Promise.all([categoryPaths([o.businessUnitId]), tradePrices(db(), o.businessUnitId, o.items.map((i) => i.itemId))]);
  return {
    id: o.id,
    kind: o.kind as OfferKind,
    code: o.code ?? "",
    name: o.name,
    layerId: o.layerId,
    layer: o.layer?.name ?? null,
    nodeId: o.nodeId,
    layerWise: o.node?.name ?? null,
    channelId: o.channelId,
    channel: o.channel?.name ?? null,
    startAt: local(o.startAt) ?? `${fromDbDate(o.validFrom)}T00:00`,
    endAt: local(o.endAt) ?? `${fromDbDate(o.validTo)}T23:59`,
    remarks: o.remarks,
    isActive: o.isActive,
    isOpen: o.isOpen,
    isOnlyDiscount: o.isOnlyDiscount,
    isAutoApplied: o.isAutoApplied,
    minAmount: o.minAmount === null ? null : num(o.minAmount),
    maxAmount: o.maxAmount === null ? null : num(o.maxAmount),
    discountBy: o.discountBy,
    discountValue: discountOf(o),
    paymentType: o.paymentType,
    offerType: o.offerType,
    attachment: o.attachmentKey ? { name: o.attachmentName ?? "Attachment", type: o.attachmentType } : null,
    createdBy: o.createdBy,
    updatedBy: o.updatedBy,
    items: o.items.map((l) => ({
      ...itemRow(l.item, paths),
      tp: prices.get(l.itemId) ?? 0,
      discountBy: l.discountBy,
      discountValue: l.discountValue === null ? null : num(l.discountValue),
      internalPercent: l.internalPercent === null ? null : num(l.internalPercent),
      supplierPercent: l.supplierPercent === null ? null : num(l.supplierPercent),
      maxQty: l.maxQty === null ? null : num(l.maxQty),
      buyQty: l.buyQty === null ? null : num(l.buyQty),
      freeItemId: l.freeItemId,
      freeItem: l.freeItem ? `${l.freeItem.code} · ${l.freeItem.name}` : null,
      freeQty: l.freeQty === null ? null : num(l.freeQty),
    })),
    outlets: o.outlets
      .map((x) => ({ id: x.outlet.id, code: x.outlet.code, name: x.outlet.name, channel: x.outlet.channel?.name ?? null, distributor: x.outlet.distributor.name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

// ── Form options ─────────────────────────────────────────────────────────────

/** Layers and their nodes (Sales Setup), outlet groups (channels), the category tree and items with today's trade price. */
export async function rtmOfferOptions(actor: Actor) {
  const units = await unitIds(actor);
  const inUnits = { businessUnitId: { in: units } };
  const [layers, nodes, channels, { all, paths }, items] = await Promise.all([
    db().salesTerritoryLayer.findMany({ where: inUnits, select: { id: true, name: true, level: true }, orderBy: { level: "asc" } }),
    db().salesTerritoryNode.findMany({ where: { ...inUnits, isActive: true }, select: { id: true, layerId: true, code: true, name: true }, orderBy: { name: "asc" } }),
    db().rtmChannel.findMany({ where: { ...inUnits, isActive: true }, select: { id: true, name: true, _count: { select: { outlets: true } } }, orderBy: { name: "asc" } }),
    categoryPaths(units),
    db().item.findMany({ where: { ...inUnits, isActive: true }, select: { ...ITEM_SELECT, businessUnitId: true }, orderBy: { name: "asc" } }),
  ]);
  const prices = new Map<string, number>();
  for (const unit of units) {
    const own = items.filter((i) => i.businessUnitId === unit).map((i) => i.id);
    for (const [id, tp] of await tradePrices(db(), unit, own)) prices.set(id, tp);
  }
  return {
    // Layers with entries only (a business unit without a Sales Setup adds nothing).
    layers: layers
      .map((l) => ({ ...l, nodes: nodes.filter((n) => n.layerId === l.id).map((n) => ({ id: n.id, code: n.code, name: n.name })) }))
      .filter((l) => l.nodes.length > 0),
    channels: channels.map((c) => ({ id: c.id, name: c.name, outlets: c._count.outlets })),
    categories: all.map((c) => ({ id: c.id, parentId: c.parentId, level: c.level, name: c.name })).sort((a, b) => a.name.localeCompare(b.name)),
    items: items.map((i) => ({ ...itemRow(i, paths), tp: prices.get(i.id) ?? 0 })),
  };
}

const outletSearchSchema = z.object({ q: text(100), channelId: optUuid });

/** Outlet Setup of a Special Discount: outlets matching 3+ letters, or every outlet of an outlet group. */
export async function searchOfferOutlets(actor: Actor, raw: unknown) {
  const f = outletSearchSchema.parse(raw);
  const units = await unitIds(actor);
  if (!f.channelId && (f.q ?? "").length < 3) return [];
  const rows = await db().rtmOutlet.findMany({
    where: {
      businessUnitId: { in: units },
      isActive: true,
      ...(f.channelId ? { channelId: f.channelId } : {}),
      ...(f.q ? { OR: [{ name: { contains: f.q, mode: "insensitive" } }, { code: { contains: f.q, mode: "insensitive" } }, { phone: { contains: f.q } }] } : {}),
    },
    select: { id: true, code: true, name: true, channel: { select: { name: true } }, distributor: { select: { name: true } } },
    orderBy: { name: "asc" },
    take: f.channelId ? 5000 : 50,
  });
  return rows.map((o) => ({ id: o.id, code: o.code, name: o.name, channel: o.channel?.name ?? null, distributor: o.distributor.name }));
}

// ── Save ─────────────────────────────────────────────────────────────────────

/** Checks everything the offer points at belongs to `unit` (outside the transaction). */
async function checkRefs(unit: string, input: SaveInput) {
  if (input.nodeId) {
    const node = await db().salesTerritoryNode.findFirst({ where: { id: input.nodeId, businessUnitId: unit }, select: { layerId: true } });
    if (!node) throw badRequest("Pick a Layer Wise from Sales Setup.");
    if (input.layerId && node.layerId !== input.layerId) throw badRequest("The Layer Wise is not on the chosen layer.");
    input.layerId = node.layerId;
  }
  if (input.kind === "OFFER" && input.channelId && !(await db().rtmChannel.count({ where: { id: input.channelId, businessUnitId: unit } }))) throw badRequest("Pick a customer group (Distribution Channel).");
  if (input.kind !== "SPECIAL") {
    const ids = [...new Set(input.items.flatMap((i) => [i.itemId, ...("freeItemId" in i && i.freeItemId ? [i.freeItemId] : [])]))];
    if (new Set(input.items.map((i) => i.itemId)).size !== input.items.length) throw badRequest("An item is added twice.");
    if ((await db().item.count({ where: { id: { in: ids }, businessUnitId: unit } })) !== ids.length) throw badRequest("Some items are not in this business unit.");
  } else if (!input.isOpen) {
    const ids = [...new Set(input.outletIds)];
    if ((await db().rtmOutlet.count({ where: { id: { in: ids }, businessUnitId: unit } })) !== ids.length) throw badRequest("Some outlets are not in this business unit.");
  }
}

/** A new offer's business unit: that of its Layer Wise, else of its items or outlets, else the first one. */
async function unitOf(actor: Actor, units: string[], input: SaveInput) {
  const inUnits = { businessUnitId: { in: units } };
  const from =
    (input.nodeId && (await db().salesTerritoryNode.findFirst({ where: { id: input.nodeId, ...inUnits }, select: { businessUnitId: true } }))) ||
    (input.kind !== "SPECIAL" && input.items[0] && (await db().item.findFirst({ where: { id: input.items[0].itemId, ...inUnits }, select: { businessUnitId: true } }))) ||
    (input.kind === "SPECIAL" && input.outletIds[0] && (await db().rtmOutlet.findFirst({ where: { id: input.outletIds[0], ...inUnits }, select: { businessUnitId: true } })));
  return from ? from.businessUnitId : primaryUnit(actor);
}

export async function saveRtmOffer(actor: Actor, raw: unknown, id?: string) {
  const input = saveSchema.parse(raw);
  const units = await unitIds(actor);
  let unit: string;
  if (id) {
    const existing = await db().rtmOffer.findFirst({ where: { id, businessUnitId: { in: units } }, select: { businessUnitId: true, kind: true } });
    if (!existing) throw notFound("Offer");
    if (existing.kind !== input.kind) throw badRequest("An offer cannot change its tab.");
    unit = existing.businessUnitId;
  } else unit = await unitOf(actor, units, input);
  await checkRefs(unit, input);

  const by = actorName(actor);
  const startAt = instant(input.startAt);
  const endAt = instant(input.endAt);
  const data = {
    name: input.name,
    layerId: input.layerId ?? null,
    nodeId: input.nodeId ?? null,
    startAt,
    endAt,
    validFrom: toDbDate(input.startAt.slice(0, 10)),
    validTo: toDbDate(input.endAt.slice(0, 10)),
    remarks: input.remarks ?? null,
    isActive: input.isActive,
    updatedBy: by,
    channelId: input.kind === "OFFER" ? (input.channelId ?? null) : null,
    isOpen: input.kind === "SPECIAL" && input.isOpen,
    isOnlyDiscount: input.kind === "SPECIAL" && input.isOnlyDiscount,
    isAutoApplied: input.kind === "SPECIAL" && input.isAutoApplied,
    minAmount: input.kind === "SPECIAL" ? input.minAmount : null,
    maxAmount: input.kind === "SPECIAL" ? input.maxAmount : null,
    discountBy: input.kind === "SPECIAL" ? input.discountBy : null,
    discountPercent: input.kind === "SPECIAL" && input.discountBy === "PERCENT" ? input.discountValue : null,
    discountAmount: input.kind === "SPECIAL" && input.discountBy === "AMOUNT" ? input.discountValue : null,
    paymentType: input.kind === "PRODUCT" ? input.paymentType : null,
    offerType: input.kind === "OFFER" ? input.offerType : null,
  };

  return db().$transaction(async (tx) => {
    let offerId = id;
    if (offerId) {
      await tx.rtmOffer.update({ where: { id: offerId }, data });
      await tx.rtmOfferItem.deleteMany({ where: { offerId } });
      await tx.rtmOfferOutlet.deleteMany({ where: { offerId } });
    } else {
      const prefix = `${PREFIX[input.kind]}${input.startAt.slice(2, 4)}${input.startAt.slice(5, 7)}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`rtm-offer:${unit}:${prefix}`}))`;
      const last = await tx.rtmOffer.findFirst({ where: { businessUnitId: unit, code: { startsWith: prefix } }, orderBy: { code: "desc" }, select: { code: true } });
      const next = (Number(last?.code?.slice(prefix.length)) || 0) + 1;
      offerId = (await tx.rtmOffer.create({ data: { ...data, businessUnitId: unit, kind: input.kind, code: `${prefix}${String(next).padStart(4, "0")}`, createdBy: by }, select: { id: true } })).id;
    }
    if (input.kind === "PRODUCT")
      await tx.rtmOfferItem.createMany({
        data: input.items.map((i, n) => ({ offerId: offerId!, lineNo: n + 1, itemId: i.itemId, discountBy: i.discountBy, discountValue: i.discountValue, internalPercent: i.internalPercent ?? null, supplierPercent: i.supplierPercent ?? null, maxQty: i.maxQty ?? null })),
      });
    else if (input.kind === "OFFER")
      await tx.rtmOfferItem.createMany({
        data: input.items.map((i, n) => ({ offerId: offerId!, lineNo: n + 1, itemId: i.itemId, buyQty: i.buyQty, freeItemId: i.freeItemId ?? null, freeQty: i.freeQty, maxQty: i.maxQty ?? null })),
      });
    else if (!input.isOpen) await tx.rtmOfferOutlet.createMany({ data: [...new Set(input.outletIds)].map((outletId) => ({ offerId: offerId!, outletId })) });
    return { id: offerId! };
  });
}

export async function setRtmOfferActive(actor: Actor, id: string, raw: unknown) {
  const { isActive } = z.object({ isActive: z.boolean() }).parse(raw);
  const units = await unitIds(actor);
  const o = await db().rtmOffer.findFirst({ where: { id, businessUnitId: { in: units } }, select: { id: true } });
  if (!o) throw notFound("Offer");
  await db().rtmOffer.update({ where: { id }, data: { isActive, updatedBy: actorName(actor) } });
  return { id, isActive };
}

// ── Attachment ───────────────────────────────────────────────────────────────

async function ownOffer(actor: Actor, id: string) {
  const units = await unitIds(actor);
  const o = await db().rtmOffer.findFirst({ where: { id, businessUnitId: { in: units } }, select: { id: true, attachmentKey: true, attachmentName: true, attachmentType: true } });
  if (!o) throw notFound("Offer");
  return o;
}

export async function setRtmOfferAttachment(actor: Actor, id: string, file: Required<UploadedFile>) {
  const o = await ownOffer(actor, id);
  const mimeType = validateAttachment(file);
  const key = `rtm-offers/${id}/${randomUUID()}`;
  await getStorage().put(key, file.bytes);
  const name = (file.name.replace(/[\u0000-\u001f\u007f"\\/]/g, "_").trim() || "attachment").slice(0, 255);
  try {
    await db().rtmOffer.update({ where: { id }, data: { attachmentKey: key, attachmentName: name, attachmentType: mimeType } });
  } catch (error) {
    await getStorage().delete(key).catch(() => undefined);
    throw error;
  }
  if (o.attachmentKey) await getStorage().delete(o.attachmentKey).catch(() => undefined);
  return { name, type: mimeType };
}

export async function readRtmOfferAttachment(actor: Actor, id: string) {
  const o = await ownOffer(actor, id);
  if (!o.attachmentKey) throw notFound("Attachment");
  const bytes = await getStorage().get(o.attachmentKey);
  if (!bytes) throw notFound("Attachment file");
  return { bytes, mimeType: o.attachmentType ?? "application/octet-stream", originalName: o.attachmentName ?? "attachment" };
}

export async function deleteRtmOfferAttachment(actor: Actor, id: string) {
  const o = await ownOffer(actor, id);
  if (!o.attachmentKey) return;
  await db().rtmOffer.update({ where: { id }, data: { attachmentKey: null, attachmentName: null, attachmentType: null } });
  await getStorage().delete(o.attachmentKey).catch(() => undefined);
}

// ── Offers an order can get ──────────────────────────────────────────────────

export interface ActiveOffer {
  id: string;
  kind: OfferKind;
  name: string;
  minAmount: number;
  maxAmount: number | null;
  discountBy: "PERCENT" | "AMOUNT";
  discountValue: number;
  isOnlyDiscount: boolean;
  isAutoApplied: boolean;
  items: { itemId: string; discountBy: "PERCENT" | "AMOUNT"; discountValue: number; maxQty: number | null; buyQty: number; freeItemId: string; freeQty: number }[];
}

/** The outlet's Sales Setup nodes (its coverage areas) and every node above them. */
async function outletNodes(client: Client, outletId: string) {
  const areas = await client.rtmOutletArea.findMany({ where: { outletId }, select: { nodeId: true } });
  const out = new Set<string>();
  let frontier = areas.map((a) => a.nodeId);
  for (let depth = 0; frontier.length && depth < 20; depth++) {
    frontier.forEach((id) => out.add(id));
    const parents = await client.salesTerritoryNode.findMany({ where: { id: { in: frontier } }, select: { parentId: true } });
    frontier = parents.map((p) => p.parentId).filter((p): p is string => !!p && !out.has(p));
  }
  return out;
}

/**
 * Active offers for one outlet on `day`: running that day, on a Sales Setup node
 * above (or at) the outlet's area, for its customer group, and — Special Discount —
 * open or with the outlet in its Outlet Setup.
 */
export async function activeOffersFor(client: Client, input: { businessUnitId: string; day: string; outletId: string; channelId: string | null }): Promise<ActiveOffer[]> {
  const d = toDbDate(input.day);
  const [rows, nodes] = await Promise.all([
    client.rtmOffer.findMany({
      where: { businessUnitId: input.businessUnitId, isActive: true, validFrom: { lte: d }, validTo: { gte: d }, OR: [{ channelId: null }, ...(input.channelId ? [{ channelId: input.channelId }] : [])] },
      include: { items: true, outlets: { where: { outletId: input.outletId }, select: { id: true } } },
      orderBy: { name: "asc" },
    }),
    outletNodes(client, input.outletId),
  ]);
  return rows
    .filter((o) => !o.nodeId || nodes.has(o.nodeId))
    .filter((o) => o.kind !== "SPECIAL" || o.isOpen || o.outlets.length > 0)
    .map((o) => ({
      id: o.id,
      kind: o.kind as OfferKind,
      name: o.name,
      minAmount: num(o.minAmount),
      maxAmount: o.maxAmount === null ? null : num(o.maxAmount),
      discountBy: o.discountBy === "AMOUNT" || (!o.discountBy && num(o.discountAmount) > 0 && !num(o.discountPercent)) ? "AMOUNT" : "PERCENT",
      discountValue: discountOf(o),
      isOnlyDiscount: o.isOnlyDiscount,
      isAutoApplied: o.isAutoApplied,
      items: o.items.map((i) => ({
        itemId: i.itemId,
        discountBy: i.discountBy === "AMOUNT" ? "AMOUNT" : "PERCENT",
        discountValue: num(i.discountValue),
        maxQty: i.maxQty === null ? null : num(i.maxQty),
        buyQty: num(i.buyQty),
        freeItemId: i.freeItemId ?? i.itemId,
        freeQty: num(i.freeQty),
      })),
    }));
}

/** Product Discount of `qty` units at trade price `tp`. */
export const productDiscount = (line: ActiveOffer["items"][number], qty: number, tp: number) => {
  const units = line.maxQty ? Math.min(qty, line.maxQty) : qty;
  const perUnit = line.discountBy === "PERCENT" ? (tp * line.discountValue) / 100 : line.discountValue;
  return Math.min(r2(qty * tp), r2(perUnit * units));
};

/** Free units an Offer line gives for `qty` units bought. */
export const freeUnits = (line: ActiveOffer["items"][number], qty: number) => {
  if (!(line.buyQty > 0) || qty < line.buyQty) return 0;
  const free = Math.floor(qty / line.buyQty + 1e-9) * line.freeQty;
  return line.maxQty ? Math.min(free, line.maxQty) : free;
};

/** Special Discount on an order amount (0 when the amount is outside From–To). */
export const specialDiscount = (o: ActiveOffer, amount: number) => {
  if (amount < o.minAmount || (o.maxAmount !== null && amount > o.maxAmount)) return 0;
  return Math.min(amount, o.discountBy === "PERCENT" ? r2((amount * o.discountValue) / 100) : o.discountValue);
};

const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
export const specialText = (o: ActiveOffer) =>
  `${o.name} (${o.discountBy === "PERCENT" ? `${fmt(o.discountValue)}%` : `${fmt(o.discountValue)} Tk`} on ${fmt(o.minAmount)}${o.maxAmount !== null ? `–${fmt(o.maxAmount)}` : "+"} Tk${o.isAutoApplied ? ", auto" : ""}${o.isOnlyDiscount ? ", no item discount" : ""})`;
