import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { badRequest, notFound } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { db } from "@/lib/prisma/client";
import { assertAssetInService, nonNegative } from "@/features/assets/server/validate";

const toIsoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

function computeNextDue(base: Date, frequency: string, interval = 1): Date {
  const next = new Date(base);
  const step = Math.max(1, interval);
  switch (frequency) {
    case "DAILY": next.setDate(next.getDate() + step); break;
    case "WEEKLY": next.setDate(next.getDate() + 7 * step); break;
    case "QUARTERLY": next.setMonth(next.getMonth() + 3 * step); break;
    case "HALF_YEARLY": next.setMonth(next.getMonth() + 6 * step); break;
    case "YEARLY": next.setFullYear(next.getFullYear() + step); break;
    default: next.setMonth(next.getMonth() + step); break;
  }
  return next;
}

export const GET = apiHandler("purchase:read", async (_request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  const prisma = db();
  const list = await prisma.assetMaintenanceSchedule.findMany({
    where: { businessUnitId: { in: unitIds } },
    orderBy: { nextDueDate: "asc" },
  });
  return ok(
    list.map((s) => ({
      ...s,
      lastServiceDate: toIsoDate(s.lastServiceDate),
      nextDueDate: toIsoDate(s.nextDueDate),
      estimatedCost: Number(s.estimatedCost),
      createdAt: s.createdAt.toISOString(),
    }))
  );
});

export const POST = apiHandler("purchase:write", async (request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  const prisma = db();
  const body = (await request.json()) as Record<string, unknown>;

  const assetId = String(body.assetId ?? "").trim();
  const title = String(body.title ?? "").trim();
  if (!assetId || !title) throw badRequest("Asset and schedule title are required.");

  const asset = await prisma.asset.findFirst({ where: { id: assetId, businessUnitId: { in: unitIds } } });
  if (!asset) throw notFound("Asset not found.");
  assertAssetInService(asset, "scheduled for maintenance");

  const nextDueDate = typeof body.nextDueDate === "string" && body.nextDueDate ? new Date(body.nextDueDate) : new Date();
  const created = await prisma.assetMaintenanceSchedule.create({
    data: {
      businessUnitId: asset.businessUnitId,
      assetId: asset.id,
      assetTag: asset.assetTag,
      assetName: asset.assetName,
      title,
      maintenanceType: typeof body.maintenanceType === "string" && body.maintenanceType ? body.maintenanceType : "PREVENTIVE",
      frequency: typeof body.frequency === "string" && body.frequency ? body.frequency : "MONTHLY",
      intervalValue: Math.max(1, Number(body.intervalValue ?? 1) || 1),
      nextDueDate,
      assignedTo: typeof body.assignedTo === "string" && body.assignedTo.trim() ? body.assignedTo.trim() : null,
      estimatedCost: nonNegative(body.estimatedCost, "Estimated cost"),
      notes: typeof body.notes === "string" && body.notes.trim() ? body.notes.trim() : null,
    },
  });

  return ok({
    ...created,
    lastServiceDate: null,
    nextDueDate: toIsoDate(created.nextDueDate),
    estimatedCost: Number(created.estimatedCost),
    createdAt: created.createdAt.toISOString(),
  });
});

export const PATCH = apiHandler("purchase:write", async (request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  const prisma = db();
  const body = (await request.json()) as { id?: string; markServiced?: boolean; isActive?: boolean };
  if (!body.id) throw badRequest("Schedule id is required.");

  const existing = await prisma.assetMaintenanceSchedule.findFirst({
    where: { id: body.id, businessUnitId: { in: unitIds } },
  });
  if (!existing) throw notFound("Schedule not found.");

  const now = new Date();
  const updated = await prisma.assetMaintenanceSchedule.update({
    where: { id: existing.id },
    data: body.markServiced
      ? {
          lastServiceDate: now,
          nextDueDate: computeNextDue(now, existing.frequency, existing.intervalValue),
        }
      : {
          ...(typeof body.isActive === "boolean" ? { isActive: body.isActive } : {}),
        },
  });

  if (body.markServiced) {
    await prisma.assetActivityLog.create({
      data: {
        assetId: existing.assetId,
        action: "SCHEDULED_SERVICE_DONE",
        description: `Routine service "${existing.title}" completed. Next due: ${toIsoDate(updated.nextDueDate)}.`,
        actorName: actor.name ?? actor.id,
      },
    });
  }

  return ok({
    ...updated,
    lastServiceDate: toIsoDate(updated.lastServiceDate),
    nextDueDate: toIsoDate(updated.nextDueDate),
    estimatedCost: Number(updated.estimatedCost),
    createdAt: updated.createdAt.toISOString(),
  });
});

export const DELETE = apiHandler("purchase:write", async (request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  const id = new URL(request.url).searchParams.get("id") || "";
  if (!id) throw badRequest("Schedule id is required.");
  const prisma = db();
  const existing = await prisma.assetMaintenanceSchedule.findFirst({ where: { id, businessUnitId: { in: unitIds } } });
  if (!existing) throw notFound("Schedule not found.");
  await prisma.assetMaintenanceSchedule.delete({ where: { id } });
  return ok({ deleted: true });
});
