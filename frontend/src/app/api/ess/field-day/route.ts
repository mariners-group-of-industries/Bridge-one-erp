import { myFieldDay, recordMyFieldVisit } from "@/features/rtm/server/field-day.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** My Field Day: today's check-in, visits and check-out of the signed-in employee. */
export const GET = apiHandler("employees:read", async (_request, _context, actor) => ok(await myFieldDay(actor)));

/** Records the employee's own Check In / Outlet Visit / Check Out at the phone's position. */
export const POST = apiHandler("employees:read", async (request, _context, actor) => ok(await recordMyFieldVisit(actor, await request.json().catch(() => ({}))), 201));
