import { DEVICE_HEADER } from "@/features/pos/server/pos-devices.service";
import { recordSessionCash } from "@/features/pos/server/pos-orders.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** POST { counterId, type: "CASH_IN" | "CASH_OUT", amount, reason }: records petty drawer cash movement in the open shift. */
export const POST = apiHandler("sales:write", async (request, _context, actor) =>
  ok(await recordSessionCash(actor, await request.json().catch(() => ({})), request.headers.get(DEVICE_HEADER)), 201),
);
