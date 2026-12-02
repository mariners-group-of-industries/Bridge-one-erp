import { badRequest, notFound } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { db } from "@/lib/prisma/client";
import { assertOfficeAccess, assetAccess } from "@/features/assets/server/scope";

export const GET = apiHandler("purchase:read", async (_request, _context, actor) => {
  const access = await assetAccess(actor);
  const unitIds = access.unitIds;
  const prisma = db();
  const [list, offices] = await Promise.all([
    prisma.assetLocation.findMany({
      where: { ...access.direct },
      include: { _count: { select: { assets: true } } },
      orderBy: { name: "asc" },
    }),
    prisma.office.findMany({
      where: { businessUnitId: { in: unitIds } },
      select: { id: true, name: true },
    }),
  ]);
  const officeMap = new Map(offices.map((o) => [o.id, o.name]));
  return ok(
    list.map((l) => ({
      id: l.id,
      businessUnitId: l.businessUnitId,
      officeId: l.officeId,
      officeName: l.officeId ? officeMap.get(l.officeId) ?? null : null,
      code: l.code,
      name: l.name,
      building: l.building,
      floor: l.floor,
      room: l.room,
      isActive: l.isActive,
      assetCount: l._count.assets,
    }))
  );
});

export const POST = apiHandler("purchase:write", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const unitIds = access.unitIds;
  if (!unitIds.length) throw badRequest("No business unit assigned.");
  const body = (await request.json()) as Record<string, unknown>;
  const code = String(body.code ?? "").trim().toUpperCase();
  const name = String(body.name ?? "").trim();
  if (!code || !name) throw badRequest("Location code and name are required.");

  const prisma = db();
  assertOfficeAccess(access, typeof body.officeId === "string" && body.officeId ? body.officeId : null);
  const created = await prisma.assetLocation.create({
    data: {
      businessUnitId: unitIds[0],
      officeId: typeof body.officeId === "string" && body.officeId ? body.officeId : null,
      code,
      name,
      building: typeof body.building === "string" && body.building.trim() ? body.building.trim() : null,
      floor: typeof body.floor === "string" && body.floor.trim() ? body.floor.trim() : null,
      room: typeof body.room === "string" && body.room.trim() ? body.room.trim() : null,
    },
  });
  return ok({ ...created, assetCount: 0 });
});

export const PATCH = apiHandler("purchase:write", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const body = (await request.json()) as Record<string, unknown>;
  const id = String(body.id ?? "");
  if (!id) throw badRequest("Location id is required.");

  const prisma = db();
  const existing = await prisma.assetLocation.findFirst({ where: { id, ...access.direct } });
  if (!existing) throw notFound("Location not found.");

  const updated = await prisma.assetLocation.update({
    where: { id },
    data: {
      ...(typeof body.name === "string" ? { name: body.name.trim() } : {}),
      ...(typeof body.building === "string" ? { building: body.building.trim() || null } : {}),
      ...(typeof body.floor === "string" ? { floor: body.floor.trim() || null } : {}),
      ...(typeof body.room === "string" ? { room: body.room.trim() || null } : {}),
      ...(typeof body.isActive === "boolean" ? { isActive: body.isActive } : {}),
    },
  });
  return ok(updated);
});

export const DELETE = apiHandler("purchase:write", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const id = new URL(request.url).searchParams.get("id") || "";
  if (!id) throw badRequest("Location id is required.");

  const prisma = db();
  const existing = await prisma.assetLocation.findFirst({ where: { id, ...access.direct } });
  if (!existing) throw notFound("Location not found.");
  const inUse = await prisma.asset.count({ where: { locationId: id } });
  if (inUse) throw badRequest(`${inUse} asset(s) are at this location. Move them first, or mark the location inactive.`);

  await prisma.assetLocation.delete({ where: { id } });
  return ok({ deleted: true });
});
