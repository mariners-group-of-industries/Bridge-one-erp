import { deleteEmployee } from "@/features/configuration/entity-master-data/employee/server/employee-delete.service";
import { apiHandler, noContent, parseId } from "@/lib/api/handler";

type Ctx = { params: Promise<{ id: string }> };

export const DELETE = apiHandler("employees:read", async (_req, ctx: Ctx, actor) => {
  const { id } = await ctx.params;
  await deleteEmployee(parseId(id, "Employee"), actor);
  return noContent();
});
