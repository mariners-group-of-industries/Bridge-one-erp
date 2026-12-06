import { floorStatus } from "@/features/pos/server/pos-orders.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

/** GET ?counterId: the counter's tables with their live state (free, occupied, food ready, reserved). */
export const GET = apiHandler("sales:read", async (request, _context, actor) =>
  ok(await floorStatus(actor, parseId(new URL(request.url).searchParams.get("counterId") ?? "", "Counter"))),
);
