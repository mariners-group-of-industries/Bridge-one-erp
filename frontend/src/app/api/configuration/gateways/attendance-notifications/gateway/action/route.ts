import { apiHandler, ok, parseJson } from "@/lib/api/handler";
import { gatewayActionSchema } from "@/features/configuration/gateways/attendance-notifications/schemas/attendance-notification.schema";
import { performGatewayAction } from "@/features/configuration/gateways/attendance-notifications/server/whatsapp-gateway.client";
import { processPendingAttendanceNotificationsDetailed } from "@/features/configuration/gateways/attendance-notifications/server/attendance-notification.service";

export const POST = apiHandler("configuration:write", async (request) => {
  const { action } = await parseJson(request, gatewayActionSchema);
  const result = await performGatewayAction(action);
  if ((action === "connect" || action === "reconnect") && result.health.connected) {
    void processPendingAttendanceNotificationsDetailed(25).catch(() => {});
  }
  return ok(result);
});
