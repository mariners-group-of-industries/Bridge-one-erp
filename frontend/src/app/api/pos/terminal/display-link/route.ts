import { createDisplayLink } from "@/features/pos/server/pos-display.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** POST { counterId, includeDineIn }: a signed link for the counter's customer display (TV / second monitor). */
export const POST = apiHandler("sales:write", async (request, _context, actor) =>
  ok(await createDisplayLink(actor, await request.json().catch(() => ({}))), 201),
);
