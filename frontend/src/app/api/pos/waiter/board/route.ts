import { waiterBoard } from "@/features/pos/server/pos-waiter.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

/** GET ?counterId: tables, running dine-in orders and open kitchen tokens (polled by the Waiter App). */
export const GET = apiHandler("sales:read", async (request, _context, actor) =>
  ok(await waiterBoard(actor, parseId(new URL(request.url).searchParams.get("counterId") ?? "", "Counter"))),
);
