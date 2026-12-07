import { decideManualAttendance } from "@/features/rtm/server/attendance.service";
import { writeId } from "@/features/rtm/server/routes";

export const POST = writeId((actor, id, body) => decideManualAttendance(actor, id, "approve", body));
