import { deleteManualAttendance } from "@/features/rtm/server/attendance.service";
import { removeId } from "@/features/rtm/server/routes";

/** Removes a manual entry that is not approved. */
export const DELETE = removeId((actor, id) => deleteManualAttendance(actor, id));
