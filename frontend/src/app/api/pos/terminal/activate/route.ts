import { activateDevice } from "@/features/pos/server/pos-devices.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** POST: activate this PC for a Secure counter ({ key, counterId, name }); returns the device token. */
export const POST = apiHandler("sales:write", async (request, _context, actor) => ok(await activateDevice(actor, await request.json().catch(() => ({}))), 201));
