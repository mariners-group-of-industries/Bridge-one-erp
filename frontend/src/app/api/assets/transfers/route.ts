import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { badRequest, notFound } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { db } from "@/lib/prisma/client";

const toIsoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export const GET = apiHandler("purchase:read", async (request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  const prisma = db();
  const { searchParams } = new URL(request.url);
  const status = searchParams.get("status") || undefined;

  const list = await prisma.assetTransfer.findMany({
    where: {
      businessUnitId: { in: unitIds },
      ...(status ? { status } : {}),
    },
    include: { asset: { select: { assetTag: true, assetName: true } } },
    orderBy: { createdAt: "desc" },
  });

  return ok(
    list.map((t) => ({
      id: t.id,
      transferNo: t.transferNo,
      assetId: t.assetId,
      assetTag: t.asset.assetTag,
      assetName: t.asset.assetName,
      transferType: t.transferType,
      fromLocationId: t.fromLocationId,
      fromLocationName: t.fromLocationName,
      toLocationId: t.toLocationId,
      toLocationName: t.toLocationName,
      fromEmployeeId: t.fromEmployeeId,
      fromEmployeeName: t.fromEmployeeName,
      toEmployeeId: t.toEmployeeId,
      toEmployeeName: t.toEmployeeName,
      fromDepartment: t.fromDepartment,
      toDepartment: t.toDepartment,
      transferDate: toIsoDate(t.transferDate),
      receivedDate: toIsoDate(t.receivedDate),
      status: t.status,
      reason: t.reason,
      approvedBy: t.approvedBy,
      receivedBy: t.receivedBy,
      createdBy: t.createdBy,
      createdAt: t.createdAt.toISOString(),
    }))
  );
});

export const POST = apiHandler("purchase:write", async (request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  const prisma = db();
  const body = (await request.json()) as Record<string, unknown>;

  const assetId = String(body.assetId ?? "").trim();
  if (!assetId) throw badRequest("Asset is required.");

  const asset = await prisma.asset.findFirst({
    where: { id: assetId, businessUnitId: { in: unitIds } },
    include: { location: { select: { name: true } } },
  });
  if (!asset) throw notFound("Asset not found.");

  const year = new Date().getFullYear();
  const count = await prisma.assetTransfer.count();
  const transferNo = `TRF-${year}-${String(count + 1).padStart(5, "0")}`;

  const transferDate = typeof body.transferDate === "string" && body.transferDate ? new Date(body.transferDate) : new Date();
  const transferType = typeof body.transferType === "string" && body.transferType ? body.transferType : "LOCATION_TO_LOCATION";
  const toLocationId = typeof body.toLocationId === "string" && body.toLocationId ? body.toLocationId : null;
  const toLocationName = typeof body.toLocationName === "string" && body.toLocationName.trim() ? body.toLocationName.trim() : null;
  const toEmployeeId = typeof body.toEmployeeId === "string" && body.toEmployeeId ? body.toEmployeeId : null;
  const toEmployeeName = typeof body.toEmployeeName === "string" && body.toEmployeeName.trim() ? body.toEmployeeName.trim() : null;
  const toDepartment = typeof body.toDepartment === "string" && body.toDepartment.trim() ? body.toDepartment.trim() : null;
  const initialStatus = typeof body.status === "string" && body.status ? body.status : "IN_TRANSIT";

  const created = await prisma.$transaction(async (tx) => {
    const rec = await tx.assetTransfer.create({
      data: {
        businessUnitId: asset.businessUnitId,
        transferNo,
        assetId: asset.id,
        transferType,
        fromOfficeId: asset.officeId,
        toOfficeId: typeof body.toOfficeId === "string" && body.toOfficeId ? body.toOfficeId : asset.officeId,
        fromLocationId: asset.locationId,
        fromLocationName: asset.location?.name ?? null,
        toLocationId,
        toLocationName,
        fromEmployeeId: asset.custodianEmployeeId,
        fromEmployeeName: asset.custodianName,
        toEmployeeId,
        toEmployeeName,
        fromDepartment: asset.department,
        toDepartment,
        transferDate,
        receivedDate: initialStatus === "COMPLETED" ? transferDate : null,
        status: initialStatus,
        reason: typeof body.reason === "string" && body.reason.trim() ? body.reason.trim() : null,
        createdBy: actor.name ?? actor.id,
      },
    });

    await tx.asset.update({
      where: { id: asset.id },
      data:
        initialStatus === "COMPLETED"
          ? {
              ...(toLocationId ? { locationId: toLocationId } : {}),
              ...(toDepartment ? { department: toDepartment } : {}),
              ...(toEmployeeName ? { custodianName: toEmployeeName, custodianEmployeeId: toEmployeeId, allocationStatus: "ALLOCATED" } : {}),
              updatedBy: actor.name ?? actor.id,
              activityLogs: {
                create: {
                  action: "TRANSFERRED",
                  description: `Transfer ${transferNo} completed to ${toEmployeeName || toLocationName || toDepartment || "new destination"}.`,
                  actorName: actor.name ?? actor.id,
                },
              },
            }
          : {
              allocationStatus: "IN_TRANSIT",
              updatedBy: actor.name ?? actor.id,
              activityLogs: {
                create: {
                  action: "TRANSFER_INITIATED",
                  description: `Transfer ${transferNo} (${transferType}) initiated (${initialStatus}).`,
                  actorName: actor.name ?? actor.id,
                },
              },
            },
    });

    return rec;
  });

  return ok({
    ...created,
    assetTag: asset.assetTag,
    assetName: asset.assetName,
    transferDate: toIsoDate(created.transferDate),
    receivedDate: toIsoDate(created.receivedDate),
    createdAt: created.createdAt.toISOString(),
  });
});

