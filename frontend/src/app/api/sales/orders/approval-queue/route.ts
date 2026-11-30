import { listApprovalQueue } from "@/features/sales/orders/services/order.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** GET /api/sales/orders/approval-queue?today[&from&to]: orders waiting for approval (Multilayer Approval › Sales Order). */
export const GET = apiHandler("sales:read", async (request, _context, actor) =>
  ok(await listApprovalQueue(actor, Object.fromEntries(new URL(request.url).searchParams))),
);
