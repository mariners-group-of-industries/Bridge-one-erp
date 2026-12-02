import { listCalendars } from "@/features/rtm/server/field.service";
import { get } from "@/features/rtm/server/routes";

/** ?basePointId&employeeId&status: SRs with a saved calendar (SR Calendar Setup list). */
export const GET = get((actor, q) => listCalendars(actor, q));
