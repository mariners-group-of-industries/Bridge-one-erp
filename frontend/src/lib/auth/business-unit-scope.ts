import { db } from "@/lib/prisma/client";

/**
 * The business unit chosen in the top bar's switcher. The browser keeps it in
 * this cookie; every API request carries it, and the server narrows the actor's
 * data to that unit (scopedBusinessUnitIds, HR office scope, purchase org scope).
 * No cookie = the default unit (Mariners Group) when the user may access it;
 * "all" = every unit the user may access.
 */
import { BUSINESS_UNIT_COOKIE, DEFAULT_BUSINESS_UNIT_NAME } from "./business-unit-cookie";

export { BUSINESS_UNIT_COOKIE };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The switcher's business unit id from the request cookie: the id when well-formed,
 * null for "all" (or anything else), undefined when there is no cookie (never chosen).
 */
export function businessUnitCookie(request: Request): string | null | undefined {
  const header = request.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === BUSINESS_UNIT_COOKIE) {
      const value = decodeURIComponent(rest.join("=")).trim();
      if (!value) return undefined;
      return UUID.test(value) ? value : null;
    }
  }
  return undefined;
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
const PREFERRED_BU_ORDER = ["mariners group", "mohs group", "marinozz group"] as const;

function buSortRank(name: string): number {
  const idx = PREFERRED_BU_ORDER.indexOf(name.trim().toLowerCase() as (typeof PREFERRED_BU_ORDER)[number]);
  return idx === -1 ? PREFERRED_BU_ORDER.length : idx;
}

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
  const units = await db().businessUnit.findMany({
    where: { ...company, ...(restrictTo ? { id: { in: restrictTo } } : {}) },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  return units.sort((a, b) => {
    const diff = buSortRank(a.name) - buSortRank(b.name);
    return diff !== 0 ? diff : a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
}

/**
 * The switcher's unit if the user may access it (or the default unit when nothing
 * was chosen), with the modules that unit has switched off; undefined = all their
 * units, every module.
 */
export async function resolveBusinessUnitScope(
  actor: ScopeActor,
  requested: string | null | undefined,
): Promise<{ id: string; disabledModules: string[] } | undefined> {
  if (requested === null) return undefined;
  const units = await switchableBusinessUnits(actor);
  // Nothing chosen yet: open in the default unit when the user may access it,
  // or fall back to their first accessible business unit so restricted users never land in "All Units".
  const id =
    requested === undefined
      ? (units.find((u) => u.name.trim().toLowerCase() === DEFAULT_BUSINESS_UNIT_NAME.toLowerCase())?.id ?? units[0]?.id)
      : units.some((u) => u.id === requested)
        ? requested
        : undefined;
  if (!id) return undefined;
  const unit = await db().businessUnit.findUnique({ where: { id }, select: { disabledModules: true } });
  return unit ? { id, disabledModules: unit.disabledModules } : undefined;
}

/**
 * Office IDs belonging to the actor's active Business Unit switcher scope.
 * Returns `null` when no single Business Unit is selected ("All Business Units"),
 * or the exact array of office IDs in that Business Unit (possibly `[]` for a new BU
 * with no offices yet, so zero records from other BUs leak through).
 */
export async function scopedOfficeIds(actor: {
  id?: string;
  isMaster?: boolean;
  via?: "session" | "token";
  companyScope?: "ALL" | readonly string[];
  businessUnitScope?: string;
}): Promise<string[] | null> {
  if (actor.businessUnitScope) {
    const offices = await db().office.findMany({
      where: { businessUnitId: actor.businessUnitScope },
      select: { id: true },
    });
    return offices.map((o) => o.id);
  }
  if (actor.via !== "token" && actor.id && UUID.test(actor.id) && actor.isMaster === false) {
    const units = await switchableBusinessUnits({
      id: actor.id,
      isMaster: false,
      companyScope: actor.companyScope ?? "ALL",
    });
    const offices = await db().office.findMany({
      where: { businessUnitId: { in: units.map((u) => u.id) } },
      select: { id: true },
    });
    return offices.map((o) => o.id);
  }
  if (actor.companyScope && actor.companyScope !== "ALL") {
    const offices = await db().office.findMany({
      where: { businessUnit: { companyId: { in: [...actor.companyScope] } } },
      select: { id: true },
    });
    return offices.map((o) => o.id);
  }
  return null;
}
