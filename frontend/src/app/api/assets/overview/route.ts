import { apiHandler, ok } from "@/lib/api/handler";
import { db } from "@/lib/prisma/client";
import { assertOfficeAccess, assetAccess } from "@/features/assets/server/scope";

export const GET = apiHandler("purchase:read", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const unitIds = access.unitIds;
  const prisma = db();
  const { searchParams } = new URL(request.url);
  const officeId = searchParams.get("officeId") || undefined;
  const categoryId = searchParams.get("categoryId") || undefined;

  assertOfficeAccess(access, officeId);
  // Org Access plus the office / category filter; applies to every figure, not only the totals.
  const where = {
    ...access.direct,
    ...(officeId ? { officeId } : {}),
    ...(categoryId ? { categoryId } : {}),
  };
  const assetFilter = where;
  const now = new Date();
  const in30Days = new Date(now.getTime() + 30 * 86_400_000);

  const [assets, overdueReturns, pendingTransfers, recentLogs] = await Promise.all([
    prisma.asset.findMany({
      where,
      include: { category: { select: { name: true } } },
    }),
    prisma.assetAssignment.count({
      where: {
        businessUnitId: { in: unitIds },
        status: "ACTIVE",
        expectedReturnDate: { lt: now },
        asset: assetFilter,
      },
    }),
    prisma.assetTransfer.count({
      where: {
        businessUnitId: { in: unitIds },
        status: { in: ["PENDING_APPROVAL", "REQUESTED", "APPROVED", "IN_TRANSIT"] },
        asset: assetFilter,
      },
    }),
    prisma.assetActivityLog.findMany({
      where: { asset: assetFilter },
      include: { asset: { select: { assetTag: true, assetName: true } } },
      orderBy: { createdAt: "desc" },
      take: 10,
    }),
  ]);

  let acquisitionCost = 0;
  let netBookValue = 0;
  let accumulatedDepreciation = 0;
  let allocatedAssets = 0;
  let availableAssets = 0;
  let inTransitAssets = 0;
  let damagedAssets = 0;
  let warrantyExpiring30d = 0;
  let insuranceExpiring30d = 0;

  const catMap = new Map<string, { name: string; count: number; value: number }>();

  for (const a of assets) {
    const cost = Number(a.capitalizedCost || a.purchaseCost || 0);
    const nbv = Number(a.netBookValue || cost);
    const dep = Number(a.accumulatedDepreciation || 0);
    acquisitionCost += cost;
    netBookValue += nbv;
    accumulatedDepreciation += dep;

    if (a.allocationStatus === "ALLOCATED") allocatedAssets++;
    else if (a.allocationStatus === "AVAILABLE" || a.allocationStatus === "UNASSIGNED") availableAssets++;
    else if (a.allocationStatus === "IN_TRANSIT") inTransitAssets++;

    if (a.physicalCondition === "DAMAGED" || a.physicalCondition === "UNSERVICEABLE") damagedAssets++;

    if (a.warrantyExpiryDate && a.warrantyExpiryDate >= now && a.warrantyExpiryDate <= in30Days) {
      warrantyExpiring30d++;
    }
    if (a.insuranceExpiryDate && a.insuranceExpiryDate >= now && a.insuranceExpiryDate <= in30Days) {
      insuranceExpiring30d++;
    }

    const catName = a.category?.name ?? "Uncategorized";
    const entry = catMap.get(catName) ?? { name: catName, count: 0, value: 0 };
    entry.count += 1;
    entry.value += nbv;
    catMap.set(catName, entry);
  }

  const totalAssets = assets.length;
  const byCategory = [...catMap.values()]
    .sort((a, b) => b.count - a.count)
    .map((c) => ({
      ...c,
      pct: totalAssets > 0 ? Math.round((c.count / totalAssets) * 100) : 0,
    }));

  return ok({
    kpis: {
      totalAssets,
      acquisitionCost,
      netBookValue,
      accumulatedDepreciation,
      allocatedAssets,
      availableAssets,
      inTransitAssets,
      damagedAssets,
    },
    byCategory,
    alerts: {
      warrantyExpiring30d,
      insuranceExpiring30d,
      overdueReturns,
      pendingTransfers,
    },
    recentActivities: recentLogs.map((l) => ({
      id: l.id,
      assetId: l.assetId,
      assetTag: l.asset.assetTag,
      assetName: l.asset.assetName,
      action: l.action,
      description: l.description,
      actorName: l.actorName,
      createdAt: l.createdAt.toISOString(),
    })),
  });
});
