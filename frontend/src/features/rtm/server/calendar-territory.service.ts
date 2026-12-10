import type { Actor } from "@/lib/auth/actor";
import { srAreaScope } from "./sr-scope";
import { territoryFilters, type TerritoryFilters } from "./territory.service";

/** The SR's Base Points and what is under them (see srAreaScope); undefined = not limited. */
export const calendarAreaScope = srAreaScope;

/** SR Calendar Setup filters: only the SR's Base Points (no layers above them). */
export async function calendarTerritoryFilters(actor: Actor): Promise<TerritoryFilters> {
  const allowed = await calendarAreaScope(actor);
  const territory = await territoryFilters(actor);
  if (!allowed) return territory;
  return {
    layers: territory.layers.map((layer) => ({
      ...layer,
      nodes: layer.nodes.filter((node) => allowed.has(node.id)).map((node) => ({ ...node, path: node.path.filter((id) => allowed.has(id)) })),
    })).filter((layer) => layer.nodes.length),
    basePoints: territory.basePoints.filter((node) => allowed.has(node.id)),
    routes: territory.routes.filter((node) => allowed.has(node.id)),
    markets: territory.markets.filter((node) => allowed.has(node.id)),
    salesForce: territory.salesForce.map((employee) => ({ ...employee, nodeIds: employee.nodeIds.filter((id) => allowed.has(id)) })).filter((employee) => employee.nodeIds.length),
  };
}
