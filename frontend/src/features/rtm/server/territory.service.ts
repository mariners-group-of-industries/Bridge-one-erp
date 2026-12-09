import { z } from "zod";
import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { employeeInOffice, inOffice, selectedOffice, unitIds } from "./common";
import { srAreaScope } from "./sr-scope";

/**
 * Base Point › Route › Market filters for the RTM sales lists. They come from
 * the Sales Territory tree (Configuration › Sales Setup). Documents are tied to
 * the tree through their sales force: an employee assigned to a node covers that
 * node and everything under it, so picking a node keeps the documents of the
 * sales force assigned there or below.
 */

const LAYERS = {
  basePoint: { code: "BP", name: "base point" },
  route: { code: "RTE", name: "route" },
  market: { code: "MKT", name: "market" },
} as const;
type LayerKey = keyof typeof LAYERS;

const layerKey = (layer: { code: string; name: string }): LayerKey | null => {
  for (const [key, l] of Object.entries(LAYERS) as [LayerKey, (typeof LAYERS)[LayerKey]][]) {
    if (layer.code.toUpperCase() === l.code || layer.name.trim().toLowerCase() === l.name) return key;
  }
  return null;
};

export interface TerritoryNodeOption {
  id: string;
  code: string;
  name: string;
  /** Base point of a route, route of a market. */
  parentId: string | null;
}

export interface SalesForceOption {
  id: string;
  code: string;
  name: string;
  designation: string | null;
  /** Nodes this person shows under: where they are assigned, every node above, and (on a base point or route) every node below. */
  nodeIds: string[];
}

/** Every layer of the tree in level order (National › Division › … › Market), for dynamic filters. */
export interface TerritoryLayerOption {
  id: string;
  name: string;
  level: number;
  /** `path`: the node's ancestors and itself, top first. */
  nodes: { id: string; code: string; name: string; path: string[] }[];
}

export interface TerritoryFilters {
  layers: TerritoryLayerOption[];
  basePoints: TerritoryNodeOption[];
  routes: TerritoryNodeOption[];
  markets: TerritoryNodeOption[];
  salesForce: SalesForceOption[];
}

async function loadTree(actor: Actor) {
  const units = await unitIds(actor);
  // Sales Setup is kept per office: with the Office filter, that office's tree.
  const office = selectedOffice();
  const inTree = office ? { officeId: office } : {};
  const [layers, nodes, assignments] = await Promise.all([
    db().salesTerritoryLayer.findMany({ where: { businessUnitId: { in: units } }, select: { id: true, code: true, name: true, level: true }, orderBy: { level: "asc" } }),
    db().salesTerritoryNode.findMany({
      where: { businessUnitId: { in: units }, isActive: true, ...inTree },
      select: { id: true, parentId: true, layerId: true, code: true, name: true },
      orderBy: { name: "asc" },
    }),
    db().salesTerritoryEmployee.findMany({
      where: { node: { businessUnitId: { in: units }, ...inTree }, employee: { isActive: true, ...inOffice() } },
      select: { nodeId: true, employee: { select: { id: true, employeeCode: true, name: true, designation: true } } },
    }),
  ]);
  const kindOfLayer = new Map(layers.map((l) => [l.id, layerKey(l)]));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const ancestors = (id: string) => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (let n = byId.get(id); n && !seen.has(n.id); n = n.parentId ? byId.get(n.parentId) : undefined) {
      seen.add(n.id);
      out.push(n.id);
    }
    return out;
  };
  const children = new Map<string, string[]>();
  for (const n of nodes) if (n.parentId) children.set(n.parentId, [...(children.get(n.parentId) ?? []), n.id]);
  const descendants = (id: string) => {
    const out: string[] = [];
    const stack = [...(children.get(id) ?? [])];
    const seen = new Set<string>();
    while (stack.length) {
      const c = stack.pop()!;
      if (seen.has(c)) continue;
      seen.add(c);
      out.push(c);
      stack.push(...(children.get(c) ?? []));
    }
    return out;
  };
  /** Field layers: someone assigned here serves every route and market below. */
  const field = new Set<LayerKey | null>(["basePoint", "route", "market"]);
  /**
   * Nodes each employee shows under: where they are assigned and every node
   * above it (a base point lists the SRs of its routes). Someone assigned to a
   * base point or route also shows under its routes and markets; managers above
   * the base point (TSM, DSM, NSM) do not, so a base point lists its own sales force.
   */
  const scope = new Map<string, { employee: (typeof assignments)[number]["employee"]; nodes: Set<string> }>();
  for (const a of assignments) {
    const entry = scope.get(a.employee.id) ?? { employee: a.employee, nodes: new Set<string>() };
    for (const id of ancestors(a.nodeId)) entry.nodes.add(id);
    if (field.has(kindOfLayer.get(byId.get(a.nodeId)?.layerId ?? "") ?? null)) for (const id of descendants(a.nodeId)) entry.nodes.add(id);
    scope.set(a.employee.id, entry);
  }
  return { layers, nodes, byId, kindOfLayer, ancestors, scope, assignments };
}

