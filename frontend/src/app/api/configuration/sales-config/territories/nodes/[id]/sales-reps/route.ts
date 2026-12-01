import { linkSalesRepSchema } from "@/features/configuration/sales-config/territory/schemas/territory.schema";
import { linkSalesRep, nodeSalesReps } from "@/features/configuration/sales-config/territory/server/territory.service";
import { apiHandler, ok, parseId, parseJson } from "@/lib/api/handler";

type Context = { params: Promise<{ id: string }> };

export const GET = apiHandler("configuration:read", async (_request, context: Context, actor) => {
  return ok(await nodeSalesReps(actor, parseId((await context.params).id, "Node")));
});

export const POST = apiHandler("configuration:write", async (request, context: Context, actor) => {
  const id = parseId((await context.params).id, "Node");
  return ok(await linkSalesRep(actor, id, await parseJson(request, linkSalesRepSchema)));
});
