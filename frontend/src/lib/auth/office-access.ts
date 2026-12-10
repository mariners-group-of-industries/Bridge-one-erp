import { db } from "@/lib/prisma/client";

/**
 * Offices a signed-in user may see, from Employee › ERP Login & Access › User Permission.
 *
 * - null = not limited: master, users with "All offices", users whose org access
 *   was never set (same rule as the business unit switcher and purchase scope).
 * - Otherwise, per business unit the user may access: the offices picked in that
 *   unit, or every office of the unit when none of its offices was picked
 *   (a unit-only row). Offices picked in a unit the user has no unit access to
 *   still count, so an office-only grant works.
 */
export async function userOfficeAccess(userId: string): Promise<string[] | null> {
  const [user, units, offices, warehouses] = await Promise.all([
    db().user.findUnique({ where: { id: userId }, select: { isMaster: true, allBusinessUnits: true, allOffices: true, allWarehouses: true } }),
    db().userBusinessUnitAccess.findMany({ where: { userId }, select: { businessUnitId: true } }),
    db().userOfficeAccess.findMany({ where: { userId }, select: { officeId: true, office: { select: { businessUnitId: true } } } }),
    db().userWarehouseAccess.count({ where: { userId } }),
  ]);
  if (!user || user.isMaster || user.allOffices) return null;
  const configured = user.allBusinessUnits || user.allWarehouses || units.length > 0 || offices.length > 0 || warehouses > 0;
  if (!configured) return null;

  const picked = new Set(offices.map((o) => o.officeId));
  const unitsWithPicks = new Set(offices.map((o) => o.office.businessUnitId));
  const unitWide = user.allBusinessUnits
    ? await db().businessUnit.findMany({ select: { id: true } }).then((rows) => rows.map((r) => r.id))
    : units.map((u) => u.businessUnitId);
  const openUnits = unitWide.filter((id) => !unitsWithPicks.has(id));
  if (openUnits.length) {
    const rows = await db().office.findMany({ where: { businessUnitId: { in: openUnits } }, select: { id: true } });
    for (const row of rows) picked.add(row.id);
  }
  return [...picked];
}
