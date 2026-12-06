import { billOrder } from "@/features/pos/server/pos-orders.service";
import { DEVICE_HEADER } from "@/features/pos/server/pos-devices.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

/** POST { paymentMethod, paidAmount, discount, vatPercent, voucherCode … }: take payment; makes the POS sale. */
export const POST = apiHandler<{ params: Promise<{ id: string }> }>("sales:write", async (request, { params }, actor) =>
  ok(await billOrder(actor, parseId((await params).id, "Order"), await request.json().catch(() => ({})), request.headers.get(DEVICE_HEADER)), 201),
);