export const PATCH = apiHandler("purchase:write", async (request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  const prisma = db();
  const body = (await request.json()) as { id?: string; status?: string; receivedBy?: string };

  if (!body.id || !body.status) throw badRequest("Transfer id and status are required.");
  const transfer = await prisma.assetTransfer.findFirst({
    where: { id: body.id, businessUnitId: { in: unitIds } },
    include: { asset: true },
  });
  if (!transfer) throw notFound("Transfer not found.");

  const nextStatus = body.status;
  const updated = await prisma.$transaction(async (tx) => {
    const rec = await tx.assetTransfer.update({
      where: { id: transfer.id },
      data: {
        status: nextStatus,
        ...(nextStatus === "APPROVED" ? { approvedBy: actor.name ?? actor.id } : {}),
        ...(nextStatus === "COMPLETED"
          ? { receivedDate: new Date(), receivedBy: body.receivedBy?.trim() || actor.name || actor.id }
          : {}),
      },
    });

    if (nextStatus === "COMPLETED") {
      await tx.asset.update({
        where: { id: transfer.assetId },
        data: {
          ...(transfer.toOfficeId ? { officeId: transfer.toOfficeId } : {}),
          ...(transfer.toLocationId ? { locationId: transfer.toLocationId } : {}),
          ...(transfer.toDepartment ? { department: transfer.toDepartment } : {}),
          ...(transfer.toEmployeeName
            ? { custodianEmployeeId: transfer.toEmployeeId, custodianName: transfer.toEmployeeName, allocationStatus: "ALLOCATED" }
            : { allocationStatus: transfer.asset.custodianName ? "ALLOCATED" : "AVAILABLE" }),
          updatedBy: actor.name ?? actor.id,
          activityLogs: {
            create: {
              action: "TRANSFER_COMPLETED",
              description: `Transfer ${transfer.transferNo} received & acknowledged by ${body.receivedBy?.trim() || actor.name || actor.id}.`,
              actorName: actor.name ?? actor.id,
            },
          },
        },
      });
    } else if (nextStatus === "REJECTED") {
      await tx.asset.update({
        where: { id: transfer.assetId },
        data: {
          allocationStatus: transfer.asset.custodianName ? "ALLOCATED" : "AVAILABLE",
          activityLogs: {
            create: {
              action: "TRANSFER_REJECTED",
              description: `Transfer ${transfer.transferNo} rejected.`,
              actorName: actor.name ?? actor.id,
            },
          },
        },
      });
    }

    return rec;
  });

  return ok({
    ...updated,
    assetTag: transfer.asset.assetTag,
    assetName: transfer.asset.assetName,
    transferDate: toIsoDate(updated.transferDate),
    receivedDate: toIsoDate(updated.receivedDate),
    createdAt: updated.createdAt.toISOString(),
  });
});
