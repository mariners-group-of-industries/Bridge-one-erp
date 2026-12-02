import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { resolvePurchaseOrgScope } from "@/lib/purchase-store/governance";
import { db } from "@/lib/prisma/client";

/**
 * What asset records a user may see: their business units, narrowed by Org Access
 * (Configuration › User › Org Access) to their offices — the same rule as purchase.
 * Records without an office stay visible to everyone in the unit.
 *
 * `direct`     — models with their own officeId (asset, requisition, PO, location, audit)
 * `viaAsset`   — models with an asset relation (assignment, transfer, activity log)
 * `byAssetId`  — models with only an assetId (maintenance, warranty, capitalization, …)
 */
export interface AssetAccess {
  unitIds: string[];
  /** Offices the user is limited to; null = every office of their units. */
  officeIds: string[] | null;
  direct: { businessUnitId: { in: string[] }; AND?: { OR: ({ officeId: null } | { officeId: { in: string[] } })[] }[] };
  viaAsset: { businessUnitId: { in: string[] }; asset?: { OR: ({ officeId: null } | { officeId: { in: string[] } })[] } };
  byAssetId: { businessUnitId: { in: string[] }; assetId?: { in: string[] } };
  /** True when an office (null = no office) is one the user may work in. */
  canUseOffice: (officeId: string | null | undefined) => boolean;
}

export async function assetAccess(actor: Actor): Promise<AssetAccess> {
  const [units, org] = await Promise.all([scopedBusinessUnitIds(actor), resolvePurchaseOrgScope(actor)]);
  const unitIds = org.restricted && org.businessUnitIds ? units.filter((u) => org.businessUnitIds!.includes(u)) : units;
  const officeIds = org.restricted && org.officeIds ? org.officeIds : null;
  const inUnits = { businessUnitId: { in: unitIds } };
  if (!officeIds) {
    return { unitIds, officeIds, direct: inUnits, viaAsset: inUnits, byAssetId: inUnits, canUseOffice: () => true };
  }
  const officeOr = { OR: [{ officeId: null }, { officeId: { in: officeIds } }] as ({ officeId: null } | { officeId: { in: string[] } })[] };
  const assetIds = (await db().asset.findMany({ where: { ...inUnits, ...officeOr }, select: { id: true } })).map((a) => a.id);
  return {
    unitIds,
    officeIds,
    direct: { ...inUnits, AND: [officeOr] },
    viaAsset: { ...inUnits, asset: officeOr },
    byAssetId: { ...inUnits, assetId: { in: assetIds } },
    canUseOffice: (officeId) => !officeId || officeIds.includes(officeId),
  };
}

/** Refuses an office outside the user's Org Access. */
export function assertOfficeAccess(access: AssetAccess, officeId: string | null | undefined): void {
  if (!access.canUseOffice(officeId)) throw badRequest("You do not have access to that office.");
}
