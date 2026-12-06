import { waiterServeTicket } from "@/features/pos/server/pos-waiter.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

type Ctx = { params: Promise<{ id: string }> };

/** POST: a ready kitchen token was carried to the table. */
export const POST = apiHandler<Ctx>("sales:write", async (_request, { params }, actor) => ok(await waiterServeTicket(actor, parseId((await params).id, "Kitchen ticket"))));
