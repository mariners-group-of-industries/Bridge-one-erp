import { openingStockTemplate } from "@/features/rtm/server/opening-stock.service";
import { apiHandler } from "@/lib/api/handler";

/** POST { distributorIds, categoryId, itemId }: the Opening Stock sheet, one row per distributor and item; fill Quantity and upload it back. */
export const POST = apiHandler("sales:write", async (request, _c, actor) =>
  new Response(Buffer.from(await openingStockTemplate(actor, await request.json().catch(() => ({})))), {
    headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": 'attachment; filename="opening-stock.xlsx"' },
  }),
);
