import {
  createPaymentIntent,
  listPaymentIntents,
  updatePaymentIntentStatus,
} from "@/features/pos/server/pos-payment-gateway.service";
import { apiHandler, ok } from "@/lib/api/handler";

export const GET = apiHandler("sales:read", async (request, _context, actor) => {
  const businessUnitId = new URL(request.url).searchParams.get("businessUnitId");
  return ok(await listPaymentIntents(actor, businessUnitId));
});

export const POST = apiHandler("sales:write", async (request, _context, actor) => {
  return ok(await createPaymentIntent(actor, await request.json().catch(() => ({}))), 201);
});

export const PATCH = apiHandler("sales:write", async (request, _context, actor) => {
  return ok(await updatePaymentIntentStatus(actor, await request.json().catch(() => ({}))));
});
