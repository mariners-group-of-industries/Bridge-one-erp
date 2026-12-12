import { z } from "zod";
import { acknowledgeKitchenPrint } from "@/features/pos/server/pos-orders.service";
import { DEVICE_HEADER } from "@/features/pos/server/pos-devices.service";
import { apiHandler, ok } from "@/lib/api/handler";

const bodySchema = z.object({ counterId: z.guid(), ticketId: z.guid(), claimId: z.guid(), printed: z.boolean() });
export const POST = apiHandler("sales:write", async (request, _context, actor) => {
  await acknowledgeKitchenPrint(actor, bodySchema.parse(await request.json()), request.headers.get(DEVICE_HEADER));
  return ok({ acknowledged: true });
});
