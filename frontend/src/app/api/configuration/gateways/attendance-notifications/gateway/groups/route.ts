import { apiHandler, ok } from "@/lib/api/handler";
import { listGatewayGroups } from "@/features/configuration/gateways/attendance-notifications/server/whatsapp-gateway.client";

export const GET = apiHandler("configuration:read", async (request) => {
  const refresh = new URL(request.url).searchParams.get("refresh") === "1";
  const groups = await listGatewayGroups(refresh);
  return ok({ groups });
});
