import { z } from "zod";
import { badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { DISTRIBUTOR, MONTH, actorName, num, requireDistributor, requireEmployee, unitIds, inOffice, distributorInOffice, selectedOffice } from "./common";
import { inSerialOrder } from "./item-serial-order";

const text = (max: number) => z.string().trim().max(max).optional().transform((v) => v || undefined);
const uuid = z.guid();
const optUuid = z.preprocess((v) => (v === "" ? undefined : v), z.guid().optional());
const optNum = z.preprocess((v) => (v === "" || v === null ? undefined : v), z.coerce.number().finite().min(0).optional());

// ── Settings ─────────────────────────────────────────────────────────────────

/** RTM settings and their defaults (Configuration page). */
export const RTM_SETTINGS = {
  outletCodePrefix: { label: "Outlet code prefix", default: "OUT-", hint: "New outlets are numbered with this prefix." },
  allowDirectDelivery: { label: "Allow direct delivery", default: "true", hint: "Deliveries without a retail order (true / false)." },
  enforceCreditLimit: { label: "Enforce outlet credit limit", default: "true", hint: "Block deliveries that take an outlet over its credit limit (true / false)." },
  weeklyHoliday: { label: "Weekly holiday", default: "FRIDAY", hint: "Day the SR calendar marks as weekend (MONDAY … SUNDAY)." },
  workStartTime: { label: "Work start time", default: "09:00", hint: "Check-ins after this time are shown as late (HH:MM)." },
} as const;
export type RtmSettingKey = keyof typeof RTM_SETTINGS;

const DAYS = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];
const settingRules: Record<RtmSettingKey, (v: string) => boolean> = {
  outletCodePrefix: (v) => /^[A-Za-z0-9-]{1,10}$/.test(v),
  allowDirectDelivery: (v) => v === "true" || v === "false",
  enforceCreditLimit: (v) => v === "true" || v === "false",
  weeklyHoliday: (v) => DAYS.includes(v),
  workStartTime: (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v),
};

export async function getSettings(businessUnitId: string, client: Pick<ReturnType<typeof db>, "rtmSetting"> = db()): Promise<Record<RtmSettingKey, string>> {
  const rows = await client.rtmSetting.findMany({ where: { businessUnitId } });
  const stored = new Map(rows.map((r) => [r.key, r.value]));
  return Object.fromEntries((Object.keys(RTM_SETTINGS) as RtmSettingKey[]).map((k) => [k, stored.get(k) ?? RTM_SETTINGS[k].default])) as Record<RtmSettingKey, string>;
}

async function primaryUnit(actor: Actor, businessUnitId?: string) {
  const units = await unitIds(actor);
  const id = businessUnitId && units.includes(businessUnitId) ? businessUnitId : units[0];
  if (!id) throw badRequest("You do not have access to any business unit.");
  return id;
}

