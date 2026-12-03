import { REPORT_TYPES } from "@/features/pos/server/pos-report-engine";
import { listSetupBusinessUnits } from "@/features/pos/server/pos-setup.service";
import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { apiHandler, ok } from "@/lib/api/handler";
import { db } from "@/lib/prisma/client";

/** GET: report types per tab, and the business units and counters to filter by. */
export const GET = apiHandler("sales:read", async (_request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  const [businessUnits, counters] = await Promise.all([
    listSetupBusinessUnits(actor),
    db().posCounter.findMany({ where: { businessUnitId: { in: unitIds } }, select: { id: true, code: true, name: true, businessUnitId: true }, orderBy: { code: "asc" } }),
  ]);
  return ok({ reportTypes: REPORT_TYPES, businessUnits, counters });
});
