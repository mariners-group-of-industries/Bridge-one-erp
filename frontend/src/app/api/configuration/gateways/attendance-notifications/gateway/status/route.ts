import { apiHandler, ok } from "@/lib/api/handler";
import { getGatewayHealth } from "@/features/configuration/gateways/attendance-notifications/server/whatsapp-gateway.client";

export const GET = apiHandler("configuration:read", async () => ok(await getGatewayHealth(true)));
