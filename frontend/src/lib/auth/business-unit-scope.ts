import { db } from "@/lib/prisma/client";

/**
 * The business unit chosen in the top bar's switcher. The browser keeps it in
 * this cookie; every API request carries it, and the server narrows the actor's
 * data to that unit (scopedBusinessUnitIds, HR office scope, purchase org scope).
 * No cookie (or "All business units") = every unit the user may access.
 */
export const BUSINESS_UNIT_COOKIE = "erp_bu";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The switcher's business unit id from the request cookie, if well-formed. */
export function businessUnitCookie(request: Request): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === BUSINESS_UNIT_COOKIE) {
      const value = decodeURIComponent(rest.join("=")).trim();
      return UUID.test(value) ? value : null;
    }
  }
  return null;
}

interface ScopeActor {
  id: string;
  isMaster: boolean;
  companyScope: "ALL" | readonly string[];
}

/**
 * Business units the user may switch to: every unit for the master account,
 * users with "All business units", and users whose org access was never set
 * (same rule as the purchase org scope); otherwise their Business Unit access rows.
 */
export async function switchableBusinessUnits(actor: ScopeActor): Promise<{ id: string; name: string }[]> {
  const company = actor.companyScope === "ALL" ? {} : { companyId: { in: [...actor.companyScope] } };
  let restrictTo: string[] | null = null;
  if (!actor.isMaster) {
    const [user, rows, offices, warehouses] = await Promise.all([
      db().user.findUnique({ where: { id: actor.id }, select: { allBusinessUnits: true, allOffices: true, allWarehouses: true } }),
      db().userBusinessUnitAccess.findMany({ where: { userId: actor.id }, select: { businessUnitId: true } }),
      db().userOfficeAccess.count({ where: { userId: actor.id } }),
      db().userWarehouseAccess.count({ where: { userId: actor.id } }),
    ]);
    const configured = !!user && (user.allBusinessUnits || user.allOffices || user.allWarehouses || rows.length > 0 || offices > 0 || warehouses > 0);
    if (configured && !user!.allBusinessUnits) restrictTo = rows.map((r) => r.businessUnitId);
  }
  return db().businessUnit.findMany({
    where: { ...company, ...(restrictTo ? { id: { in: restrictTo } } : {}) },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}

/**
 * The switcher's unit if the user may access it, with the modules that unit has
 * switched off; undefined = no unit picked (all their units, every module).
 */
export async function resolveBusinessUnitScope(actor: ScopeActor, requested: string | null): Promise<{ id: string; disabledModules: string[] } | undefined> {
  if (!requested) return undefined;
  const units = await switchableBusinessUnits(actor);
  if (!units.some((u) => u.id === requested)) return undefined;
  const unit = await db().businessUnit.findUnique({ where: { id: requested }, select: { disabledModules: true } });
  return unit ? { id: requested, disabledModules: unit.disabledModules } : undefined;
}
