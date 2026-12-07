import { attendanceDayWise } from "@/features/rtm/server/attendance.service";
import { get } from "@/features/rtm/server/routes";

/** Attendance (Day Wise): ?date&nodeId&srId. */
export const GET = get((actor, q) => attendanceDayWise(actor, q));
