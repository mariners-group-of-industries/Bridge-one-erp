import { waiterCounters } from "@/features/pos/server/pos-waiter.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** GET: the active counters a waiter can take orders for. */
export const GET = apiHandler("sales:read", async (_request, _context, actor) => ok(await waiterCounters(actor)));