/**
 * Where each employee works in Sales Setup: the nodes they are assigned to (with
 * the layer), and their supervisors — the people assigned on the nearest node
 * above (an SR on a Base Point reports to the TSM on its Territory, and so on).
 */
export async function fieldPlacement(actor: Actor) {
  const { layers, byId, ancestors, assignments } = await loadTree(actor);
  const layerName = new Map(layers.map((l) => [l.id, l.name]));
  const onNode = new Map<string, { id: string; name: string }[]>();
  const direct = new Map<string, string[]>();
  for (const a of assignments) {
    onNode.set(a.nodeId, [...(onNode.get(a.nodeId) ?? []), { id: a.employee.id, name: a.employee.name }]);
    direct.set(a.employee.id, [...(direct.get(a.employee.id) ?? []), a.nodeId]);
  }
  const placement = new Map<string, { areas: { id: string; name: string; layer: string; level: number }[]; supervisors: string[] }>();
  const levelOf = new Map(layers.map((l) => [l.id, l.level]));
  for (const [employeeId, nodeIds] of direct) {
    const areas = nodeIds
      .map((id) => byId.get(id))
      .filter((n) => !!n)
      .map((n) => ({ id: n.id, name: n.name, layer: layerName.get(n.layerId) ?? "", level: levelOf.get(n.layerId) ?? 0 }));
    const supervisors = new Set<string>();
    for (const id of nodeIds) {
      for (const above of ancestors(id).slice(1)) {
        const people = (onNode.get(above) ?? []).filter((p) => p.id !== employeeId);
        if (people.length) {
          for (const p of people) supervisors.add(p.name);
          break;
        }
      }
    }
    placement.set(employeeId, { areas, supervisors: [...supervisors] });
  }
  return placement;
}

