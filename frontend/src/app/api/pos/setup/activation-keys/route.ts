import { createActivationKey, listActivationKeys } from "@/features/pos/server/pos-devices.service";
import { apiHandler, ok } from "@/lib/api/handler";

const unitOf = (request: Request) => new URL(request.url).searchParams.get("businessUnitId");

/** GET: the business unit's activation keys. POST: make a key ({ expiresAt, maxActivations }); the key is shown once. */
export const GET = apiHandler("sales:read", async (request, _context, actor) => ok(await listActivationKeys(actor, unitOf(request))));
export const POST = apiHandler("sales:write", async (request, _context, actor) =>
  ok(await createActivationKey(actor, unitOf(request), await request.json().catch(() => ({}))), 201),
);
