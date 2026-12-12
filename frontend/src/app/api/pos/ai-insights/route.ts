import { getPosAiInsights } from "@/features/pos/server/pos-ai-bi.service";
import { apiHandler, ok } from "@/lib/api/handler";

export const GET = apiHandler("sales:read", async (request, _context, actor) => {
  const sp = new URL(request.url).searchParams;
  return ok(await getPosAiInsights(actor, sp.get("businessUnitId"), sp.get("q")));
});
