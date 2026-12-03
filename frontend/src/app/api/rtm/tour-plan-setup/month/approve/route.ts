import { reviewTourPlanMonth } from "@/features/rtm/server/field.service";
import { write } from "@/features/rtm/server/routes";

/** Approve every pending day of an employee's month ({ employeeId, year, month }). */
export const POST = write((actor, body) => reviewTourPlanMonth(actor, body, "approve"));
