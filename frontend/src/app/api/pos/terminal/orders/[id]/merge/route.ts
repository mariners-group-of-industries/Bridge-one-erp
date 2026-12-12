import { DEVICE_HEADER } from "@/features/pos/server/pos-devices.service";
import { mergeOrders } from "@/features/pos/server/pos-orders.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

/** POST { sourceOrderId }: move another running order's items, tokens and tables into this one. */
export const POST = apiHandler<{ params: Promise<{ id: string }> }>("sales:write", async (request, { params }, actor) =>
  ok(await mergeOrders(actor, parseId((await params).id, "Order"), await request.json().catch(() => ({})), request.headers.get(DEVICE_HEADER))),
);
