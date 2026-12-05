import { apiHandler, ok, parseId } from "@/lib/api/handler";
import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { tableExport } from "@/features/sales/lib/table-export";
import { unitIds, withOffice } from "./common";

/**
 * Route handlers for RTM pages. Each page has its own API path
 * (/api/rtm/<page>/…), so the page's permissions apply to it.
 */
type Query = Record<string, string | undefined>;
type IdContext = { params: Promise<{ id: string }> };

const query = (request: Request): Query => Object.fromEntries([...new URL(request.url).searchParams].map(([k, v]) => [k, v || undefined]));
const body = (request: Request) => request.json().catch(() => ({}));

/** The RTM Office filter (?officeId): must be an office in one of the actor's business units. */
async function checkedOffice(actor: Actor, officeId: string | undefined) {
  if (!officeId) return undefined;
  const id = parseId(officeId, "Office");
  const office = await db().office.findFirst({ where: { id, businessUnitId: { in: await unitIds(actor) } }, select: { id: true, businessUnitId: true } });
  if (!office) throw badRequest("Select an office you have access to.");
  return { officeId: office.id, businessUnitId: office.businessUnitId };
}

/** A read: runs with the request's Office filter applied (see `withOffice` in common.ts). */
export const get = (fn: (actor: Actor, q: Query) => Promise<unknown>) =>
  apiHandler("sales:read", async (request, _c, actor) => {
    const q = query(request);
    const officeId = await checkedOffice(actor, q.officeId);
    return ok(await withOffice(officeId, () => fn(actor, q)));
  });

export const write = (fn: (actor: Actor, body: unknown) => Promise<unknown>, status = 200) =>
  apiHandler("sales:write", async (request, _c, actor) => ok((await fn(actor, await body(request))) ?? null, status));

/** A read of one record (`/[id]`). */
export const getId = (fn: (actor: Actor, id: string) => Promise<unknown>) =>
  apiHandler<IdContext>("sales:read", async (_request, { params }, actor) => ok(await fn(actor, parseId((await params).id, "Record"))));

export const writeId = (fn: (actor: Actor, id: string, body: unknown) => Promise<unknown>) =>
  apiHandler<IdContext>("sales:write", async (request, { params }, actor) => ok((await fn(actor, parseId((await params).id, "Record"), await body(request))) ?? null));

/** Excel export of a list as the page shows it (the page's Export permission, see api-rules.ts). */
export const exportTableRoute = () =>
  apiHandler("sales:read", async (request) => {
    const { bytes, contentType, fileName } = await tableExport(await request.json().catch(() => null));
    return new Response(Buffer.from(bytes), { headers: { "Content-Type": contentType, "Content-Disposition": `attachment; filename="${fileName}"` } });
  });

export const removeId = (fn: (actor: Actor, id: string) => Promise<unknown>) =>
  apiHandler<IdContext>("sales:write", async (_request, { params }, actor) => ok((await fn(actor, parseId((await params).id, "Record"))) ?? null));
