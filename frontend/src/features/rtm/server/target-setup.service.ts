import { z } from "zod";
import { badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import type { Prisma } from "@/generated/prisma/client";
import { DISTRIBUTOR, actorName, num, unitIds } from "./common";
import { ITEM_SELECT, categoryPaths, itemRow } from "./masters.service";

/**
 * RTM Configuration › Target Setup (Managerium "Create Target"): monthly targets, stored in
 * rtm_targets, each naming one assignee:
 *   Distributor Wise — distributorId;  Employee Wise — employeeId (Sales Executive Dashboard
 *   reads its Value targets);  Route Wise — routeNodeId (a Route-layer node of Sales Setup).
 * Target Type:
 *   Quantity — one assignee's target per item (targetQty, one row per item);
 *   Value    — each assignee's taka target for the month (targetValue, no item).
 * Route Wise has no Target Type on the form: it is a Value target per route.
 */

export const TARGET_BASES = ["DISTRIBUTOR", "EMPLOYEE", "ROUTE"] as const;
export type TargetBasis = (typeof TARGET_BASES)[number];
export const TARGET_TYPES = ["QUANTITY", "VALUE"] as const;
export type TargetType = (typeof TARGET_TYPES)[number];

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const KEY = { DISTRIBUTOR: "distributorId", EMPLOYEE: "employeeId", ROUTE: "routeNodeId" } as const;
const LABEL = { DISTRIBUTOR: "distributor", EMPLOYEE: "employee", ROUTE: "route" } as const;

/** Rows of a basis: its own column set, the other two empty (older rows naming several are left alone). */
const ofBasis = (basis: TargetBasis): Prisma.RtmTargetWhereInput => ({
  distributorId: basis === "DISTRIBUTOR" ? { not: null } : null,
  employeeId: basis === "EMPLOYEE" ? { not: null } : null,
  routeNodeId: basis === "ROUTE" ? { not: null } : null,
});
/** Rows of a Quantity target (per item) or a Value target (no item). */
const ofType = (type: TargetType): Prisma.RtmTargetWhereInput => (type === "QUANTITY" ? { itemId: { not: null }, targetQty: { not: null } } : { itemId: null, targetValue: { not: null } });

/** The unit asked for when the actor may use it, else their first (the top bar's unit when one is picked). */
async function unitOf(actor: Actor, businessUnitId?: string) {
  const units = await unitIds(actor);
  if (businessUnitId && !units.includes(businessUnitId)) throw notFound("Business unit");
  const id = businessUnitId ?? units[0];
  if (!id) throw badRequest("You do not have access to any business unit.");
  return id;
}

const monthOf = (value: string | undefined) => {
  if (!value || !MONTH.test(value)) throw badRequest("Pick the year and month.");
  return value;
};

// ── Sales Setup tree of a unit ───────────────────────────────────────────────

type LayerKind = "basePoint" | "route" | "market" | null;
const layerKind = (l: { code: string; name: string }): LayerKind => {
  const code = l.code.toUpperCase();
  const name = l.name.trim().toLowerCase();
  if (code === "BP" || name === "base point") return "basePoint";
  if (code === "RTE" || name === "route") return "route";
  if (code === "MKT" || name === "market") return "market";
  return null;
};

async function unitTree(businessUnitId: string) {
  const nodes = await db().salesTerritoryNode.findMany({
    where: { businessUnitId, isActive: true },
    select: { id: true, parentId: true, code: true, name: true, layer: { select: { code: true, name: true } } },
    orderBy: { name: "asc" },
  });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const children = new Map<string, string[]>();
  for (const n of nodes) if (n.parentId) children.set(n.parentId, [...(children.get(n.parentId) ?? []), n.id]);
  const below = (id: string) => {
    const out = new Set<string>();
    for (const stack = [id]; stack.length; ) {
      const c = stack.pop()!;
      if (out.has(c)) continue;
      out.add(c);
      stack.push(...(children.get(c) ?? []));
    }
    return out;
  };
  const above = (id: string) => {
    const out: string[] = [];
    for (let p = byId.get(id)?.parentId; p && !out.includes(p); p = byId.get(p)?.parentId ?? null) out.push(p);
    return out;
  };
  const kind = (id: string) => {
    const n = byId.get(id);
    return n ? layerKind(n.layer) : null;
  };
  return { nodes, byId, below, above, kind };
}

/**
 * Who of a basis is in an area (a node of Sales Setup), as a where clause or id list:
 *   distributors — base point in, under or above the area (a route or market is served by its
 *                  base point's distributor), or serving an outlet in the area;
 *   employees    — assigned in or under the area, or on a base point / route / market above it
 *                  (those serve every node below; managers further up do not show);
 *   routes       — Route-layer nodes in or under the area, or the route above it.
 */
async function areaIds(basis: TargetBasis, businessUnitId: string, nodeId: string, tree: Awaited<ReturnType<typeof unitTree>>) {
  if (!tree.byId.has(nodeId)) throw badRequest("Pick an area of this business unit.");
  const below = tree.below(nodeId);
  const above = tree.above(nodeId);
  if (basis === "ROUTE") return [...below, ...above].filter((id) => tree.kind(id) === "route");
  if (basis === "EMPLOYEE") {
    const nodes = [...below, ...above.filter((id) => tree.kind(id) !== null)];
    const rows = await db().salesTerritoryEmployee.findMany({ where: { nodeId: { in: nodes } }, distinct: ["employeeId"], select: { employeeId: true } });
    return rows.map((r) => r.employeeId);
  }
  const [byBase, byOutlet] = await Promise.all([
    db().customer.findMany({ where: { businessUnitId, basePointId: { in: [...below, ...above] } }, select: { id: true } }),
    db().rtmOutlet.findMany({ where: { businessUnitId, areas: { some: { nodeId: { in: [...below] } } } }, distinct: ["distributorId"], select: { distributorId: true } }),
  ]);
  return [...new Set([...byBase.map((c) => c.id), ...byOutlet.map((o) => o.distributorId).filter((d): d is string => !!d)])];
}

/** The unit's distributors, employees (those in its Sales Setup) or routes, optionally limited to some ids. */
async function assigneesOf(basis: TargetBasis, businessUnitId: string, tree: Awaited<ReturnType<typeof unitTree>>, ids?: string[]) {
  if (basis === "ROUTE") {
    return tree.nodes
      .filter((n) => layerKind(n.layer) === "route" && (!ids || ids.includes(n.id)))
      .map((n) => {
        const base = tree.above(n.id).map((id) => tree.byId.get(id)!).find((p) => layerKind(p.layer) === "basePoint");
        return { id: n.id, code: n.code, name: n.name, hint: base?.name ?? null };
      });
  }
  if (basis === "EMPLOYEE") {
    const rows = await db().salesTerritoryEmployee.findMany({
      where: { node: { businessUnitId }, employee: { isActive: true }, ...(ids ? { employeeId: { in: ids } } : {}) },
      distinct: ["employeeId"],
      select: { employee: { select: { id: true, employeeCode: true, name: true, designation: true } } },
    });
    return rows.map((r) => ({ id: r.employee.id, code: r.employee.employeeCode, name: r.employee.name, hint: r.employee.designation })).sort((a, b) => a.name.localeCompare(b.name));
  }
  const rows = await db().customer.findMany({ where: { businessUnitId, isActive: true, ...DISTRIBUTOR, ...(ids ? { id: { in: ids } } : {}) }, select: { id: true, code: true, name: true }, orderBy: { name: "asc" } });
  return rows.map((r) => ({ ...r, hint: null as string | null }));
}

// ── Form ─────────────────────────────────────────────────────────────────────

/** Distributors, employees and finished-goods items of the unit, with the category tree, for the form. */
export async function targetSetupOptions(actor: Actor, businessUnitId?: string) {
  const id = await unitOf(actor, businessUnitId);
  const tree = await unitTree(id);
  const [distributors, employees, { all, paths }, items] = await Promise.all([
    assigneesOf("DISTRIBUTOR", id, tree),
    assigneesOf("EMPLOYEE", id, tree),
    categoryPaths([id]),
    db().item.findMany({ where: { businessUnitId: id, isActive: true, itemType: "Finished Goods" }, select: ITEM_SELECT, orderBy: { name: "asc" } }),
  ]);
  return {
    businessUnitId: id,
    distributors,
    employees,
    categories: all.map((c) => ({ id: c.id, parentId: c.parentId, level: c.level, name: c.name })).sort((a, b) => a.name.localeCompare(b.name)),
    items: items.map((i) => itemRow(i, paths)),
  };
}

const optionalId = z.preprocess((v) => (v === "" ? undefined : v), z.guid().optional());
const sheetQuery = z.object({
  businessUnitId: optionalId,
  basedOn: z.enum(TARGET_BASES, { error: "Select Target Based On Type." }),
  targetType: z.enum(TARGET_TYPES, { error: "Pick the target type." }),
  month: z.string().optional(),
  assigneeId: optionalId,
  nodeId: optionalId,
});

/**
 * View: the saved targets the form starts from.
 *   Quantity — the assignee's quantity per item (the form lists every item);
 *   Value    — every assignee of the picked area (or the one picked), with its saved value.
 */
export async function targetSheet(actor: Actor, raw: Record<string, string | undefined>) {
  const q = sheetQuery.parse(raw);
  if (q.basedOn === "ROUTE" && q.targetType !== "VALUE") throw badRequest("Route Wise targets are values.");
  const id = await unitOf(actor, q.businessUnitId);
  const month = monthOf(q.month);
  const key = KEY[q.basedOn];
  if (q.targetType === "QUANTITY") {
    if (!q.assigneeId) throw badRequest(`Pick the ${LABEL[q.basedOn]}.`);
    const rows = await db().rtmTarget.findMany({ where: { businessUnitId: id, month, ...ofBasis(q.basedOn), [key]: q.assigneeId, ...ofType("QUANTITY") }, select: { itemId: true, targetQty: true } });
    return { quantities: rows.map((r) => ({ itemId: r.itemId!, qty: num(r.targetQty) })), assignees: [] };
  }
  const tree = await unitTree(id);
  let ids: string[] | undefined = q.nodeId ? await areaIds(q.basedOn, id, q.nodeId, tree) : undefined;
  if (q.assigneeId) ids = ids ? ids.filter((x) => x === q.assigneeId) : [q.assigneeId];
  const assignees = await assigneesOf(q.basedOn, id, tree, ids);
  const saved = await db().rtmTarget.findMany({
    where: { businessUnitId: id, month, ...ofBasis(q.basedOn), [key]: { in: assignees.map((a) => a.id) }, ...ofType("VALUE") },
    select: { distributorId: true, employeeId: true, routeNodeId: true, targetValue: true },
  });
  const value = new Map(saved.map((s) => [s[key]!, num(s.targetValue)]));
  return { quantities: [], assignees: assignees.map((a) => ({ ...a, value: value.has(a.id) ? value.get(a.id)! : null })) };
}

const amount = z.coerce.number().finite().min(0, "Targets cannot be negative.").nullable();
const saveInput = z.discriminatedUnion("targetType", [
  z.object({
    basedOn: z.enum(TARGET_BASES),
    targetType: z.literal("QUANTITY"),
    month: z.string(),
    assigneeId: z.guid("Pick whom the target is for."),
    rows: z.array(z.object({ itemId: z.guid(), qty: amount })).min(1, "Enter a quantity.").max(5000),
  }),
  z.object({
    basedOn: z.enum(TARGET_BASES),
    targetType: z.literal("VALUE"),
    month: z.string(),
    rows: z.array(z.object({ assigneeId: z.guid(), value: amount })).min(1, "Enter a value.").max(5000),
  }),
]);

/** Checks that every id is a distributor, an employee in the unit's Sales Setup, or a route of the unit. */
async function requireAssignees(basis: TargetBasis, businessUnitId: string, ids: string[]) {
  const found = await assigneesOf(basis, businessUnitId, await unitTree(businessUnitId), ids);
  if (found.length !== new Set(ids).size) throw badRequest(`Some ${LABEL[basis]}s are not in this business unit.`);
}

/**
 * Save: sets each row's target for the month; an empty or zero row removes it.
 * Rows not sent are left as they are.
 */
export async function saveTargets(actor: Actor, raw: unknown) {
  const input = saveInput.parse(raw);
  if (input.basedOn === "ROUTE" && input.targetType !== "VALUE") throw badRequest("Route Wise targets are values.");
  const id = await unitOf(actor);
  const month = monthOf(input.month);
  const by = actorName(actor);
  const key = KEY[input.basedOn];
  if (input.targetType === "QUANTITY") {
    await requireAssignees(input.basedOn, id, [input.assigneeId]);
    const rows = [...new Map(input.rows.map((r) => [r.itemId, r])).values()];
    const itemIds = rows.map((r) => r.itemId);
    if ((await db().item.count({ where: { id: { in: itemIds }, businessUnitId: id } })) !== itemIds.length) throw badRequest("Some items are not in this business unit.");
    const set = rows.filter((r) => r.qty);
    await db().$transaction([
      db().rtmTarget.deleteMany({ where: { businessUnitId: id, month, ...ofBasis(input.basedOn), [key]: input.assigneeId, targetQty: { not: null }, itemId: { in: itemIds } } }),
      db().rtmTarget.createMany({ data: set.map((r) => ({ businessUnitId: id, month, [key]: input.assigneeId, itemId: r.itemId, targetQty: r.qty, createdBy: by })) }),
    ]);
    return { saved: set.length, cleared: rows.length - set.length };
  }
  const rows = [...new Map(input.rows.map((r) => [r.assigneeId, r])).values()];
  const ids = rows.map((r) => r.assigneeId);
  await requireAssignees(input.basedOn, id, ids);
  const set = rows.filter((r) => r.value);
  await db().$transaction([
    db().rtmTarget.deleteMany({ where: { businessUnitId: id, month, ...ofBasis(input.basedOn), [key]: { in: ids }, ...ofType("VALUE") } }),
    db().rtmTarget.createMany({ data: set.map((r) => ({ businessUnitId: id, month, [key]: r.assigneeId, targetValue: r.value, createdBy: by })) }),
  ]);
  return { saved: set.length, cleared: rows.length - set.length };
}

// ── List ─────────────────────────────────────────────────────────────────────

/** Target Setup list: saved targets of a basis, one line per month, assignee and type. */
export async function listTargetSetups(actor: Actor, raw: Record<string, string | undefined>) {
  const id = await unitOf(actor, raw.businessUnitId);
  const basis = TARGET_BASES.find((b) => b === raw.basedOn) ?? "DISTRIBUTOR";
  const month = raw.month && MONTH.test(raw.month) ? raw.month : undefined;
  const key = KEY[basis];
  const rows = await db().rtmTarget.findMany({
    where: { businessUnitId: id, ...ofBasis(basis), ...(month ? { month } : {}), OR: [ofType("QUANTITY"), ofType("VALUE")] },
    select: {
      month: true,
      distributorId: true,
      employeeId: true,
      routeNodeId: true,
      itemId: true,
      targetQty: true,
      targetValue: true,
      createdBy: true,
      createdAt: true,
      distributor: { select: { code: true, name: true } },
      employee: { select: { employeeCode: true, name: true } },
      routeNode: { select: { code: true, name: true } },
    },
    orderBy: [{ month: "desc" }, { createdAt: "desc" }],
  });
  const groups = new Map<string, { month: string; assigneeId: string; assigneeCode: string; assigneeName: string; targetType: TargetType; items: number; total: number; createdBy: string; updatedAt: string }>();
  for (const r of rows) {
    const targetType: TargetType = r.itemId ? "QUANTITY" : "VALUE";
    const assigneeId = r[key]!;
    const who = basis === "DISTRIBUTOR" ? r.distributor : basis === "ROUTE" ? r.routeNode : r.employee ? { code: r.employee.employeeCode, name: r.employee.name } : null;
    const k = `${r.month}:${assigneeId}:${targetType}`;
    const g = groups.get(k) ?? { month: r.month, assigneeId, assigneeCode: who?.code ?? "", assigneeName: who?.name ?? "Unknown", targetType, items: 0, total: 0, createdBy: r.createdBy, updatedAt: r.createdAt.toISOString() };
    g.items += targetType === "QUANTITY" ? 1 : 0;
    g.total += targetType === "QUANTITY" ? num(r.targetQty) : num(r.targetValue);
    if (r.createdAt.toISOString() > g.updatedAt) {
      g.updatedAt = r.createdAt.toISOString();
      g.createdBy = r.createdBy;
    }
    groups.set(k, g);
  }
  return { businessUnitId: id, basedOn: basis, targets: [...groups.values()] };
}

const removeInput = z.object({ basedOn: z.enum(TARGET_BASES), targetType: z.enum(TARGET_TYPES), month: z.string(), assigneeId: z.guid() });

/** Deletes one assignee's target of a month (all its items for Quantity). */
export async function removeTargets(actor: Actor, raw: unknown) {
  const input = removeInput.parse(raw);
  const id = await unitOf(actor);
  const { count } = await db().rtmTarget.deleteMany({
    where: { businessUnitId: id, month: monthOf(input.month), ...ofBasis(input.basedOn), [KEY[input.basedOn]]: input.assigneeId, ...ofType(input.targetType) },
  });
  if (!count) throw notFound("Target");
  return { removed: count };
}
