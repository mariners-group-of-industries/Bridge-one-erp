import { importDefaultLeaveTypes } from "@/features/hrm/governance/server/policy-records.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** Saves the built-in leave types as Leave records (skips existing ones). */
export const POST = apiHandler("employees:read", async (_request, _context, actor) => ok(await importDefaultLeaveTypes(actor)));
