import { adjustmentTemplate } from "@/features/rtm/server/stock.service";
import { apiHandler } from "@/lib/api/handler";

const sheet = (bytes: Uint8Array) =>
  new Response(Buffer.from(bytes), {
    headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": 'attachment; filename="stock-count.xlsx"' },
  });

/** POST { distributorIds, categoryId, itemsToCount, search }: the Bulk Adjustment sheet, one row per distributor and item with its current stock. */
export const POST = apiHandler("sales:write", async (request, _c, actor) => sheet(await adjustmentTemplate(actor, await request.json().catch(() => ({})))));
