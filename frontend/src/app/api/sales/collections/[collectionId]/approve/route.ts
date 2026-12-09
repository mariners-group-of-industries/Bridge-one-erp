import { approveAdvance } from "@/features/sales/collections/services/collection.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

/** POST body: { version, remarks? }. Approves a pending advance at its current stage; the last stage credits the customer's ledger. */
export const POST = apiHandler<{ params: Promise<{ collectionId: string }> }>("sales:write", async (request, context, actor) =>
  ok(await approveAdvance(actor, parseId((await context.params).collectionId, "Collection"), await request.json().catch(() => null))),
);
