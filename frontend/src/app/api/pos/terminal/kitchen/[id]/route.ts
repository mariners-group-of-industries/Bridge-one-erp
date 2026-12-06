import { setTicketStatus } from "@/features/pos/server/pos-orders.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

/** PATCH { status }: move a kitchen ticket (Queued → Preparing → Ready → Served). */
export const PATCH = apiHandler<{ params: Promise<{ id: string }> }>("sales:write", async (request, { params }, actor) =>
  ok(await setTicketStatus(actor, parseId((await params).id, "Kitchen ticket"), await request.json().catch(() => ({})))),
);
