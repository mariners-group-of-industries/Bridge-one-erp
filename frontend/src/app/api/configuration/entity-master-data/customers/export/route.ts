import { customerFilterSchema } from "@/features/configuration/entity-master-data/customer/schemas/customer.schema";
import { exportCustomers } from "@/features/configuration/entity-master-data/customer/server/customer-excel";
import { apiHandler } from "@/lib/api/handler";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** GET (same filters as the list): every matching customer as Excel. */
export const GET = apiHandler("configuration:read", async (request, _context, actor) => {
  const filters = customerFilterSchema.parse(Object.fromEntries(new URL(request.url).searchParams));
  const bytes = await exportCustomers(actor, filters);
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(new Blob([new Uint8Array(bytes)], { type: XLSX }), {
    headers: { "Content-Type": XLSX, "Content-Disposition": `attachment; filename="customers-${stamp}.xlsx"`, "Cache-Control": "no-store" },
  });
});
