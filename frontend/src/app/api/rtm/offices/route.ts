import { apiHandler, ok } from "@/lib/api/handler";
import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { db } from "@/lib/prisma/client";

/**
 * Offices for the RTM Office filter: every office in the actor's business units
 * (never narrowed by ?officeId). `isDefault` marks the sales office the filter
 * opens on: the one whose Sales Setup holds the most (HO-Sales and Marketing today).
 */
export const GET = apiHandler("sales:read", async (_request, _c, actor) => {
  const units = await scopedBusinessUnitIds(actor);
  const [offices, setup] = await Promise.all([
    db().office.findMany({
      where: { businessUnitId: { in: units } },
      select: { id: true, name: true, businessUnit: { select: { name: true } } },
      orderBy: [{ businessUnit: { name: "asc" } }, { name: "asc" }],
    }),
    db().salesTerritoryNode.groupBy({ by: ["officeId"], where: { businessUnitId: { in: units }, officeId: { not: null } }, _count: { _all: true } }),
  ]);
  const sales = setup.filter((s) => offices.some((o) => o.id === s.officeId)).sort((a, b) => b._count._all - a._count._all)[0]?.officeId ?? null;
  return ok(offices.map((o) => ({ id: o.id, name: o.name, businessUnit: o.businessUnit.name, isDefault: o.id === sales })));
});
