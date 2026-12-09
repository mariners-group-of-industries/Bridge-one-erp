import { z } from "zod";
import { badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { findSelf } from "@/features/ess/server/identity";
import { db } from "@/lib/prisma/client";
import { BRANCH_FEATURES, BRANCH_FEATURE_KEYS, type BranchConfig, type BranchFeature, type LayerRoleRow } from "../lib/branch-features";
import { actorName, unitIds } from "./common";

/**
 * RTM › Configuration › Branch Config (Managerium):
 *  - Territory Config: what each Sales Setup layer is for — where customers sit
 *    (Is Customer = the layer's "territory" flag), the last and second last layers
 *    (Market, Route), the SR level and the layers that take manpower. Fixed once
 *    territories exist, since the tree is built on them.
 *  - Branch Features: the business unit's on/off switches (lib/branch-features.ts),
 *    kept in rtm_settings as `feature.<name>`.
 */

const FEATURE_PREFIX = "feature.";

async function unitOf(actor: Actor, businessUnitId?: string) {
  const units = await unitIds(actor);
  if (businessUnitId && !units.includes(businessUnitId)) throw notFound("Business unit");
  const id = businessUnitId ?? units[0];
  if (!id) throw badRequest("You do not have access to any business unit.");
  return { id, units };
}

// ── Branch Features ──────────────────────────────────────────────────────────

/** The unit's switches, saved or default. */
export async function branchFeatures(businessUnitId: string): Promise<Record<BranchFeature, boolean>> {
  const rows = await db().rtmSetting.findMany({ where: { businessUnitId, key: { startsWith: FEATURE_PREFIX } }, select: { key: true, value: true } });
  const saved = new Map(rows.map((r) => [r.key.slice(FEATURE_PREFIX.length), r.value === "true"]));
  return Object.fromEntries(BRANCH_FEATURE_KEYS.map((k) => [k, saved.get(k) ?? BRANCH_FEATURES[k].default])) as Record<BranchFeature, boolean>;
}

export async function branchFeature(businessUnitId: string, feature: BranchFeature) {
  return (await branchFeatures(businessUnitId))[feature];
}

const featuresInput = z.object({
  businessUnitId: z.guid("Pick a business unit."),
  features: z.partialRecord(z.enum(BRANCH_FEATURE_KEYS as [BranchFeature, ...BranchFeature[]]), z.boolean()),
});

export async function saveBranchFeatures(actor: Actor, raw: unknown) {
  const input = featuresInput.parse(raw);
  const { id } = await unitOf(actor, input.businessUnitId);
  const by = actorName(actor);
  const entries = Object.entries(input.features) as [BranchFeature, boolean][];
  await db().$transaction(
    entries.map(([feature, on]) =>
      db().rtmSetting.upsert({
        where: { businessUnitId_key: { businessUnitId: id, key: FEATURE_PREFIX + feature } },
        create: { businessUnitId: id, key: FEATURE_PREFIX + feature, value: String(on), updatedBy: by },
        update: { value: String(on), updatedBy: by },
      }),
    ),
  );
  return { saved: entries.length };
}

// ── Territory Config ─────────────────────────────────────────────────────────

const isBasePoint = (l: { code: string; name: string }) => l.code.toUpperCase() === "BP" || l.name.trim().toLowerCase() === "base point";

/** Every layer of the unit with its roles: saved, else worked out from the layers. */
export async function layerRoles(businessUnitId: string): Promise<LayerRoleRow[]> {
  const layers = await db().salesTerritoryLayer.findMany({ where: { businessUnitId }, orderBy: { level: "asc" }, include: { rtmRole: true } });
  if (!layers.length) return [];
  if (layers.some((l) => l.rtmRole))
    return layers.map((l) => ({
      id: l.id,
      level: l.level,
      code: l.code,
      name: l.name,
      isCustomer: l.isTerritory,
      isLast: l.rtmRole?.isLast ?? false,
      isSecondLast: l.rtmRole?.isSecondLast ?? false,
      isSrLevel: l.rtmRole?.isSrLevel ?? false,
      isManpower: l.rtmRole?.isManpower ?? false,
      derived: false,
    }));
  // Not saved yet: the deepest layer is the last (Market), the one above it the
  // second last (Route); the SR works at Base Point (else the customer layer)
  // and every layer down to the SR level takes manpower.
  const last = layers[layers.length - 1];
  const secondLast = layers.length > 1 ? layers[layers.length - 2] : null;
  const sr = layers.find(isBasePoint) ?? layers.find((l) => l.isTerritory) ?? null;
  return layers.map((l) => ({
    id: l.id,
    level: l.level,
    code: l.code,
    name: l.name,
    isCustomer: l.isTerritory,
    isLast: l.id === last.id,
    isSecondLast: l.id === secondLast?.id,
    isSrLevel: l.id === sr?.id,
    isManpower: sr ? l.level <= sr.level : false,
    derived: true,
  }));
}

export async function branchConfig(actor: Actor, businessUnitId?: string): Promise<BranchConfig> {
  const { id, units } = await unitOf(actor, businessUnitId);
  const [businessUnits, layers, nodes, features] = await Promise.all([
    db().businessUnit.findMany({ where: { id: { in: units } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    layerRoles(id),
    db().salesTerritoryNode.count({ where: { businessUnitId: id } }),
    branchFeatures(id),
  ]);
  return {
    businessUnitId: id,
    businessUnits,
    layers,
    locked: nodes > 0,
    features: BRANCH_FEATURE_KEYS.map((k) => ({ feature: k, key: BRANCH_FEATURES[k].key, label: BRANCH_FEATURES[k].label, description: BRANCH_FEATURES[k].description, on: features[k] })),
  };
}

const rolesInput = z.object({
  businessUnitId: z.guid("Pick a business unit."),
  layers: z.array(z.object({ id: z.guid(), isCustomer: z.boolean(), isLast: z.boolean(), isSecondLast: z.boolean(), isSrLevel: z.boolean(), isManpower: z.boolean() })).min(1),
});

/** Saves the layer roles; only while the unit has no territories yet. */
export async function saveLayerRoles(actor: Actor, raw: unknown) {
  const input = rolesInput.parse(raw);
  const { id } = await unitOf(actor, input.businessUnitId);
  if ((await db().salesTerritoryNode.count({ where: { businessUnitId: id } })) > 0) throw badRequest("Layer setup is locked because sales territories already exist for this branch.");
  const layers = await db().salesTerritoryLayer.findMany({ where: { businessUnitId: id }, orderBy: { level: "asc" }, select: { id: true, level: true, name: true } });
  const byId = new Map(input.layers.map((l) => [l.id, l]));
  if (layers.length !== input.layers.length || layers.some((l) => !byId.has(l.id))) throw badRequest("The layers changed in Sales Setup. Reload the page and try again.");

  const rows = layers.map((l) => ({ ...l, ...byId.get(l.id)! }));
  const one = (flag: "isCustomer" | "isLast" | "isSecondLast" | "isSrLevel", label: string) => {
    const picked = rows.filter((r) => r[flag]);
    if (picked.length !== 1) throw badRequest(`Mark exactly one layer as ${label}.`);
    return picked[0];
  };
  const last = one("isLast", "Is Last");
  const secondLast = one("isSecondLast", "Is Second Last");
  const sr = one("isSrLevel", "Is SR Level");
  one("isCustomer", "Is Customer");
  if (last.level !== layers[layers.length - 1].level) throw badRequest(`Is Last must be the deepest layer (${layers[layers.length - 1].name}).`);
  if (secondLast.level !== layers[layers.length - 2]?.level) throw badRequest("Is Second Last must be the layer just above the last one.");
  if (!sr.isManpower) throw badRequest("The SR level layer must take manpower.");
  if (sr.level >= last.level) throw badRequest("The SR level must be above the last layer.");

  const by = actorName(actor);
  await db().$transaction([
    ...rows.map((r) => db().salesTerritoryLayer.update({ where: { id: r.id }, data: { isTerritory: r.isCustomer } })),
    ...rows.map((r) =>
      db().rtmLayerRole.upsert({
        where: { layerId: r.id },
        create: { layerId: r.id, isLast: r.isLast, isSecondLast: r.isSecondLast, isSrLevel: r.isSrLevel, isManpower: r.isManpower, updatedBy: by },
        update: { isLast: r.isLast, isSecondLast: r.isSecondLast, isSrLevel: r.isSrLevel, isManpower: r.isManpower, updatedBy: by },
      }),
    ),
  ]);
  return layerRoles(id);
}

// ── Checks the switches drive ────────────────────────────────────────────────

/** True when the signed-in user is assigned in Sales Setup at the unit's SR level layer. */
export async function isSrLevelUser(actor: Actor, businessUnitId: string) {
  const self = await findSelf(actor);
  if (!self) return false;
  const sr = (await layerRoles(businessUnitId)).find((l) => l.isSrLevel);
  if (!sr) return false;
  return (await db().salesTerritoryEmployee.count({ where: { employeeId: self.id, node: { layerId: sr.id, isActive: true } } })) > 0;
}

/** "Order Create Above SR Level" off: only SR level users create retail orders, deliveries and collections. */
export async function assertMayCreateAsSr(actor: Actor, businessUnitId: string, what: string) {
  if (await branchFeature(businessUnitId, "orderCreateAboveSrLevel")) return;
  if (await isSrLevelUser(actor, businessUnitId)) return;
  throw badRequest(`Only sales people at the SR level can create ${what} in this branch (Branch Config › Order Create Above SR Level is off).`);
}
