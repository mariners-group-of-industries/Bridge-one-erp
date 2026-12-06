import { waiterMenu } from "@/features/pos/server/pos-waiter.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

/** GET ?counterId: the items the counter sells, with their price. */
export const GET = apiHandler("sales:read", async (request, _context, actor) =>
  ok(await waiterMenu(actor, parseId(new URL(request.url).searchParams.get("counterId") ?? "", "Counter"))),
);
