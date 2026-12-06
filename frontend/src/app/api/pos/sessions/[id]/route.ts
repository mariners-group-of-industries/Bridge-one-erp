import { getSession } from "@/features/pos/server/pos-orders.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

export const GET = apiHandler<{ params: Promise<{ id: string }> }>("sales:read", async (_request, { params }, actor) =>
  ok(await getSession(actor, parseId((await params).id, "Session"))),
);
