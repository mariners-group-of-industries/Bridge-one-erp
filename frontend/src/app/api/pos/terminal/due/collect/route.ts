import { DEVICE_HEADER } from "@/features/pos/server/pos-devices.service";
import { collectCustomerDue } from "@/features/pos/server/pos-orders.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** POST { counterId, customerMobile, customerName?, amount, method, note? }: collects an outstanding customer Due balance. */
export const POST = apiHandler("sales:write", async (request, _context, actor) =>
  ok(await collectCustomerDue(actor, await request.json().catch(() => ({})), request.headers.get(DEVICE_HEADER)), 201),
);
