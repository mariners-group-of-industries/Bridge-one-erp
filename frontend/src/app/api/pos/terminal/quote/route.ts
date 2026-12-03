import { quoteSale } from "@/features/pos/server/pos.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** POST: price a cart (item prices, offers, VAT, voucher, points) without selling it. */
export const POST = apiHandler("sales:read", async (request, _context, actor) => ok(await quoteSale(actor, await request.json().catch(() => ({})))));
