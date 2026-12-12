import { z } from "zod";
import { nextEmployeeCode } from "@/features/configuration/entity-master-data/employee/server/employee.service";
import { apiHandler, ok } from "@/lib/api/handler";

const querySchema = z.object({ officeId: z.string().uuid() });

/** The suggested Employee ID for a new joiner in the chosen office. */
export const GET = apiHandler("employees:read", async (request, _context, actor) => {
  const { officeId } = querySchema.parse(Object.fromEntries(new URL(request.url).searchParams));
  return ok(await nextEmployeeCode(actor, officeId));
});
