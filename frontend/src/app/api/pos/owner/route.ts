import { ownerOverview } from "@/features/pos/server/pos-owner.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** GET [?date=YYYY-MM-DD][&businessUnitId]: the day's sales, cash, kitchen and alerts for the Owner App. */
export const GET = apiHandler("sales:read", async (request, _context, actor) => {
  const q = new URL(request.url).searchParams;
  return ok(await ownerOverview(actor, { date: q.get("date") || undefined, businessUnitId: q.get("businessUnitId") || undefined }));
});
