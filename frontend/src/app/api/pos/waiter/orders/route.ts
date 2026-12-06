import { waiterOpenTable } from "@/features/pos/server/pos-waiter.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** POST: seat a table and send its first round to the kitchen. */
export const POST = apiHandler("sales:write", async (request, _context, actor) => ok(await waiterOpenTable(actor, await request.json().catch(() => ({}))), 201));
