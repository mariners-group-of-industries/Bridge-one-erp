import { apiHandler, ok, parseId } from "@/lib/api/handler";
import { retryOutboxSchema } from "@/features/configuration/gateways/attendance-notifications/schemas/attendance-notification.schema";
import { retryNotificationOutboxItem } from "@/features/configuration/gateways/attendance-notifications/server/attendance-notification.service";

type Context = { params: Promise<{ id: string }> };

export const POST = apiHandler("configuration:write", async (request, context: Context) => {
  const raw = await request.json().catch(() => ({}));
  const parsed = retryOutboxSchema.safeParse(raw);
  const force = parsed.success ? Boolean(parsed.data.force) : false;
  return ok(await retryNotificationOutboxItem(parseId((await context.params).id, "Outbox item"), { force }));
});
