import { badRequest, notFound } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { db } from "@/lib/prisma/client";
import { nextMonthlyDocNo, resolveOfficeNameById } from "@/lib/doc-serial";
import { assertAssetInService, nonNegative } from "@/features/assets/server/validate";
import { approvalNote, currentStages, decideWithPipeline, hasApprovalPipeline } from "@/lib/approval/engine";
import { assetAccess } from "@/features/assets/server/scope";

const toIsoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export const GET = apiHandler("purchase:read", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const prisma = db();
  const status = new URL(request.url).searchParams.get("status") || undefined;

  const list = await prisma.assetMaintenance.findMany({
    where: {
      ...access.byAssetId,
      ...(status ? { status } : {}),
    },
    orderBy: { createdAt: "desc" },
  });
  const pending = list.filter((m) => m.status === "PENDING_APPROVAL");
  const stageMap = pending.length
    ? await currentStages("Asset Maintenance", pending.map((m) => ({ documentId: m.id, businessUnitId: m.businessUnitId, amount: Number(m.totalCost) })))
    : new Map();

  return ok(
    list.map((m) => ({
      ...m,
      scheduledDate: toIsoDate(m.scheduledDate),
      completionDate: toIsoDate(m.completionDate),
      laborCost: Number(m.laborCost),
      partsCost: Number(m.partsCost),
      totalCost: Number(m.totalCost),
      downtimeHours: Number(m.downtimeHours),
      createdAt: m.createdAt.toISOString(),
      currentStage: m.status === "PENDING_APPROVAL" ? stageMap.get(m.id) ?? null : null,
    }))
  );
});

export const POST = apiHandler("purchase:write", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const prisma = db();
  const body = (await request.json()) as Record<string, unknown>;

  const assetId = String(body.assetId ?? "").trim();
  const problemDescription = String(body.problemDescription ?? "").trim();
  if (!assetId) throw badRequest("Asset is required.");
  if (!problemDescription) throw badRequest("Problem description is required.");

  const asset = await prisma.asset.findFirst({ where: { id: assetId, ...access.direct } });
  if (!asset) throw notFound("Asset not found.");
  assertAssetInService(asset, "sent for maintenance");

  const officeName = await resolveOfficeNameById(prisma, asset.officeId);
  const scheduledDateInput = typeof body.scheduledDate === "string" && body.scheduledDate ? body.scheduledDate : new Date();
  const workOrderNo = await nextMonthlyDocNo("MWO", officeName, scheduledDateInput, async (stem) =>
    (
      await prisma.assetMaintenance.findFirst({
        where: { workOrderNo: { startsWith: stem } },
        orderBy: { workOrderNo: "desc" },
        select: { workOrderNo: true },
      })
    )?.workOrderNo,
  );

  const laborCost = nonNegative(body.laborCost, "Labor cost");
  const partsCost = nonNegative(body.partsCost, "Parts cost");
  const totalCost = Math.round((laborCost + partsCost) * 100) / 100;
  const downtimeHours = nonNegative(body.downtimeHours, "Downtime hours");

  const created = await prisma.$transaction(async (tx) => {
    const waits = await hasApprovalPipeline(tx, "Asset Maintenance", { businessUnitId: asset.businessUnitId, amount: totalCost });
    const rec = await tx.assetMaintenance.create({
      data: {
        businessUnitId: asset.businessUnitId,
        workOrderNo,
        assetId: asset.id,
        assetTag: asset.assetTag,
        assetName: asset.assetName,
        maintenanceType: typeof body.maintenanceType === "string" && body.maintenanceType ? body.maintenanceType : "CORRECTIVE",
        problemDescription,
        assignedTechnician: typeof body.assignedTechnician === "string" && body.assignedTechnician.trim() ? body.assignedTechnician.trim() : null,
        serviceVendor: typeof body.serviceVendor === "string" && body.serviceVendor.trim() ? body.serviceVendor.trim() : null,
        scheduledDate: typeof body.scheduledDate === "string" && body.scheduledDate ? new Date(body.scheduledDate) : new Date(),
        spareParts: typeof body.spareParts === "string" && body.spareParts.trim() ? body.spareParts.trim() : null,
        laborCost,
        partsCost,
        totalCost,
        downtimeHours,
        status: waits ? "PENDING_APPROVAL" : "OPEN",
        createdBy: actor.name ?? actor.id,
      },
    });

    await tx.assetActivityLog.create({
      data: {
        assetId: asset.id,
        action: "MAINTENANCE_OPENED",
        description: `Maintenance Work Order ${workOrderNo} (${rec.maintenanceType}) opened: ${problemDescription}`,
        actorName: actor.name ?? actor.id,
      },
    });

    return rec;
  });

  return ok({
    ...created,
    scheduledDate: toIsoDate(created.scheduledDate),
    completionDate: null,
    laborCost: Number(created.laborCost),
    partsCost: Number(created.partsCost),
    totalCost: Number(created.totalCost),
    downtimeHours: Number(created.downtimeHours),
    createdAt: created.createdAt.toISOString(),
  });
});

