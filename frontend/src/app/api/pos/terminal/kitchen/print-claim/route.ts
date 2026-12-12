import { claimKitchenPrints } from "@/features/pos/server/pos-orders.service";
import { DEVICE_HEADER } from "@/features/pos/server/pos-devices.service";
import { apiHandler, ok } from "@/lib/api/handler";
import { z } from "zod";

const bodySchema = z.object({ counterId: z.guid("Select a counter."), acknowledge: z.boolean().default(false) });

/** POST {counterId}: kitchen tokens from the Waiter App that this till should print now (each goes to one till). */
export const POST = apiHandler("sales:write", async (request, _context, actor) => {
  const { counterId, acknowledge } = bodySchema.parse(await request.json().catch(() => ({})));
  return ok(await claimKitchenPrints(actor, counterId, request.headers.get(DEVICE_HEADER), acknowledge));
});
