import { apiHandler, ok } from "@/lib/api/handler";
import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { db } from "@/lib/prisma/client";

/** Offices for the RTM Office filter: every office in the actor's business units (never narrowed by ?officeId). */
export const GET = apiHandler("sales:read", async (_request, _c, actor) => {
  const offices = await db().office.findMany({
    where: { businessUnitId: { in: await scopedBusinessUnitIds(actor) } },
    select: { id: true, name: true, businessUnit: { select: { name: true } } },
    orderBy: [{ businessUnit: { name: "asc" } }, { name: "asc" }],
  });
  return ok(offices.map((o) => ({ id: o.id, name: o.name, businessUnit: o.businessUnit.name })));
});
