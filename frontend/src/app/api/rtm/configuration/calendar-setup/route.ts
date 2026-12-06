import { listCalendars, removeCalendar, saveCalendar } from "@/features/rtm/server/calendar-setup.service";
import { get, write } from "@/features/rtm/server/routes";
import { apiHandler, ok } from "@/lib/api/handler";

/** Configuration › Calendar Setup: saved months of a branch (?businessUnitId, year, month); PUT saves a month; DELETE (?businessUnitId, month) removes one. */
export const GET = get((actor, q) => listCalendars(actor, q));
export const PUT = write((actor, body) => saveCalendar(actor, body));
export const DELETE = apiHandler("sales:write", async (request, _context, actor) => ok(await removeCalendar(actor, Object.fromEntries(new URL(request.url).searchParams))));
