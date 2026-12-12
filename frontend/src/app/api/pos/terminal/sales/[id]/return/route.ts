import { DEVICE_HEADER } from "@/features/pos/server/pos-devices.service";
import { createSaleReturn, saleReturnable } from "@/features/pos/server/pos-returns.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

/** GET: what of the bill can still come back, and its credit notes. */
export const GET = apiHandler<{ params: Promise<{ id: string }> }>("sales:read", async (_request, { params }, actor) =>
  ok(await saleReturnable(actor, parseId((await params).id, "Sale"))),
);

/** POST { counterId, reason, refundMethod, lines[{ lineId, qty, restock }], managerPin }: part return (credit note). */
export const POST = apiHandler<{ params: Promise<{ id: string }> }>("sales:write", async (request, { params }, actor) =>
  ok(
    await createSaleReturn(
      actor,
      parseId((await params).id, "Sale"),
      await request.json().catch(() => ({})),
      request.headers.get(DEVICE_HEADER),
    ),
  ),
);
