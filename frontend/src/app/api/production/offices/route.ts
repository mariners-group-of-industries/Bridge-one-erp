import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { apiHandler, ok } from "@/lib/api/handler";
import { db } from "@/lib/prisma/client";

/** GET: business units and their offices, for the Production list filters. */
export const GET = apiHandler("production:read", async (_request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  const [businessUnits, offices] = await Promise.all([
    db().businessUnit.findMany({ where: { id: { in: unitIds } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db().office.findMany({ where: { businessUnitId: { in: unitIds } }, select: { id: true, name: true, businessUnitId: true }, orderBy: { name: "asc" } }),
  ]);
  return ok({ businessUnits, offices });
});
