import { z } from "zod";
import { setEmployeeActive } from "@/features/configuration/entity-master-data/employee/server/employee-delete.service";
import { apiHandler, ok, parseId, parseJson } from "@/lib/api/handler";

type Ctx = { params: Promise<{ id: string }> };

const statusSchema = z.object({ isActive: z.boolean() });

export const POST = apiHandler("employees:read", async (req, ctx: Ctx, actor) => {
  const { id } = await ctx.params;
  const { isActive } = await parseJson(req, statusSchema);
  return ok(await setEmployeeActive(parseId(id, "Employee"), actor, isActive));
});
