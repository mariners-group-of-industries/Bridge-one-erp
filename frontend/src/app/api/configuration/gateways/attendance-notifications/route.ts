import { apiHandler, ok, parseJson } from "@/lib/api/handler";
import { notificationSettingSchema } from "@/features/configuration/gateways/attendance-notifications/schemas/attendance-notification.schema";
import {
  getNotificationDashboard,
  saveNotificationSettings,
} from "@/features/configuration/gateways/attendance-notifications/server/attendance-notification.service";

export const GET = apiHandler("configuration:read", async (request) => {
  const sp = new URL(request.url).searchParams;
  const pick = (k: string) => {
    const v = sp.get(k)?.trim();
    return v ? v : undefined;
  };
  return ok(
    await getNotificationDashboard({
      dateFrom: pick("dateFrom"),
      dateTo: pick("dateTo"),
      officeId: pick("officeId"),
      department: pick("department"),
      status: pick("status") as never,
      eventType: pick("eventType") as never,
      search: pick("search"),
      page: sp.get("page") ? Number(sp.get("page")) : undefined,
      pageSize: sp.get("pageSize") ? Number(sp.get("pageSize")) : undefined,
    }),
  );
});

export const PUT = apiHandler("configuration:write", async (request, _context, actor) =>
  ok(await saveNotificationSettings(actor, await parseJson(request, notificationSettingSchema))),
);
