import { reportItemDetails } from "@/features/sales/reports/services/report-items.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

/** GET /api/sales/reports/items/:id: the Item Details dialog of Sales Analytics. */
export const GET = apiHandler<{ params: Promise<{ itemId: string }> }>("sales:read", async (_request, context, actor) =>
  ok(await reportItemDetails(actor, parseId((await context.params).itemId, "Item"))),
);
