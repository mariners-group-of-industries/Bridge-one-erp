import { getOrder, updateOrder } from "@/features/pos/server/pos-orders.service";
import { DEVICE_HEADER } from "@/features/pos/server/pos-devices.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

type Ctx = { params: Promise<{ id: string }> };

export const GET = apiHandler<Ctx>("sales:read", async (_request, { params }, actor) => ok(await getOrder(actor, parseId((await params).id, "Order"))));

/** PATCH: change details / unsent lines, hold or resume, `sendToKitchen`. */
export const PATCH = apiHandler<Ctx>("sales:write", async (request, { params }, actor) =>
  ok(await updateOrder(actor, parseId((await params).id, "Order"), await request.json().catch(() => ({})), request.headers.get(DEVICE_HEADER))),
);
