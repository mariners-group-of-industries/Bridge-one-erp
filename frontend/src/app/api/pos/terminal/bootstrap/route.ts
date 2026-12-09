import { terminalBootstrap } from "@/features/pos/server/pos-orders.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

/** GET ?counterId: loads session, catalog, tables, running orders, kitchen tickets, floor and today's sales in one roundtrip. */
export const GET = apiHandler("sales:read", async (request, _context, actor) =>
  ok(await terminalBootstrap(actor, parseId(new URL(request.url).searchParams.get("counterId") ?? "", "Counter"))),
);
