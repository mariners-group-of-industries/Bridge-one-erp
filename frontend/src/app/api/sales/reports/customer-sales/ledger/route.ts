import { customerSalesLedger } from "@/features/sales/reports/services/customer-sales.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** GET /api/sales/reports/customer-sales/ledger?customerId&from&to[&officeId]: the customer's General Ledger for the period. */
export const GET = apiHandler("sales:read", async (request, _context, actor) =>
  ok(await customerSalesLedger(actor, Object.fromEntries(new URL(request.url).searchParams))),
);
