import { listTickets } from "@/features/pos/server/pos-orders.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** GET [?counterId][&status=QUEUED,PREPARING,READY][&sinceHours=24]: kitchen tickets (KOT) to work on. */
export const GET = apiHandler("sales:read", async (request, _context, actor) => {
  const q = new URL(request.url).searchParams;
  const statuses = (q.get("status") ?? "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
  const sinceHours = Number(q.get("sinceHours")) || undefined;
  return ok(await listTickets(actor, { counterId: q.get("counterId") || undefined, statuses, sinceHours }));
});
