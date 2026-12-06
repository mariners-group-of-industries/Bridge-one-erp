import { calendarDays } from "@/features/rtm/server/calendar-setup.service";
import { get } from "@/features/rtm/server/routes";

/** Configuration › Calendar Setup: every day of a branch's month (?businessUnitId, month), as saved or a Working Day. */
export const GET = get((actor, q) => calendarDays(actor, q));
