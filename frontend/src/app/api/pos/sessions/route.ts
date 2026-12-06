import { listSessions } from "@/features/pos/server/pos-orders.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** GET [?from][&to][&counterId][&status=OPEN|CLOSED]: cash sessions for the ERP Sessions page. */
export const GET = apiHandler("sales:read", async (request, _context, actor) => {
  const q = new URL(request.url).searchParams;
  return ok(
    await listSessions(actor, {
      from: q.get("from") || undefined,
      to: q.get("to") || undefined,
      counterId: q.get("counterId") || undefined,
      status: q.get("status") || undefined,
    }),
  );
});
