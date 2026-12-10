import type { Prisma } from "@/generated/prisma/client";
import { notFound } from "@/lib/api/errors";
import { assertCompanyAccess, canSeeOffice, type Actor } from "@/lib/auth/actor";
import { switchableBusinessUnits } from "@/lib/auth/business-unit-scope";
export { officeFilter } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";

/**
 * Business units the actor may see, narrowed to `businessUnitId` when given.
 * With a unit picked in the top bar (actor.businessUnitScope) only that unit is
 * visible; asking for another one is a 404.
 */
export async function scopedBusinessUnitIds(actor: Actor, businessUnitId?: string): Promise<string[]> {
  if (actor.businessUnitScope && businessUnitId && businessUnitId !== actor.businessUnitScope) throw notFound("Business unit");
  businessUnitId = businessUnitId ?? actor.businessUnitScope;
  let allowedIds: string[] | null = null;
  if (!businessUnitId && !actor.isMaster && actor.via === "session") {
    allowedIds = (await switchableBusinessUnits(actor)).map((u) => u.id);
  }
  const units = await db().businessUnit.findMany({
    where: {
      ...(actor.companyScope === "ALL" ? {} : { companyId: { in: [...actor.companyScope] } }),
      ...(businessUnitId ? { id: businessUnitId } : allowedIds ? { id: { in: allowedIds } } : {}),
    },
    select: { id: true },
  });
  if (businessUnitId && units.length === 0) throw notFound("Business unit");
  return units.map((unit) => unit.id);
}

/** The office with its business unit, if the actor may access it (404 otherwise). */
export async function requireOffice(actor: Actor, officeId: string) {
  const office = await db().office.findUnique({
    where: { id: officeId },
    select: { id: true, name: true, businessUnitId: true, businessUnit: { select: { companyId: true } } },
  });
  if (!office) throw notFound("Office");
  assertCompanyAccess(actor, office.businessUnit.companyId, "Office");
  if (actor.businessUnitScope && office.businessUnitId !== actor.businessUnitScope) throw notFound("Office");
  if (!canSeeOffice(actor, office.id)) throw notFound("Office");
  return office;
}

/** Throws 404 unless the actor may access the business unit. */
export async function requireBusinessUnit(actor: Actor, businessUnitId: string): Promise<void> {
  const unit = await db().businessUnit.findUnique({ where: { id: businessUnitId }, select: { companyId: true } });
  if (!unit) throw notFound("Business unit");
  assertCompanyAccess(actor, unit.companyId, "Business unit");
  if (actor.businessUnitScope && businessUnitId !== actor.businessUnitScope) throw notFound("Business unit");
}

/** Throws 404 unless `businessUnitId` belongs to the actor's active Business Unit scope (and accessible units). */
export async function assertBusinessUnitAccess(actor: Actor, businessUnitId: string, entity = "Record"): Promise<void> {
  if (actor.businessUnitScope && businessUnitId !== actor.businessUnitScope) throw notFound(entity);
  if (!actor.businessUnitScope && !actor.isMaster && actor.via === "session") {
    const allowed = await switchableBusinessUnits(actor);
    if (!allowed.some((u) => u.id === businessUnitId)) throw notFound(entity);
  }
}

// ─── Sales area limit ─────────────────────────────────────────────────────────

const areaScopes = new WeakMap<Actor, Promise<Prisma.CustomerWhereInput | null>>();

/**
 * Customers a signed-in user may see in Sales, from the places their employee is
 * on in Sales Setup's Employee List (NSM on National, DSM on a Division, TSM on a
 * Territory, SR on a Base Point). A top-layer place (National) is the whole
 * business unit; any other place is the customers whose Base Point or Territory
 * lies at or below it. null = not limited (no place assigned, master, API tokens).
 * Loaded once per request.
 */
export function salesAreaScope(actor: Actor): Promise<Prisma.CustomerWhereInput | null> {
  if (actor.isMaster || actor.via !== "session") return Promise.resolve(null);
  let scope = areaScopes.get(actor);
  if (!scope) {
    scope = loadAreaScope(actor.id);
    areaScopes.set(actor, scope);
  }
  return scope;
}

async function loadAreaScope(userId: string): Promise<Prisma.CustomerWhereInput | null> {
  const assigned = await db().salesTerritoryEmployee.findMany({
    where: { employee: { userId, isActive: true }, node: { isActive: true } },
    select: { node: { select: { id: true, businessUnitId: true, parentId: true } } },
  });
  if (assigned.length === 0) return null;
  const wholeUnits = new Set(assigned.filter((a) => a.node.parentId === null).map((a) => a.node.businessUnitId));
  const roots = assigned.filter((a) => !wholeUnits.has(a.node.businessUnitId)).map((a) => a.node);
  const OR: Prisma.CustomerWhereInput[] = [...wholeUnits].map((businessUnitId) => ({ businessUnitId }));
  if (roots.length > 0) {
    const nodes = await db().salesTerritoryNode.findMany({
      where: { businessUnitId: { in: [...new Set(roots.map((r) => r.businessUnitId))] } },
      select: { id: true, parentId: true, salesAreaId: true },
    });
    const children = new Map<string, string[]>();
    for (const node of nodes) if (node.parentId) children.set(node.parentId, [...(children.get(node.parentId) ?? []), node.id]);
    const below = new Set<string>();
    const stack = roots.map((r) => r.id);
    while (stack.length) {
      const id = stack.pop()!;
      if (below.has(id)) continue;
      below.add(id);
      stack.push(...(children.get(id) ?? []));
    }
    const areaIds = nodes.filter((n) => below.has(n.id) && n.salesAreaId).map((n) => n.salesAreaId!);
    // Only the base points customers actually use, so the filter stays short on a big tree.
    const used = await db().customer.findMany({
      where: { basePointId: { not: null }, businessUnitId: { in: [...new Set(roots.map((r) => r.businessUnitId))] } },
      distinct: ["basePointId"],
      select: { basePointId: true },
    });
    const pointIds = used.map((c) => c.basePointId!).filter((id) => below.has(id));
    if (pointIds.length) OR.push({ basePointId: { in: pointIds } });
    if (areaIds.length) OR.push({ territoryId: { in: areaIds } });
    // Customers not placed yet (no Base Point, no Territory: e.g. imported from ledgers) are
    // open to every sales user of their business unit until a place is set on them.
    OR.push({ businessUnitId: { in: [...new Set(roots.map((r) => r.businessUnitId))] }, basePointId: null, territoryId: null });
  }
  // A place with no customers yet shows nothing (an empty OR would match every customer).
  return OR.length ? { OR } : { id: { in: [] } };
}

/** Spread into a Sales document filter (one with a `customer` relation); empty when not limited. */
export async function customerInArea(actor: Actor): Promise<{ AND?: { customer: Prisma.CustomerWhereInput }[] }> {
  const scope = await salesAreaScope(actor);
  return scope ? { AND: [{ customer: scope }] } : {};
}

/** Filter for the customer list itself. */
export async function customersInArea(actor: Actor): Promise<Prisma.CustomerWhereInput> {
  return (await salesAreaScope(actor)) ?? {};
}

/** Throws 404 unless the customer is in the actor's sales area. */
export async function assertCustomerInArea(actor: Actor, customerId: string | null | undefined, entity = "Customer"): Promise<void> {
  const scope = await salesAreaScope(actor);
  if (!scope) return;
  if (!customerId || (await db().customer.count({ where: { AND: [{ id: customerId }, scope] } })) === 0) throw notFound(entity);
}
