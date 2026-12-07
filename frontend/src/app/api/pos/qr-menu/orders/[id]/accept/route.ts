import { acceptGuestOrder } from "@/features/pos/server/pos-qr.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

type Ctx = { params: Promise<{ id: string }> };

/** POST: accept a guest order; its items join the table's running order and go to the kitchen (a till prints the token). */
export const POST = apiHandler<Ctx>("sales:write", async (_request, { params }, actor) => ok(await acceptGuestOrder(actor, parseId((await params).id, "Guest order"))));
