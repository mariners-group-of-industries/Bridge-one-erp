import { deleteAttendanceConfig, updateAttendanceConfig } from "@/features/rtm/server/attendance-config.service";
import { removeId, writeId } from "@/features/rtm/server/routes";

/** Saves the form, or only { isActive } from the list's switch. */
export const PUT = writeId((actor, id, body) => updateAttendanceConfig(actor, id, body));
export const DELETE = removeId((actor, id) => deleteAttendanceConfig(actor, id));
