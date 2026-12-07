import { declineGuestOrder } from "@/features/pos/server/pos-qr.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

type Ctx = { params: Promise<{ id: string }> };

/** POST { reason }: decline a guest order; the guest's phone shows the reason. */
export const POST = apiHandler<Ctx>("sales:write", async (request, { params }, actor) =>
  ok(await declineGuestOrder(actor, parseId((await params).id, "Guest order"), await request.json().catch(() => ({})))),
);
