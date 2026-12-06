import { waiterAddItems } from "@/features/pos/server/pos-waiter.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

type Ctx = { params: Promise<{ id: string }> };

/** PATCH: add a round to a running table order and send it to the kitchen. */
export const PATCH = apiHandler<Ctx>("sales:write", async (request, { params }, actor) =>
  ok(await waiterAddItems(actor, parseId((await params).id, "Order"), await request.json().catch(() => ({})))),
);
