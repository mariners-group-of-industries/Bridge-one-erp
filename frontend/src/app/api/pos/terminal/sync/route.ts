import { DEVICE_HEADER } from "@/features/pos/server/pos-devices.service";
import { syncOfflineSales } from "@/features/pos/server/pos-offline.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** POST { counterId, sales[] }: bills the desktop till made offline; one result per bill. */
export const POST = apiHandler("sales:write", async (request, _context, actor) =>
  ok(await syncOfflineSales(actor, await request.json().catch(() => ({})), request.headers.get(DEVICE_HEADER))),
);
