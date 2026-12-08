import { getCollection, updateAdvance } from "@/features/sales/collections/services/collection.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

type Context = { params: Promise<{ collectionId: string }> };

export const GET = apiHandler<Context>("sales:read", async (_request, context, actor) =>
  ok(await getCollection(actor, parseId((await context.params).collectionId, "Collection"))),
);

/** PATCH body: the advance's fields + version. Only by its creator, before anyone approves it. */
export const PATCH = apiHandler<Context>("sales:write", async (request, context, actor) =>
  ok(await updateAdvance(actor, parseId((await context.params).collectionId, "Collection"), await request.json().catch(() => null))),
);

