import { salesAreaTree } from "@/features/sales/reports/services/customer-sales.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** GET: the Sales Setup territory tree (National › Division › Base …) for the report's area filters. */
export const GET = apiHandler("sales:read", async (_request, _context, actor) => ok(await salesAreaTree(actor)));
