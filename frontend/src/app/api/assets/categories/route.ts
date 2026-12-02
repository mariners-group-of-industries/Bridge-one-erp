import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { badRequest, notFound } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { db } from "@/lib/prisma/client";
import { nonNegative, percent } from "@/features/assets/server/validate";

export const GET = apiHandler("purchase:read", async (_request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  const prisma = db();
  const list = await prisma.assetCategory.findMany({
    where: { businessUnitId: { in: unitIds } },
    include: { _count: { select: { assets: true } } },
    orderBy: { name: "asc" },
  });
  return ok(
    list.map((c) => ({
      id: c.id,
      businessUnitId: c.businessUnitId,
      code: c.code,
      name: c.name,
      depreciationMethod: c.depreciationMethod,
      usefulLifeYears: c.usefulLifeYears,
      depreciationRate: Number(c.depreciationRate),
      salvagePercent: Number(c.salvagePercent),
      description: c.description,
      isActive: c.isActive,
      assetCount: c._count.assets,
    }))
  );
});

export const POST = apiHandler("purchase:write", async (request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  if (!unitIds.length) throw badRequest("No business unit assigned.");
  const body = (await request.json()) as Record<string, unknown>;
  const code = String(body.code ?? "").trim().toUpperCase();
  const name = String(body.name ?? "").trim();
  if (!code || !name) throw badRequest("Category code and name are required.");
  const usefulLifeYears = nonNegative(body.usefulLifeYears, "Useful life", 5);
  if (!Number.isInteger(usefulLifeYears) || usefulLifeYears < 1) throw badRequest("Useful life must be a whole number of at least 1 year.");

  const prisma = db();
  const created = await prisma.assetCategory.create({
    data: {
      businessUnitId: unitIds[0],
      code,
      name,
      depreciationMethod: String(body.depreciationMethod ?? "STRAIGHT_LINE"),
      usefulLifeYears,
      depreciationRate: percent(body.depreciationRate, "Depreciation rate", 20),
      salvagePercent: percent(body.salvagePercent, "Salvage value", 0),
      description: typeof body.description === "string" && body.description.trim() ? body.description.trim() : null,
    },
  });
  return ok({
    ...created,
    depreciationRate: Number(created.depreciationRate),
    salvagePercent: Number(created.salvagePercent),
    assetCount: 0,
  });
});

/** Useful life in whole years, at least 1. */
function wholeYears(value: unknown): number {
  const n = nonNegative(value, "Useful life", 0);
  if (!Number.isInteger(n) || n < 1) throw badRequest("Useful life must be a whole number of at least 1 year.");
  return n;
}

export const PATCH = apiHandler("purchase:write", async (request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  const body = (await request.json()) as Record<string, unknown>;
  const id = String(body.id ?? "");
  if (!id) throw badRequest("Category id is required.");

  const prisma = db();
  const existing = await prisma.assetCategory.findFirst({ where: { id, businessUnitId: { in: unitIds } } });
  if (!existing) throw notFound("Category not found.");

  const updated = await prisma.assetCategory.update({
    where: { id },
    data: {
      ...(typeof body.name === "string" ? { name: body.name.trim() } : {}),
      ...(typeof body.depreciationMethod === "string" ? { depreciationMethod: body.depreciationMethod } : {}),
      ...(body.usefulLifeYears !== undefined ? { usefulLifeYears: wholeYears(body.usefulLifeYears) } : {}),
      ...(body.depreciationRate !== undefined ? { depreciationRate: percent(body.depreciationRate, "Depreciation rate") } : {}),
      ...(body.salvagePercent !== undefined ? { salvagePercent: percent(body.salvagePercent, "Salvage value") } : {}),
      ...(typeof body.isActive === "boolean" ? { isActive: body.isActive } : {}),
    },
  });
  return ok({
    ...updated,
    depreciationRate: Number(updated.depreciationRate),
    salvagePercent: Number(updated.salvagePercent),
  });
});

export const DELETE = apiHandler("purchase:write", async (request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  const id = new URL(request.url).searchParams.get("id") || "";
  if (!id) throw badRequest("Category id is required.");

  const prisma = db();
  const existing = await prisma.assetCategory.findFirst({
    where: { id, businessUnitId: { in: unitIds } },
    include: { _count: { select: { assets: true } } },
  });
  if (!existing) throw notFound("Category not found.");
  if (existing._count.assets > 0) throw badRequest("Cannot delete a category that already has registered assets.");

  await prisma.assetCategory.delete({ where: { id } });
  return ok({ deleted: true });
});
