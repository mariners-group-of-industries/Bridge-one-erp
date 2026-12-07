import { qrLinks } from "@/features/pos/server/pos-qr.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** POST { counterId }: a QR link for every table of the counter (nothing is saved). */
export const POST = apiHandler("sales:write", async (request, _context, actor) => ok(await qrLinks(actor, await request.json().catch(() => ({})))));
