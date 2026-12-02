import { assetAccess } from "@/features/assets/server/scope";
import { apiHandler, ok } from "@/lib/api/handler";
import { db } from "@/lib/prisma/client";

const DEFAULT_CATEGORIES = [
  { code: "IT", name: "IT Equipment", depreciationMethod: "REDUCING_BALANCE", usefulLifeYears: 5, depreciationRate: 20, salvagePercent: 5 },
  { code: "FUR", name: "Furniture & Fixtures", depreciationMethod: "STRAIGHT_LINE", usefulLifeYears: 10, depreciationRate: 10, salvagePercent: 5 },
  { code: "MCH", name: "Machinery & Plant", depreciationMethod: "STRAIGHT_LINE", usefulLifeYears: 10, depreciationRate: 10, salvagePercent: 10 },
  { code: "VEH", name: "Vehicles & Transport", depreciationMethod: "REDUCING_BALANCE", usefulLifeYears: 8, depreciationRate: 20, salvagePercent: 10 },
  { code: "KTC", name: "Kitchen & Restaurant Equipment", depreciationMethod: "STRAIGHT_LINE", usefulLifeYears: 7, depreciationRate: 15, salvagePercent: 5 },
  { code: "ELC", name: "Electrical & Power Equipment", depreciationMethod: "STRAIGHT_LINE", usefulLifeYears: 8, depreciationRate: 12.5, salvagePercent: 5 },
  { code: "BLD", name: "Building & Civil", depreciationMethod: "STRAIGHT_LINE", usefulLifeYears: 25, depreciationRate: 4, salvagePercent: 0 },
  { code: "LND", name: "Land", depreciationMethod: "NON_DEPRECIABLE", usefulLifeYears: 0, depreciationRate: 0, salvagePercent: 100 },
];

export const GET = apiHandler("purchase:read", async (_request, _context, actor) => {
  // Org Access: offices, their employees and locations are limited to the offices of the user.
  const access = await assetAccess(actor);
  const unitIds = access.unitIds;
  const officeIn = access.officeIds ? { id: { in: access.officeIds } } : {};
  const prisma = db();

  // Auto-seed default categories for the primary business unit if none exist yet.
  if (unitIds.length > 0) {
    const existingCount = await prisma.assetCategory.count({
      where: { businessUnitId: { in: unitIds } },
    });
    if (existingCount === 0) {
      await prisma.assetCategory.createMany({
        data: DEFAULT_CATEGORIES.map((c) => ({
          businessUnitId: unitIds[0],
          ...c,
        })),
        skipDuplicates: true,
      });
    }
  }

  const [businessUnits, offices, employees, suppliers, categories, locations] = await Promise.all([
    prisma.businessUnit.findMany({
      where: { id: { in: unitIds } },
      select: { id: true, name: true, company: { select: { name: true } } },
      orderBy: { name: "asc" },
    }),
    prisma.office.findMany({
      where: { businessUnitId: { in: unitIds }, ...officeIn },
      select: { id: true, name: true, businessUnitId: true },
      orderBy: { name: "asc" },
    }),
    prisma.employee.findMany({
      where: { isActive: true, office: { businessUnitId: { in: unitIds }, ...officeIn } },
      select: { id: true, employeeCode: true, name: true, department: true, officeId: true },
      orderBy: { name: "asc" },
    }),
    prisma.supplier.findMany({
      where: { businessUnitId: { in: unitIds }, isActive: true },
      select: { id: true, code: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.assetCategory.findMany({
      where: { businessUnitId: { in: unitIds }, isActive: true },
      include: { _count: { select: { assets: true } } },
      orderBy: { name: "asc" },
    }),
    prisma.assetLocation.findMany({
      where: { ...access.direct, isActive: true },
      include: { _count: { select: { assets: true } } },
      orderBy: { name: "asc" },
    }),
  ]);

  const officeMap = new Map(offices.map((o) => [o.id, o.name]));

  return ok({
    businessUnits: businessUnits.map((b) => ({ id: b.id, name: b.name, companyName: b.company.name })),
    offices,
    employees: employees.map((e) => ({
      id: e.id,
      code: e.employeeCode,
      name: e.name,
      department: e.department,
      officeId: e.officeId,
    })),
    suppliers,
    categories: categories.map((c) => ({
      id: c.id,
      businessUnitId: c.businessUnitId,
      code: c.code,
      name: c.name,
      depreciationMethod: c.depreciationMethod,
      usefulLifeYears: c.usefulLifeYears,
      depreciationRate: Number(c.depreciationRate),
      salvagePercent: Number(c.salvagePercent),
      description: c.description,
      isActive: c.isActive,
      assetCount: c._count.assets,
    })),
    locations: locations.map((l) => ({
      id: l.id,
      businessUnitId: l.businessUnitId,
      officeId: l.officeId,
      officeName: l.officeId ? officeMap.get(l.officeId) ?? null : null,
      code: l.code,
      name: l.name,
      building: l.building,
      floor: l.floor,
      room: l.room,
      isActive: l.isActive,
      assetCount: l._count.assets,
    })),
  });
});
