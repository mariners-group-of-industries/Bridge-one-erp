import { findSelf } from "@/features/ess/server/identity";
import { notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { selectedOffice, unitIds } from "./common";

/**
 * A signed-in SR's area in RTM: the Base Points they are placed on in Sales Setup
 * (Configuration › Sales Setup › Employee List) and every Route / Market under them.
 *
 * - SR on a Base Point, Route or Market → that Base Point and everything under it.
 * - SR placed above the Base Point layer (e.g. on a Territory) → every Base Point under it.
 * - Several places → all of them.
 *
 * `undefined` = not limited (master, API tokens, logins without an employee, managers
 * such as TSM / DSM / NSM placed above the Base Point). An empty set = sees nothing
 * (an SR with no place, inactive, or outside the picked office).
 * Loaded once per request (and office).
 */
export function srAreaScope(actor: Actor): Promise<Set<string> | undefined> {
  if (actor.isMaster) return Promise.resolve(undefined);
  const key = selectedOffice() ?? "";
  let byOffice = scopes.get(actor);
  if (!byOffice) scopes.set(actor, (byOffice = new Map()));
  let scope = byOffice.get(key);
  if (!scope) byOffice.set(key, (scope = loadScope(actor)));
  return scope;
}

const scopes = new WeakMap<Actor, Map<string, Promise<Set<string> | undefined>>>();

const SR_DESIGNATION = /^(?:(?:senior|junior|sr\.|jr\.)\s+)?(?:s\.?r\.?|sales rep(?:resentative)?)$/i;

async function loadScope(actor: Actor): Promise<Set<string> | undefined> {
  const self = await findSelf(actor);
  if (!self) return undefined;
  const assignments = await db().salesTerritoryEmployee.findMany({
    where: { employeeId: self.id },
    select: { nodeId: true, node: { select: { businessUnitId: true } } },
  });
  const nodes = await db().salesTerritoryNode.findMany({
    where: { businessUnitId: { in: [...new Set(assignments.map(({ node }) => node.businessUnitId))] }, isActive: true },
    select: { id: true, parentId: true, officeId: true, businessUnitId: true, layer: { select: { code: true, name: true } } },
  });
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const isBase = (node: (typeof nodes)[number]) => node.layer.code.toUpperCase() === "BP" || node.layer.name.trim().toLowerCase() === "base point";
  const baseOf = (id: string) => {
    const seen = new Set<string>();
    for (let node = byId.get(id); node && !seen.has(node.id); node = node.parentId ? byId.get(node.parentId) : undefined) {
      if (isBase(node)) return node;
      seen.add(node.id);
    }
  };
  const isSr = SR_DESIGNATION.test(self.designation?.trim() ?? "");
  // The Base Point an assignment sits on or under (SR on a Base Point, Route or Market).
  const bases = new Set(assignments.map(({ nodeId }) => baseOf(nodeId)?.id).filter((id): id is string => !!id));
  if (!bases.size && !isSr) return undefined;
  // An SR placed above the Base Point layer (e.g. on a Territory): every Base Point under it.
  if (isSr) {
    const children = new Map<string, string[]>();
    for (const node of nodes) if (node.parentId) children.set(node.parentId, [...(children.get(node.parentId) ?? []), node.id]);
    const stack = assignments.map(({ nodeId }) => nodeId).filter((id) => !baseOf(id));
    const seen = new Set<string>();
    while (stack.length) {
      const id = stack.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      const node = byId.get(id);
      if (!node) continue;
      if (isBase(node)) bases.add(id);
      else stack.push(...(children.get(id) ?? []));
    }
  }

  const office = selectedOffice();
  const units = await unitIds(actor);
  if (!self.isActive || !units.length) return new Set();
  return new Set(nodes.filter((node) => {
    const base = baseOf(node.id);
    return base && bases.has(base.id) && units.includes(base.businessUnitId) && (!office || base.officeId === office);
  }).map((node) => node.id));
}

/** Filter for `rtmOutlet` itself: outlets with an area (Outlet Setup) inside the SR's Base Points. */
export async function outletsInScope(actor: Actor): Promise<{ areas?: { some: { nodeId: { in: string[] } } } }> {
  const allowed = await srAreaScope(actor);
  return allowed ? { areas: { some: { nodeId: { in: [...allowed] } } } } : {};
}

/** Spread into an RTM document filter (order, delivery, collection, return, no order): its outlet is in the SR's area. */
export async function outletInScope(actor: Actor): Promise<{ outlet?: { areas: { some: { nodeId: { in: string[] } } } } }> {
  const where = await outletsInScope(actor);
  return where.areas ? { outlet: { areas: where.areas } } : {};
}

/** Throws 404 unless the outlet is in the SR's area (no-op when not limited). */
export async function assertOutletInScope(actor: Actor, outletId: string, entity = "Outlet"): Promise<void> {
  const where = await outletsInScope(actor);
  if (!where.areas) return;
  if (!(await db().rtmOutlet.count({ where: { id: outletId, ...where } }))) throw notFound(entity);
}
