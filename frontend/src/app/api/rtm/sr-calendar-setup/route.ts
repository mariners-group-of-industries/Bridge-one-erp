import { getCalendar, getCalendarRange, getWeeklyRoutes, saveCalendar, saveWeeklyRoutes } from "@/features/rtm/server/field.service";
import { get, write } from "@/features/rtm/server/routes";

/**
 * GET ?employeeId&from&to: an SR's days From – To (?month for a whole month);
 * ?employeeId&weekly=1: their weekly routes (Is Repeated).
 * POST creates dates and PUT edits an existing calendar; { employeeId, routes } saves the weekly routes.
 */
export const GET = get((actor, q) =>
  q.weekly ? getWeeklyRoutes(actor, q.employeeId ?? "") : q.month ? getCalendar(actor, q.employeeId ?? "", q.month) : getCalendarRange(actor, q.employeeId ?? "", q.from ?? "", q.to ?? ""),
);
const save = (mode: "create" | "edit") => write((actor, body) =>
  (body as { routes?: unknown })?.routes ? saveWeeklyRoutes(actor, body, undefined, mode) : saveCalendar(actor, body, mode),
);

export const POST = save("create");
export const PUT = save("edit");
