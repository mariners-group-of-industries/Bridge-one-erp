import { listPosWastage, recordPosWastage } from "@/features/pos/server/pos-inventory-smart.service";
import { apiHandler, ok } from "@/lib/api/handler";

export const GET = apiHandler("sales:read", async (request, _context, actor) => {
  const businessUnitId = new URL(request.url).searchParams.get("businessUnitId");
  return ok(await listPosWastage(actor, businessUnitId));
});

export const POST = apiHandler("sales:write", async (request, _context, actor) => {
  return ok(await recordPosWastage(actor, await request.json().catch(() => ({}))), 201);
});