export async function territoryFilters(actor: Actor): Promise<TerritoryFilters> {
  const units = await unitIds(actor);
  const { layers, nodes, byId, kindOfLayer, ancestors, scope } = await loadTree(actor);
  const kindOf = (id: string) => kindOfLayer.get(byId.get(id)?.layerId ?? "") ?? null;
  const nearest = (id: string, kind: LayerKey) => ancestors(id).slice(1).find((a) => kindOf(a) === kind) ?? null;
  const pick = (kind: LayerKey, parent?: LayerKey) =>
    nodes.filter((n) => kindOfLayer.get(n.layerId) === kind).map((n) => ({ id: n.id, code: n.code, name: n.name, parentId: parent ? nearest(n.id, parent) : null }));

  // Sales force: everyone assigned in the tree, plus SRs already on RTM documents.
  const where = { businessUnitId: { in: units }, srId: { not: null }, ...employeeInOffice("sr") };
  const [o, d, c] = await Promise.all([
    db().rtmOrder.findMany({ where, distinct: ["srId"], select: { srId: true } }),
    db().rtmDelivery.findMany({ where, distinct: ["srId"], select: { srId: true } }),
    db().rtmCollection.findMany({ where, distinct: ["srId"], select: { srId: true } }),
  ]);
  const docSrIds = [...new Set([...o, ...d, ...c].map((x) => x.srId!))].filter((id) => !scope.has(id));
  const docSrs = docSrIds.length
    ? await db().employee.findMany({ where: { id: { in: docSrIds } }, select: { id: true, employeeCode: true, name: true, designation: true } })
    : [];
  const salesForce: SalesForceOption[] = [
    ...[...scope.values()].map(({ employee: e, nodes: n }) => ({ id: e.id, code: e.employeeCode, name: e.name, designation: e.designation, nodeIds: [...n] })),
    ...docSrs.map((e) => ({ id: e.id, code: e.employeeCode, name: e.name, designation: e.designation, nodeIds: [] })),
  ].sort((a, b) => a.name.localeCompare(b.name));

  // The same level of several business units shows as one layer, even when a unit
  // names it differently (Territory in one, Base in another); it takes the name
  // used by the unit with the most entries on it.
  const merged = new Map<number, TerritoryLayerOption & { best: number }>();
  for (const l of layers) {
    const own = nodes.filter((n) => n.layerId === l.id);
    const entry = merged.get(l.level) ?? { id: l.id, name: l.name, level: l.level, nodes: [], best: -1 };
    if (own.length > entry.best) {
      entry.name = l.name;
      entry.best = own.length;
    }
    for (const n of own) entry.nodes.push({ id: n.id, code: n.code, name: n.name, path: ancestors(n.id).reverse() });
    merged.set(l.level, entry);
  }
  const layerOptions = [...merged.values()].map(({ best: _, ...layer }) => layer).sort((a, b) => a.level - b.level);

  const all: TerritoryFilters = { layers: layerOptions, basePoints: pick("basePoint"), routes: pick("route", "basePoint"), markets: pick("market", "route"), salesForce };
  return limitToSrArea(all, await srAreaScope(actor));
}

/**
 * A signed-in SR sees only their Base Points and what is under them (see srAreaScope).
 * The layers above (National, Division, Territory) keep just the nodes on the way down
 * to those Base Points, so a picked layer never lists anything outside the SR's area.
 */
function limitToSrArea(t: TerritoryFilters, allowed: Set<string> | undefined): TerritoryFilters {
  if (!allowed) return t;
  const visible = new Set(allowed);
  for (const layer of t.layers) for (const n of layer.nodes) if (allowed.has(n.id)) for (const id of n.path) visible.add(id);
  return {
    layers: t.layers.map((layer) => ({ ...layer, nodes: layer.nodes.filter((n) => visible.has(n.id)) })).filter((layer) => layer.nodes.length),
    basePoints: t.basePoints.filter((n) => allowed.has(n.id)),
    routes: t.routes.filter((n) => allowed.has(n.id)),
    markets: t.markets.filter((n) => allowed.has(n.id)),
    salesForce: t.salesForce
      .filter((s) => s.nodeIds.some((id) => allowed.has(id)))
      .map((s) => ({ ...s, nodeIds: s.nodeIds.filter((id) => visible.has(id)) })),
  };
}

const scopeSchema = z.object({
  nodeId: z.preprocess((v) => (v === "" ? undefined : v), z.guid("Unknown base point, route or market.").optional()),
  srId: z.preprocess((v) => (v === "" ? undefined : v), z.guid("Unknown sales force.").optional()),
});

/**
 * The sales force a list is limited to: the employees covering `nodeId` (the
 * most specific of base point / route / market), narrowed to `srId`.
 * `undefined` means no limit; an empty list matches nothing.
 */
export async function salesForceScope(actor: Actor, raw: { nodeId?: string; srId?: string }): Promise<string[] | undefined> {
  const parsed = scopeSchema.safeParse(raw);
  if (!parsed.success) throw badRequest(parsed.error.issues[0]?.message ?? "Invalid filter.");
  const { nodeId, srId } = parsed.data;
  if (!nodeId) return srId ? [srId] : undefined;
  const { scope } = await loadTree(actor);
  const covering = [...scope.entries()].filter(([, s]) => s.nodes.has(nodeId)).map(([id]) => id);
  return srId ? covering.filter((id) => id === srId) : covering;
}
