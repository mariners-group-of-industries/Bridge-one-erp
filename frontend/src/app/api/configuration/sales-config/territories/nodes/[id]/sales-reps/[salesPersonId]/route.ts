import { unlinkSalesRep } from "@/features/configuration/sales-config/territory/server/territory.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

type Context = { params: Promise<{ id: string; salesPersonId: string }> };

export const DELETE = apiHandler("configuration:write", async (_request, context: Context, actor) => {
  const params = await context.params;
  return ok(await unlinkSalesRep(actor, parseId(params.id, "Node"), parseId(params.salesPersonId, "Sales representative")));
});
