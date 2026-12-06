import { listTargetSetups, removeTargets, saveTargets } from "@/features/rtm/server/target-setup.service";
import { get, write } from "@/features/rtm/server/routes";
import { apiHandler, ok } from "@/lib/api/handler";

/** Configuration › Target Setup: saved targets (?basedOn, ?month); PUT saves a form; DELETE (?basedOn, targetType, month, assigneeId) removes one. */
export const GET = get((actor, q) => listTargetSetups(actor, q));
export const PUT = write((actor, body) => saveTargets(actor, body));
export const DELETE = apiHandler("sales:write", async (request, _context, actor) => ok(await removeTargets(actor, Object.fromEntries(new URL(request.url).searchParams))));
