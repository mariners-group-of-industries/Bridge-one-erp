import { searchSetupItems } from "@/features/pos/server/pos-setup.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** GET ?businessUnitId&q&category: items for offer setup, and the unit's category names. */
export const GET = apiHandler("sales:read", async (request, _context, actor) => {
  const params = new URL(request.url).searchParams;
  return ok(await searchSetupItems(actor, params.get("businessUnitId"), { q: params.get("q"), category: params.get("category") }));
});
