import { counterTables } from "@/features/pos/server/pos.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

/** GET ?counterId: the tables the counter serves (POS Setup › Floor & Table). */
export const GET = apiHandler("sales:read", async (request, _context, actor) =>
  ok(await counterTables(actor, parseId(new URL(request.url).searchParams.get("counterId") ?? "", "Counter"))),
);
