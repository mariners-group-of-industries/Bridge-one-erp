import { rejectAdvance } from "@/features/sales/collections/services/collection.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

/** POST body: { version, reason }. Rejects a pending advance: it is cancelled and never reaches the ledger. */
export const POST = apiHandler<{ params: Promise<{ collectionId: string }> }>("sales:write", async (request, context, actor) =>
  ok(await rejectAdvance(actor, parseId((await context.params).collectionId, "Collection"), await request.json().catch(() => null))),
);
