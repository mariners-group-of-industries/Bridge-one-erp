import { closeSession } from "@/features/pos/server/pos-orders.service";
import { DEVICE_HEADER } from "@/features/pos/server/pos-devices.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** POST { counterId, closingCash, closingNote }: close the counter's session (cash count + Z totals). */
export const POST = apiHandler("sales:write", async (request, _context, actor) =>
  ok(await closeSession(actor, await request.json().catch(() => ({})), request.headers.get(DEVICE_HEADER))),
);
