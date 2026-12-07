import { createAttendanceConfig, listAttendanceConfigs } from "@/features/rtm/server/attendance-config.service";
import { get, write } from "@/features/rtm/server/routes";

/** Configuration › SR Attendance Config: the attendance configs of a business unit (?businessUnitId). */
export const GET = get((actor, q) => listAttendanceConfigs(actor, q.businessUnitId));
export const POST = write((actor, body) => createAttendanceConfig(actor, body), 201);
