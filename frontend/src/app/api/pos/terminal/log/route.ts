import { logTerminalActivity } from "@/features/pos/server/pos-activity.service";
import { apiHandler, noContent } from "@/lib/api/handler";

/** POST: record a terminal event (item deleted, sales page cleared …) for the Data Log report. */
export const POST = apiHandler("sales:write", async (request, _context, actor) => {
  await logTerminalActivity(actor, await request.json().catch(() => ({})));
  return noContent();
});
