import { apiHandler, ok } from "@/lib/api/handler";
import { expireStaleNotifications } from "@/features/configuration/gateways/attendance-notifications/server/attendance-notification.service";

export const POST = apiHandler("configuration:write", async () => ok({ expired: await expireStaleNotifications() }));
