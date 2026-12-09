import { terminalLive } from "@/features/pos/server/pos-orders.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

/** GET ?counterId: fast live poll (session, running orders, kitchen tickets, floor, today's sales) in one request. */
export const GET = apiHandler("sales:read", async (request, _context, actor) =>
  ok(await terminalLive(actor, parseId(new URL(request.url).searchParams.get("counterId") ?? "", "Counter"))),
);
