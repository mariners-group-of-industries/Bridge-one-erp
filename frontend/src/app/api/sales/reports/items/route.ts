import { reportItems } from "@/features/sales/reports/services/report-items.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** GET /api/sales/reports/items: active items of the user's units (Sales Analytics "Select Item"). */
export const GET = apiHandler("sales:read", async (_request, _context, actor) => ok(await reportItems(actor)));
