import { prepareRequisition, REQUISITION_WITH_LINES as WITH_LINES, serializeRequisition as serialize } from "@/features/assets/server/requisition";
import { badRequest, notFound } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { currentStages, decideWithPipeline } from "@/lib/approval/engine";
import { nextMonthlyDocNo } from "@/lib/doc-serial";
import { db } from "@/lib/prisma/client";
import { assertOfficeAccess, assetAccess } from "@/features/assets/server/scope";

export const GET = apiHandler("purchase:read", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const prisma = db();
  const status = new URL(request.url).searchParams.get("status") || undefined;

  const list = await prisma.assetRequisition.findMany({
    where: {
      ...access.direct,
      ...(status ? { status } : {}),
    },
    include: WITH_LINES,
    orderBy: { createdAt: "desc" },
  });

  const pendingDocs = list
    .filter((r) => r.status === "PENDING")
    .map((r) => ({ documentId: r.id, businessUnitId: r.businessUnitId, amount: Number(r.estimatedBudget) }));
  const stageMap = pendingDocs.length ? await currentStages("Asset Requisition", pendingDocs) : new Map();

  // Live stock check for open requisitions: is what is still owed on each line available now?
  const open = list.filter((r) => ["APPROVED", "PROCUREMENT_REQUESTED", "ORDERED"].includes(r.status));
  const categoryIds = [...new Set(open.flatMap((r) => r.lines.map((l) => l.categoryId)).filter((id): id is string => !!id))];
  const stock = categoryIds.length
    ? await prisma.asset.groupBy({
        by: ["businessUnitId", "categoryId"],
        where: { ...access.direct, categoryId: { in: categoryIds }, allocationStatus: "AVAILABLE", lifecycleStatus: "ACTIVE" },
        _count: { _all: true },
      })
    : [];
  const stockOf = new Map(stock.map((g) => [`${g.businessUnitId}:${g.categoryId}`, g._count._all]));
  const liveStock = (r: (typeof list)[number]) => {
    const left = new Map(stockOf);
    const owed = r.lines.filter((l) => l.quantity > l.fulfilledQty);
    if (!owed.length) return false;
    return owed.every((l) => {
      if (!l.categoryId) return false;
      const key = `${r.businessUnitId}:${l.categoryId}`;
      const need = l.quantity - l.fulfilledQty;
      const have = left.get(key) ?? 0;
      if (have < need) return false;
      left.set(key, have - need);
      return true;
    });
  };

  return ok(
    list.map((r) => ({
      ...serialize(r),
      ...(open.includes(r) ? { stockAvailable: liveStock(r) } : {}),
      currentStage: r.status === "PENDING" ? stageMap.get(r.id) ?? null : null,
    })),
  );
});

export const POST = apiHandler("purchase:write", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const unitIds = access.unitIds;
  if (!unitIds.length) throw badRequest("No business unit assigned.");
  const body = (await request.json()) as Record<string, unknown>;
  const prisma = db();
  const prepared = await prepareRequisition(prisma, unitIds, body, actor.name);
  assertOfficeAccess(access, prepared.header.officeId);

  const created = await prisma.$transaction(async (tx) => {
    const requisitionNo = await nextMonthlyDocNo("ARQ", prepared.officeName, new Date(), async (stem) =>
      (
        await tx.assetRequisition.findFirst({
          where: { requisitionNo: { startsWith: stem } },
          orderBy: { requisitionNo: "desc" },
          select: { requisitionNo: true },
        })
      )?.requisitionNo,
    );
    return tx.assetRequisition.create({
      data: {
        businessUnitId: prepared.businessUnitId,
        requisitionNo,
        ...prepared.header,
        status: "PENDING",
        lines: { create: prepared.lines },
      },
      include: WITH_LINES,
    });
  });

  return ok(serialize(created));
});

export const PATCH = apiHandler("purchase:write", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const prisma = db();
  const body = (await request.json()) as { id?: string; status?: string; rejectionReason?: string };
  if (!body.id || !body.status) throw badRequest("Requisition id and status are required.");

  const existing = await prisma.assetRequisition.findFirst({
    where: { id: body.id, ...access.direct },
  });
  if (!existing) throw notFound("Asset requisition not found.");
  // Allowed moves; a rejected, cancelled or fulfilled requisition stays closed, and one
  // already on a purchase order is cancelled through that order.
  const allowed: Record<string, string[]> = {
    PENDING: ["APPROVED", "REJECTED", "CANCELLED"],
    APPROVED: ["PROCUREMENT_REQUESTED", "FULFILLED", "CANCELLED"],
    PROCUREMENT_REQUESTED: ["FULFILLED", "CANCELLED"],
    ORDERED: ["FULFILLED"],
  };
  if (!(allowed[existing.status] ?? []).includes(body.status)) {
    throw badRequest(`Requisition ${existing.requisitionNo} is ${existing.status.replace(/_/g, " ").toLowerCase()} and cannot be marked ${body.status.replace(/_/g, " ").toLowerCase()}.`);
  }

  if (body.status === "APPROVED" || body.status === "REJECTED") {
    const decision = body.status === "APPROVED" ? "approve" : "reject";
    await decideWithPipeline(
      actor,
      {
        feature: "Asset Requisition",
        documentId: existing.id,
        businessUnitId: existing.businessUnitId,
        amount: Number(existing.estimatedBudget),
        comment: body.rejectionReason?.trim() || null,
      },
      decision,
      async (tx) => {
        await tx.assetRequisition.update({
          where: { id: existing.id },
          data: {
            status: body.status!,
            ...(body.status === "APPROVED" ? { approvedBy: actor.name ?? actor.id, approvedAt: new Date() } : {}),
            ...(body.rejectionReason ? { rejectionReason: body.rejectionReason.trim() } : {}),
          },
        });
      }
    );
    const refreshed = await prisma.assetRequisition.findUniqueOrThrow({ where: { id: existing.id }, include: WITH_LINES });
    return ok(serialize(refreshed));
  }

  const updated = await prisma.assetRequisition.update({
    where: { id: existing.id },
    data: {
      status: body.status,
      ...(body.status === "PROCUREMENT_REQUESTED" || body.status === "FULFILLED"
        ? { approvedBy: existing.approvedBy ?? actor.name ?? actor.id, approvedAt: existing.approvedAt ?? new Date() }
        : {}),
      // Cancelling keeps the reason in the rejection note.
      ...(body.rejectionReason ? { rejectionReason: body.rejectionReason.trim() } : {}),
    },
    include: WITH_LINES,
  });

  return ok(serialize(updated));
});
