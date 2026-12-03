import { deletedSaleDetail } from "@/features/pos/server/pos-history.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

/** GET: the voided sale behind a delete-history entry. */
export const GET = apiHandler<{ params: Promise<{ saleId: string }> }>("sales:read", async (_request, { params }, actor) =>
  ok(await deletedSaleDetail(actor, parseId((await params).saleId, "Sale"))),
);
