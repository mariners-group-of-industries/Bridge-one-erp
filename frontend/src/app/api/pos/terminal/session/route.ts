import { currentSession, openSession } from "@/features/pos/server/pos-orders.service";
import { DEVICE_HEADER } from "@/features/pos/server/pos-devices.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

/** GET ?counterId: the cash session open at the counter (null when the counter is closed), with live totals. */
export const GET = apiHandler("sales:read", async (request, _context, actor) =>
  ok(await currentSession(actor, parseId(new URL(request.url).searchParams.get("counterId") ?? "", "Counter"))),
);

/** POST { counterId, openingCash, openingNote }: open the counter with a cash float. */
export const POST = apiHandler("sales:write", async (request, _context, actor) =>
  ok(await openSession(actor, await request.json().catch(() => ({})), request.headers.get(DEVICE_HEADER)), 201),
);
