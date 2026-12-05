import { apiHandler, ok } from "@/lib/api/handler";
import { requireHr, officeScope } from "@/features/hrm/shared/hr-access";
import { db } from "@/lib/prisma/client";

export const GET = apiHandler("employees:read", async (_req, _ctx, actor) => {
  requireHr(actor);

  const ow = officeScope(actor);
  const buWhere = {
    ...(actor.companyScope === "ALL" ? {} : { companyId: { in: [...actor.companyScope] } }),
    ...(actor.businessUnitScope ? { id: actor.businessUnitScope } : {}),
  };

  const [businessUnits, offices, deptRows] = await Promise.all([
    db().businessUnit.findMany({ where: buWhere, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db().office.findMany({ where: ow, orderBy: { name: "asc" }, select: { id: true, name: true, businessUnitId: true } }),
    db().employee.findMany({
      where: { isActive: true, office: ow, department: { not: null } },
      select: { department: true },
      distinct: ["department"],
    }),
  ]);

  const departments = [...new Set(deptRows.map((e) => e.department?.trim()).filter((d): d is string => !!d))]
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({ id: name, name }));

  return ok({ businessUnits, offices, departments });
});
