import { getTree } from "@/features/configuration/sales-config/territory/server/territory.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** Layers of a business unit and the nodes of one of its offices (?businessUnitId&officeId; defaults: first unit, its main sales office). */
export const GET = apiHandler("configuration:read", async (request, _context, actor) => {
  const params = new URL(request.url).searchParams;
  return ok(await getTree(actor, params.get("businessUnitId") || undefined, params.get("officeId") || undefined));
});
