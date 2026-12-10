import { saveManualAttendance } from "@/features/rtm/server/attendance.service";
import { write } from "@/features/rtm/server/routes";

/** A manual check-in / check-out for an employee's day. */
export const POST = write((actor, body) => saveManualAttendance(actor, body), 201);
