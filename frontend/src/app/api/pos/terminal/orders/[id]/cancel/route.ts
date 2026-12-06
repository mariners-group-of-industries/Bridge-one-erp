import { cancelOrder } from "@/features/pos/server/pos-orders.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

/** POST { reason }: cancel a running or held order (its kitchen tickets are cancelled too). */
export const POST = apiHandler<{ params: Promise<{ id: string }> }>("sales:write", async (request, { params }, actor) =>
  ok(await cancelOrder(actor, parseId((await params).id, "Order"), await request.json().catch(() => ({})))),
);