export async function readSettings(actor: Actor, businessUnitId?: string) {
  const unit = await primaryUnit(actor, businessUnitId);
  const units = await db().businessUnit.findMany({ where: { id: { in: await unitIds(actor) } }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  return {
    businessUnitId: unit,
    businessUnits: units,
    settings: await getSettings(unit),
    definitions: Object.entries(RTM_SETTINGS).map(([key, d]) => ({ key, label: d.label, hint: d.hint, default: d.default })),
  };
}

export async function saveSettings(actor: Actor, raw: unknown) {
  const input = z.object({ businessUnitId: uuid, settings: z.record(z.string(), z.string().trim().max(300)) }).parse(raw);
  const unit = await primaryUnit(actor, input.businessUnitId);
  const entries = Object.entries(input.settings).filter((e): e is [RtmSettingKey, string] => e[0] in RTM_SETTINGS);
  for (const [k, v] of entries) if (!settingRules[k](v)) throw badRequest(`${RTM_SETTINGS[k].label}: invalid value "${v}".`);
  await db().$transaction(
    entries.map(([key, value]) =>
      db().rtmSetting.upsert({
        where: { businessUnitId_key: { businessUnitId: unit, key } },
        create: { businessUnitId: unit, key, value, updatedBy: actorName(actor) },
        update: { value, updatedBy: actorName(actor) },
      }),
    ),
  );
  return readSettings(actor, unit);
}

// ── Lookups for forms and filters ────────────────────────────────────────────

export async function lookups(actor: Actor) {
  const units = await unitIds(actor);
  const [distributors, outlets, channels, routes, srs, items] = await Promise.all([
    db().customer.findMany({ where: { businessUnitId: { in: units }, AND: [DISTRIBUTOR], isActive: true, ...inOffice() }, select: { id: true, code: true, name: true, businessUnitId: true }, orderBy: { name: "asc" } }),
    // Only approved outlets take orders (Outlet Setup Approval).
    db().rtmOutlet.findMany({ where: { businessUnitId: { in: units }, isActive: true, approvalStatus: "APPROVED", ...distributorInOffice() }, select: { id: true, code: true, name: true, distributorId: true, channelId: true, routeId: true }, orderBy: { name: "asc" } }),
    db().rtmChannel.findMany({ where: { businessUnitId: { in: units }, isActive: true }, select: { id: true, code: true, name: true }, orderBy: { name: "asc" } }),
    db().salesArea.findMany({ where: { businessUnitId: { in: units }, kind: "ROUTE", isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db().employee.findMany({ where: { office: { businessUnitId: { in: units } }, isActive: true, ...inOffice() }, select: { id: true, employeeCode: true, name: true, designation: true }, orderBy: { name: "asc" } }),
    db().item.findMany({ where: { businessUnitId: { in: units }, isActive: true }, select: { id: true, code: true, name: true, uom: true, salesRate: true, businessUnitId: true }, orderBy: { name: "asc" } }),
  ]);
  return {
    distributors,
    outlets,
    channels,
    routes,
    srs: srs.map((e) => ({ id: e.id, code: e.employeeCode, name: e.name, designation: e.designation })),
    items: (await inSerialOrder(items, units)).map((i) => ({ id: i.id, code: i.code, name: i.name, uom: i.uom, rate: num(i.salesRate), businessUnitId: i.businessUnitId })),
  };
}

// ── Distribution channels ────────────────────────────────────────────────────

/**
 * Distribution Channel (Managerium): a name and the items (SKUs) sold through it. The code
 * is given automatically when left empty; "Action By" is whoever saved it last.
 */
const channelSchema = z.object({
  code: z.string().trim().max(20).optional().transform((v) => v || undefined),
  name: z.string().trim().min(1, "Enter the channel name.").max(100),
  description: text(300),
  isActive: z.boolean().default(true),
  itemIds: z.array(z.guid()).min(1, "Add at least one item.").max(5000),
});

export async function listChannels(actor: Actor) {
  const units = await unitIds(actor);
  const rows = await db().rtmChannel.findMany({ where: { businessUnitId: { in: units } }, include: { _count: { select: { outlets: true, items: true } } }, orderBy: { code: "asc" } });
  return rows.map((c) => ({
    id: c.id,
    code: c.code,
    name: c.name,
    description: c.description,
    isActive: c.isActive,
    outlets: c._count.outlets,
    items: c._count.items,
    actionBy: c.updatedBy ?? c.createdBy,
    updatedAt: c.updatedAt.toISOString(),
  }));
}

/** Category › Sub Category › Minor Category names of each category id (levels 1–3). */
export async function categoryPaths(units: string[]) {
  const all = await db().itemCategory.findMany({ where: { businessUnitId: { in: units } }, select: { id: true, parentId: true, level: true, name: true } });
  const byId = new Map(all.map((c) => [c.id, c]));
  const paths = new Map<string, { category: string | null; subCategory: string | null; minorCategory: string | null; ids: string[] }>();
  for (const c of all) {
    const out = { category: null as string | null, subCategory: null as string | null, minorCategory: null as string | null, ids: [] as string[] };
    for (let at: typeof c | undefined = c; at; at = at.parentId ? byId.get(at.parentId) : undefined) {
      out.ids.push(at.id);
      if (at.level === 1) out.category = at.name;
      else if (at.level === 2) out.subCategory = at.name;
      else if (at.level === 3) out.minorCategory = at.name;
    }
    paths.set(c.id, out);
  }
  return { all, paths };
}

export const itemRow = (i: { id: string; code: string; name: string; uom: string; itemType: string | null; categoryId: string | null }, paths: Awaited<ReturnType<typeof categoryPaths>>["paths"]) => {
  const p = i.categoryId ? paths.get(i.categoryId) : undefined;
  return { id: i.id, code: i.code, name: i.name, uom: i.uom, itemType: i.itemType, category: p?.category ?? null, subCategory: p?.subCategory ?? null, minorCategory: p?.minorCategory ?? null, categoryIds: p?.ids ?? [] };
};
export const ITEM_SELECT = { id: true, code: true, name: true, uom: true, itemType: true, categoryId: true } as const;

/** One channel with its items (Distribution Channel Setup / view). */
export async function getChannel(actor: Actor, id: string) {
  const units = await unitIds(actor);
  const c = await db().rtmChannel.findFirst({ where: { id, businessUnitId: { in: units } }, include: { items: { orderBy: { lineNo: "asc" }, select: { item: { select: ITEM_SELECT } } } } });
  if (!c) throw notFound("Channel");
  const { paths } = await categoryPaths([c.businessUnitId]);
  return { id: c.id, code: c.code, name: c.name, description: c.description, isActive: c.isActive, actionBy: c.updatedBy ?? c.createdBy, items: c.items.map((ci) => itemRow(ci.item, paths)) };
}

/** Category tree and active items to pick from. */
export async function channelOptions(actor: Actor) {
  const units = [await primaryUnit(actor)];
  const [{ all, paths }, items] = await Promise.all([categoryPaths(units), db().item.findMany({ where: { businessUnitId: { in: units }, isActive: true }, select: ITEM_SELECT, orderBy: { name: "asc" } })]);
  return {
    categories: all.map((c) => ({ id: c.id, parentId: c.parentId, level: c.level, name: c.name })).sort((a, b) => a.name.localeCompare(b.name)),
    items: (await inSerialOrder(items, units)).map((i) => itemRow(i, paths)),
  };
}

export async function saveChannel(actor: Actor, raw: unknown, id?: string) {
  const input = channelSchema.parse(raw);
  const units = await unitIds(actor);
  const itemIds = [...new Set(input.itemIds)];
  const by = actorName(actor);
  const newUnit = id ? undefined : await primaryUnit(actor);
  return db().$transaction(async (tx) => {
    let channel: { id: string; businessUnitId: string };
    if (id) {
      const existing = await tx.rtmChannel.findFirst({ where: { id, businessUnitId: { in: units } }, select: { id: true, businessUnitId: true, code: true } });
      if (!existing) throw notFound("Channel");
      channel = existing;
    } else channel = { id: "", businessUnitId: newUnit! };
    if ((await tx.item.count({ where: { id: { in: itemIds }, businessUnitId: channel.businessUnitId } })) !== itemIds.length) throw badRequest("Some items are not in this business unit.");
    const clash = await tx.rtmChannel.findFirst({ where: { businessUnitId: channel.businessUnitId, name: { equals: input.name, mode: "insensitive" }, ...(id ? { id: { not: id } } : {}) }, select: { id: true } });
    if (clash) throw badRequest(`A channel named "${input.name}" already exists.`);
    const data = { name: input.name, description: input.description ?? null, isActive: input.isActive, updatedBy: by };
    if (id) {
      await tx.rtmChannel.update({ where: { id }, data: { ...data, ...(input.code ? { code: input.code } : {}) } });
      await tx.rtmChannelItem.deleteMany({ where: { channelId: id } });
    } else {
      let code = input.code;
      if (!code) for (let n = (await tx.rtmChannel.count({ where: { businessUnitId: channel.businessUnitId } })) + 1; ; n++) {
        code = `CH-${String(n).padStart(3, "0")}`;
        if (!(await tx.rtmChannel.findFirst({ where: { businessUnitId: channel.businessUnitId, code }, select: { id: true } }))) break;
      }
      else if (await tx.rtmChannel.findFirst({ where: { businessUnitId: channel.businessUnitId, code }, select: { id: true } })) throw badRequest(`Channel code ${code} is already used.`);
      channel.id = (await tx.rtmChannel.create({ data: { ...data, code: code!, businessUnitId: channel.businessUnitId, createdBy: by }, select: { id: true } })).id;
    }
    await tx.rtmChannelItem.createMany({ data: itemIds.map((itemId, i) => ({ channelId: channel.id, itemId, lineNo: i + 1 })) });
    return { id: channel.id };
  }, { timeout: 60_000 });
}

// Outlets: see outlet.service.ts.

// Offers and discounts: see offer.service.ts.

// ── Targets ──────────────────────────────────────────────────────────────────

const targetSchema = z
  .object({
    month: z.string().regex(MONTH, "Use YYYY-MM."),
    employeeId: optUuid,
    distributorId: optUuid,
    itemId: optUuid,
    targetQty: optNum,
    targetValue: optNum,
  })
  .refine((t) => t.employeeId || t.distributorId, { message: "Choose a sales representative or a distributor.", path: ["employeeId"] })
  .refine((t) => (t.targetQty ?? 0) > 0 || (t.targetValue ?? 0) > 0, { message: "Enter a target quantity or value.", path: ["targetValue"] })
  .refine((t) => !t.targetQty || t.itemId, { message: "A quantity target needs an item.", path: ["itemId"] });

/**
 * Office filter for targets: a distributor target follows the distributor's office,
 * an SR target the SR's office; business-unit-wide targets always show.
 */
function targetInOffice() {
  const officeId = selectedOffice();
  if (!officeId) return {};
  return {
    OR: [
      { distributor: { officeId } },
      { distributorId: null, employee: { officeId } },
      { distributorId: null, employeeId: null },
    ],
  };
}

export async function listTargets(actor: Actor, month?: string) {
  const units = await unitIds(actor);
  const rows = await db().rtmTarget.findMany({
    where: { businessUnitId: { in: units }, ...(month ? { month } : {}), ...targetInOffice() },
    include: { employee: { select: { name: true } }, distributor: { select: { name: true } }, item: { select: { name: true } } },
    orderBy: [{ month: "desc" }, { createdAt: "desc" }],
  });
  return rows.map((t) => ({
    id: t.id,
    month: t.month,
    employeeId: t.employeeId,
    employee: t.employee?.name ?? null,
    distributorId: t.distributorId,
    distributor: t.distributor?.name ?? null,
    itemId: t.itemId,
    item: t.item?.name ?? null,
    targetQty: t.targetQty === null ? null : num(t.targetQty),
    targetValue: t.targetValue === null ? null : num(t.targetValue),
    updatedAt: t.createdAt.toISOString(),
  }));
}

export async function createTarget(actor: Actor, raw: unknown) {
  const input = targetSchema.parse(raw);
  const unit = input.distributorId ? (await requireDistributor(actor, input.distributorId)).businessUnitId : await primaryUnit(actor);
  if (input.employeeId) await requireEmployee(actor, input.employeeId);
  await db().rtmTarget.create({ data: { ...input, businessUnitId: unit, createdBy: actorName(actor) } });
  return listTargets(actor);
}

export async function deleteTarget(actor: Actor, id: string) {
  const units = await unitIds(actor);
  const t = await db().rtmTarget.findFirst({ where: { id, businessUnitId: { in: units } } });
  if (!t) throw notFound("Target");
  await db().rtmTarget.delete({ where: { id } });
  return listTargets(actor);
}