export const PATCH = apiHandler("purchase:write", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const prisma = db();
  const body = (await request.json()) as Record<string, unknown>;
  const id = String(body.id ?? "");
  if (!id) throw badRequest("Work order id is required.");

  const existing = await prisma.assetMaintenance.findFirst({
    where: { id, ...access.byAssetId },
  });
  if (!existing) throw notFound("Maintenance work order not found.");

  if (existing.status === "PENDING_APPROVAL" || body.status === "APPROVED" || body.status === "REJECTED") {
    if (existing.status !== "PENDING_APPROVAL") throw badRequest(`Work order ${existing.workOrderNo} is not waiting for approval.`);
    if (body.status !== "APPROVED" && body.status !== "REJECTED") throw badRequest(`Work order ${existing.workOrderNo} must be approved before work starts.`);
    const result = await decideWithPipeline(
      actor,
      {
        feature: "Asset Maintenance",
        documentId: existing.id,
        businessUnitId: existing.businessUnitId,
        amount: Number(existing.totalCost),
        comment: typeof body.comment === "string" ? body.comment.trim() || null : null,
      },
      body.status === "REJECTED" ? "reject" : "approve",
      async (tx) => {
        await tx.assetMaintenance.update({ where: { id }, data: { status: body.status === "REJECTED" ? "REJECTED" : "OPEN" } });
      },
    );
    const decided = await prisma.assetMaintenance.findUniqueOrThrow({ where: { id } });
    return ok({
      ...decided,
      scheduledDate: toIsoDate(decided.scheduledDate),
      completionDate: toIsoDate(decided.completionDate),
      laborCost: Number(decided.laborCost),
      partsCost: Number(decided.partsCost),
      totalCost: Number(decided.totalCost),
      downtimeHours: Number(decided.downtimeHours),
      createdAt: decided.createdAt.toISOString(),
      final: result?.final ?? true,
      approvalNote: result ? approvalNote(result) : null,
    });
  }
  if (existing.status === "REJECTED") throw badRequest(`Work order ${existing.workOrderNo} was rejected.`);

  const laborCost = body.laborCost !== undefined ? nonNegative(body.laborCost, "Labor cost") : Number(existing.laborCost);
  const partsCost = body.partsCost !== undefined ? nonNegative(body.partsCost, "Parts cost") : Number(existing.partsCost);
  const nextStatus = typeof body.status === "string" ? body.status : existing.status;
  // Open stages, then COMPLETED → VERIFIED → CLOSED; a finished order never reopens.
  const ORDER = ["OPEN", "ASSIGNED", "IN_PROGRESS", "PENDING_PARTS", "COMPLETED", "VERIFIED", "CLOSED"];
  const DONE = ["COMPLETED", "VERIFIED", "CLOSED"];
  if (!ORDER.includes(nextStatus)) throw badRequest(`Unknown work order status "${nextStatus}".`);
  if (DONE.includes(existing.status) && ORDER.indexOf(nextStatus) < ORDER.indexOf(existing.status)) {
    throw badRequest(`Work order ${existing.workOrderNo} is ${existing.status.toLowerCase()} and cannot be reopened.`);
  }
  // Costs are posted to the ledger when the order is completed, so they are final from then on.
  if (DONE.includes(existing.status) && (body.laborCost !== undefined || body.partsCost !== undefined)) {
    throw badRequest(`Work order ${existing.workOrderNo} is ${existing.status.toLowerCase()}; its costs are posted and cannot change.`);
  }
  const downtimeHours = body.downtimeHours !== undefined ? nonNegative(body.downtimeHours, "Downtime hours") : undefined;

  const updated = await prisma.assetMaintenance.update({
    where: { id },
    data: {
      status: nextStatus,
      laborCost,
      partsCost,
      totalCost: laborCost + partsCost,
      ...(downtimeHours !== undefined ? { downtimeHours } : {}),
      ...(typeof body.serviceReport === "string" ? { serviceReport: body.serviceReport.trim() || null } : {}),
      ...(nextStatus === "COMPLETED" || nextStatus === "CLOSED" ? { completionDate: new Date() } : {}),
    },
  });

  if (nextStatus === "COMPLETED" || nextStatus === "CLOSED") {
    const restoredCondition = typeof body.restoredCondition === "string" && body.restoredCondition ? body.restoredCondition : undefined;
    const asset = await prisma.asset.findUnique({ where: { id: existing.assetId }, select: { physicalCondition: true } });
    const nextCondition =
      restoredCondition ??
      (asset && (asset.physicalCondition === "DAMAGED" || asset.physicalCondition === "POOR" || asset.physicalCondition === "UNSERVICEABLE")
        ? "GOOD"
        : undefined);
    if (nextCondition) {
      await prisma.asset.update({
        where: { id: existing.assetId },
        data: { physicalCondition: nextCondition, updatedBy: actor.name ?? actor.id },
      });
    }
    await prisma.assetActivityLog.create({
      data: {
        assetId: existing.assetId,
        action: "MAINTENANCE_COMPLETED",
        description: `Work Order ${existing.workOrderNo} marked ${nextStatus} (Total Cost: ৳${(laborCost + partsCost).toLocaleString("en-IN")}${nextCondition ? `, Condition → ${nextCondition}` : ""}).`,
        actorName: actor.name ?? actor.id,
      },
    });
  }

  return ok({
    ...updated,
    scheduledDate: toIsoDate(updated.scheduledDate),
    completionDate: toIsoDate(updated.completionDate),
    laborCost: Number(updated.laborCost),
    partsCost: Number(updated.partsCost),
    totalCost: Number(updated.totalCost),
    downtimeHours: Number(updated.downtimeHours),
    createdAt: updated.createdAt.toISOString(),
  });
});
