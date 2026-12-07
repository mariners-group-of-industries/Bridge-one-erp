import { listGuestOrders } from "@/features/pos/server/pos-qr.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** GET [?counterId]: guest QR orders waiting for staff, oldest first. */
export const GET = apiHandler("sales:read", async (request, _context, actor) =>
  ok(await listGuestOrders(actor, new URL(request.url).searchParams.get("counterId") || undefined)),
);
