import { createOrder, listOrders } from "@/features/pos/server/pos-orders.service";
import { DEVICE_HEADER } from "@/features/pos/server/pos-devices.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** GET ?counterId[&status=OPEN,HELD][&from=YYYY-MM-DD]: orders (running and held by default). */
export const GET = apiHandler("sales:read", async (request, _context, actor) => {
  const q = new URL(request.url).searchParams;
  const statuses = (q.get("status") ?? "OPEN,HELD,BILLING").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
  return ok(await listOrders(actor, { counterId: q.get("counterId") || undefined, statuses, from: q.get("from") || undefined }));
});

/** POST: new Pay Later / held order; `sendToKitchen` prints a KOT for its lines. */
export const POST = apiHandler("sales:write", async (request, _context, actor) =>
  ok(await createOrder(actor, await request.json().catch(() => ({})), request.headers.get(DEVICE_HEADER)), 201),
);
