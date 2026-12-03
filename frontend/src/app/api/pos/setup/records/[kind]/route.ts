import { listSetupRecords, parseKind, replaceSetupRecords } from "@/features/pos/server/pos-setup.service";
import { apiHandler, ok } from "@/lib/api/handler";

type Ctx = { params: Promise<{ kind: string }> };
const unitOf = (request: Request) => new URL(request.url).searchParams.get("businessUnitId");

/** GET: one setup list of a business unit. PUT: save the whole list ({ items }). */
export const GET = apiHandler<Ctx>("sales:read", async (request, { params }, actor) =>
  ok(await listSetupRecords(actor, parseKind((await params).kind), unitOf(request))),
);
export const PUT = apiHandler<Ctx>("sales:write", async (request, { params }, actor) =>
  ok(await replaceSetupRecords(actor, parseKind((await params).kind), await request.json().catch(() => null), unitOf(request))),
);
