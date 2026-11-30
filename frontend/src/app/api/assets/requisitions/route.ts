import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { badRequest, notFound } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { db } from "@/lib/prisma/client";

const toIsoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export const GET = apiHandler("purchase:read", async (request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  const prisma = db();
  const status = new URL(request.url).searchParams.get("status") || undefined;

  const list = await prisma.assetRequisition.findMany({
    where: {
      businessUnitId: { in: unitIds },
      ...(status ? { status } : {}),
    },
    orderBy: { createdAt: "desc" },
  });

  return ok(
    list.map((r) => ({
      ...r,
      estimatedBudget: Number(r.estimatedBudget),
      requiredDate: toIsoDate(r.requiredDate),
      approvedAt: r.approvedAt ? r.approvedAt.toISOString() : null,
      createdAt: r.createdAt.toISOString(),
    }))
  );
});

export const POST = apiHandler("purchase:write", async (request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  if (!unitIds.length) throw badRequest("No business unit assigned.");
  const body = (await request.json()) as Record<string, unknown>;

  const itemName = String(body.itemName ?? "").trim();
  const requestedByName = String(body.requestedByName ?? actor.name ?? "").trim();
  if (!itemName) throw badRequest("Requested item name is required.");
  if (!requestedByName) throw badRequest("Requester name is required.");

  const prisma = db();
  const businessUnitId = unitIds[0];
  const categoryId = typeof body.categoryId === "string" && body.categoryId ? body.categoryId : null;
  const category = categoryId ? await prisma.assetCategory.findUnique({ where: { id: categoryId } }) : null;

  // Stock availability check: see if matching available assets already exist in this category
  const availableCount = categoryId
    ? await prisma.asset.count({
        where: { businessUnitId, categoryId, allocationStatus: "AVAILABLE", lifecycleStatus: "ACTIVE" },
      })
    : 0;

  const year = new Date().getFullYear();
  const count = await prisma.assetRequisition.count();
  const requisitionNo = `ARQ-${year}-${String(count + 1).padStart(5, "0")}`;

  const created = await prisma.assetRequisition.create({
    data: {
      businessUnitId,
      requisitionNo,
      officeId: typeof body.officeId === "string" && body.officeId ? body.officeId : null,
      department: typeof body.department === "string" && body.department.trim() ? body.department.trim() : null,
      requestedById: typeof body.requestedById === "string" && body.requestedById ? body.requestedById : null,
      requestedByName,
      categoryId,
      categoryName: category?.name ?? (typeof body.categoryName === "string" ? body.categoryName : null),
      itemName,
      specification: typeof body.specification === "string" && body.specification.trim() ? body.specification.trim() : null,
      quantity: Math.max(1, Number(body.quantity ?? 1) || 1),
      estimatedBudget: Number(body.estimatedBudget ?? 0) || 0,
      priority: typeof body.priority === "string" && body.priority ? body.priority : "NORMAL",
      purpose: typeof body.purpose === "string" && body.purpose.trim() ? body.purpose.trim() : null,
      requiredDate: typeof body.requiredDate === "string" && body.requiredDate ? new Date(body.requiredDate) : null,
      stockAvailable: availableCount > 0,
      status: "PENDING",
    },
  });

  return ok({
    ...created,
    estimatedBudget: Number(created.estimatedBudget),
    requiredDate: toIsoDate(created.requiredDate),
    approvedAt: null,
    createdAt: created.createdAt.toISOString(),
  });
});

export const PATCH = apiHandler("purchase:write", async (request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  const prisma = db();
  const body = (await request.json()) as { id?: string; status?: string; rejectionReason?: string };
  if (!body.id || !body.status) throw badRequest("Requisition id and status are required.");

  const existing = await prisma.assetRequisition.findFirst({
    where: { id: body.id, businessUnitId: { in: unitIds } },
  });
  if (!existing) throw notFound("Asset requisition not found.");

  const updated = await prisma.assetRequisition.update({
    where: { id: existing.id },
    data: {
      status: body.status,
      ...(body.status === "APPROVED" || body.status === "PROCUREMENT_REQUESTED" || body.status === "FULFILLED"
        ? { approvedBy: actor.name ?? actor.id, approvedAt: new Date() }
        : {}),
      ...(body.rejectionReason ? { rejectionReason: body.rejectionReason.trim() } : {}),
    },
  });

  return ok({
    ...updated,
    estimatedBudget: Number(updated.estimatedBudget),
    requiredDate: toIsoDate(updated.requiredDate),
    approvedAt: updated.approvedAt ? updated.approvedAt.toISOString() : null,
    createdAt: updated.createdAt.toISOString(),
  });
});
