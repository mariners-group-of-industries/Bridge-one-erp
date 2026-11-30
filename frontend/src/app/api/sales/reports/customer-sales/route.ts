import { customerSalesReport } from "@/features/sales/reports/services/customer-sales.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** GET /api/sales/reports/customer-sales?from&to[&officeId&zoneId&customerGroupId&territoryId&routeId&customerId&groupWise&netWeight]: Customer Sales (Details). */
export const GET = apiHandler("sales:read", async (request, _context, actor) =>
  ok(await customerSalesReport(actor, Object.fromEntries(new URL(request.url).searchParams))),
);
