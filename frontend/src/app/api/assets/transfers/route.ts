import { badRequest, notFound } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { db } from "@/lib/prisma/client";
import { nextMonthlyDocStart, resolveOfficeNameById, SERIAL_PADDING } from "@/lib/doc-serial";
import { approvalNote, currentStages, decideWithPipeline, hasApprovalPipeline } from "@/lib/approval/engine";
import type { Prisma } from "@/generated/prisma/client";
import { assetAccess } from "@/features/assets/server/scope";
import { assertLocationInOffice } from "@/features/assets/server/validate";

const toIsoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export const GET = apiHandler("purchase:read", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const prisma = db();
  const { searchParams } = new URL(request.url);
  const status = searchParams.get("status") || undefined;

  const list = await prisma.assetTransfer.findMany({
    where: {
      ...access.viaAsset,
      ...(status ? { status } : {}),
    },
    include: { asset: { select: { assetTag: true, assetName: true, netBookValue: true } } },
    orderBy: { createdAt: "desc" },
  });
  // Stage each transfer waiting for approval is on (multilayer approval, Approval Setup).
  const pending = list.filter((t) => t.status === "PENDING_APPROVAL");
  const stageMap = pending.length
    ? await currentStages("Asset Transfer", pending.map((t) => ({ documentId: t.id, businessUnitId: t.businessUnitId, amount: Number(t.asset.netBookValue) })))
    : new Map();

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
      currentStage: t.status === "PENDING_APPROVAL" ? stageMap.get(t.id) ?? null : null,
    }))
  );
});

export const POST = apiHandler("purchase:write", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const prisma = db();
  const body = (await request.json()) as Record<string, unknown>;

  // One or more assets moved to the same destination ("assetIds"; "assetId" for one).
  const assetIds = [
    ...new Set(
      (Array.isArray(body.assetIds) ? body.assetIds : [body.assetId])
        .map((id) => String(id ?? "").trim())
        .filter(Boolean),
    ),
  ];
  if (!assetIds.length) throw badRequest("Select at least one asset to transfer.");

  const assets = await prisma.asset.findMany({
    where: { id: { in: assetIds }, ...access.direct },
    include: { location: { select: { name: true } } },
  });
  if (assets.length !== assetIds.length) throw notFound("One of the selected assets was not found.");
  for (const asset of assets) {
    if (asset.lifecycleStatus === "DISPOSED" || asset.lifecycleStatus === "WRITTEN_OFF") {
      throw badRequest(`Asset ${asset.assetTag} is ${asset.lifecycleStatus.replace(/_/g, " ")} and cannot be transferred.`);
    }
    if (asset.allocationStatus === "IN_TRANSIT") {
      throw badRequest(`Asset ${asset.assetTag} already has an active transfer in transit.`);
    }
  }

  const transferDate = typeof body.transferDate === "string" && body.transferDate ? new Date(body.transferDate) : new Date();
  const transferType = typeof body.transferType === "string" && body.transferType ? body.transferType : "LOCATION_TO_LOCATION";
  const toOfficeId = typeof body.toOfficeId === "string" && body.toOfficeId ? body.toOfficeId : null;
  const toLocationId = typeof body.toLocationId === "string" && body.toLocationId ? body.toLocationId : null;
  // The destination location must be in the destination office (or the asset's office when staying).
  for (const asset of assets) await assertLocationInOffice(toLocationId, (typeof body.toOfficeId === "string" && body.toOfficeId) || asset.officeId);
  const toLocationName = typeof body.toLocationName === "string" && body.toLocationName.trim() ? body.toLocationName.trim() : null;
  const toEmployeeId = typeof body.toEmployeeId === "string" && body.toEmployeeId ? body.toEmployeeId : null;
  const toEmployeeName = typeof body.toEmployeeName === "string" && body.toEmployeeName.trim() ? body.toEmployeeName.trim() : null;
  const toDepartment = typeof body.toDepartment === "string" && body.toDepartment.trim() ? body.toDepartment.trim() : null;
  if (!toOfficeId && !toLocationId && !toEmployeeName && !toDepartment) {
    throw badRequest("Choose where the assets go: an office, location, employee or department.");
  }
  if (transferType.endsWith("TO_EMPLOYEE") && !toEmployeeName) {
    throw badRequest("Choose the employee who receives the assets.");
  }
  // Only two modes exist: wait for the receiver, or complete at once.
  const initialStatus = body.status === "COMPLETED" ? "COMPLETED" : "IN_TRANSIT";
  const reason = typeof body.reason === "string" && body.reason.trim() ? body.reason.trim() : null;
  const transferDateInput = typeof body.transferDate === "string" && body.transferDate ? body.transferDate : transferDate;

  const created = await prisma.$transaction(async (tx) => {
    const nextByStem = new Map<string, number>();

    const records = [];
    for (const asset of assets) {
      const officeName = await resolveOfficeNameById(tx, asset.officeId ?? toOfficeId);
      const { stem, nextSeq } = await nextMonthlyDocStart("TRF", officeName, transferDateInput, async (s) =>
        (
          await tx.assetTransfer.findFirst({
            where: { transferNo: { startsWith: s } },
            orderBy: { transferNo: "desc" },
            select: { transferNo: true },
          })
        )?.transferNo,
      );
      const seq = nextByStem.get(stem) ?? nextSeq;
      nextByStem.set(stem, seq + 1);
      // One transfer document per asset, numbered in sequence per monthly office stem.
      const transferNo = `${stem}${String(seq).padStart(SERIAL_PADDING, "0")}`;
      // With an "Asset Transfer" approval pipeline the transfer waits for approval first;
      // the asset is held (in transit) so nobody else moves it meanwhile.
      const waits = await hasApprovalPipeline(tx, "Asset Transfer", { businessUnitId: asset.businessUnitId, amount: Number(asset.netBookValue) });
      const status = waits ? "PENDING_APPROVAL" : initialStatus;
      const rec = await tx.assetTransfer.create({
        data: {
          businessUnitId: asset.businessUnitId,
          transferNo,
          assetId: asset.id,
          transferType,
          fromOfficeId: asset.officeId,
          toOfficeId: toOfficeId ?? asset.officeId,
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
          receivedDate: status === "COMPLETED" ? transferDate : null,
          status,
          reason,
          createdBy: actor.name ?? actor.id,
        },
      });

      // Guarded: fails if another transfer put the asset in transit since it was read.
      const moved = await tx.asset.updateMany({
        where: { id: asset.id, allocationStatus: { not: "IN_TRANSIT" } },
        data:
          status === "COMPLETED"
            ? {
                ...(toOfficeId ? { officeId: toOfficeId } : {}),
                ...(toLocationId ? { locationId: toLocationId } : {}),
                ...(toDepartment ? { department: toDepartment } : {}),
                ...(toEmployeeName ? { custodianName: toEmployeeName, custodianEmployeeId: toEmployeeId, allocationStatus: "ALLOCATED" } : {}),
                updatedBy: actor.name ?? actor.id,
              }
            : { allocationStatus: "IN_TRANSIT", updatedBy: actor.name ?? actor.id },
      });
      if (!moved.count) throw badRequest(`Asset ${asset.assetTag} was just put in transit by another transfer. Refresh and try again.`);
      await tx.assetActivityLog.create({
        data:
          status === "COMPLETED"
            ? {
                assetId: asset.id,
                action: "TRANSFERRED",
                description: `Transfer ${transferNo} completed to ${toEmployeeName || toLocationName || toDepartment || "new destination"}.`,
                actorName: actor.name ?? actor.id,
              }
            : {
                assetId: asset.id,
                action: "TRANSFER_INITIATED",
                description: status === "PENDING_APPROVAL" ? `Transfer ${transferNo} (${transferType}) requested; waiting for approval.` : `Transfer ${transferNo} (${transferType}) initiated (${status}).`,
                actorName: actor.name ?? actor.id,
              },
      });

      if (status === "COMPLETED" && toEmployeeName) {
        await tx.assetAssignment.updateMany({
          where: { assetId: asset.id, status: "ACTIVE" },
          data: { status: "TRANSFERRED", returnedDate: transferDate, remarks: `Transferred to ${toEmployeeName} (${transferNo})` },
        });
        await tx.assetAssignment.create({
          data: {
            businessUnitId: asset.businessUnitId,
            assetId: asset.id,
            employeeId: toEmployeeId,
            employeeName: toEmployeeName,
            department: toDepartment ?? asset.department,
            locationId: toLocationId ?? asset.locationId,
            locationName: toLocationName ?? asset.location?.name ?? null,
            assignedDate: transferDate,
            handoverCondition: asset.physicalCondition,
            acknowledged: true,
            status: "ACTIVE",
            remarks: `Received via Transfer ${transferNo}`,
            createdBy: actor.name ?? actor.id,
          },
        });
      }
      records.push(rec);
    }
    return records;
  });

  const byId = new Map(assets.map((a) => [a.id, a]));
  const rows = created.map((rec) => ({
    ...rec,
    assetTag: byId.get(rec.assetId)?.assetTag ?? "",
    assetName: byId.get(rec.assetId)?.assetName ?? "",
    transferDate: toIsoDate(rec.transferDate),
    receivedDate: toIsoDate(rec.receivedDate),
    createdAt: rec.createdAt.toISOString(),
  }));
  // A single-asset request keeps its old single-record response.
  return ok(Array.isArray(body.assetIds) ? rows : rows[0]);
});

export const PATCH = apiHandler("purchase:write", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const prisma = db();
  const body = (await request.json()) as { id?: string; status?: string; receivedBy?: string; comment?: string };

  if (!body.id || !body.status) throw badRequest("Transfer id and status are required.");
  const transfer = await prisma.assetTransfer.findFirst({
    where: { id: body.id, ...access.viaAsset },
    include: { asset: true },
  });
  if (!transfer) throw notFound("Transfer not found.");

  const nextStatus = body.status;
  // Allowed moves: waiting approval → approved (goes in transit) / rejected;
  // in transit → completed (received) / rejected. Finished transfers stay as they are.
  const allowed: Record<string, string[]> = {
    PENDING_APPROVAL: ["APPROVED", "REJECTED"],
    IN_TRANSIT: ["COMPLETED", "REJECTED"],
  };
  if (!(allowed[transfer.status] ?? []).includes(nextStatus)) {
    throw badRequest(`Transfer ${transfer.transferNo} is ${transfer.status.replace(/_/g, " ").toLowerCase()} and cannot be marked ${nextStatus.replace(/_/g, " ").toLowerCase()}.`);
  }

  /** Writes the transfer's new status and moves / releases the asset. */
  const applyStatus = async (tx: Prisma.TransactionClient, status: string) => {
    await tx.assetTransfer.update({
      where: { id: transfer.id },
      data: {
        status,
        ...(nextStatus === "APPROVED" ? { approvedBy: actor.name ?? actor.id } : {}),
        ...(status === "COMPLETED" ? { receivedDate: new Date(), receivedBy: body.receivedBy?.trim() || actor.name || actor.id } : {}),
      },
    });

    if (status === "IN_TRANSIT") {
      await tx.assetActivityLog.create({
        data: { assetId: transfer.assetId, action: "TRANSFER_APPROVED", description: `Transfer ${transfer.transferNo} approved; now in transit.`, actorName: actor.name ?? actor.id },
      });
    } else if (status === "COMPLETED") {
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
      if (transfer.toEmployeeName) {
        const now = new Date();
        await tx.assetAssignment.updateMany({
          where: { assetId: transfer.assetId, status: "ACTIVE" },
          data: { status: "TRANSFERRED", returnedDate: now, remarks: `Transferred to ${transfer.toEmployeeName} (${transfer.transferNo})` },
        });
        await tx.assetAssignment.create({
          data: {
            businessUnitId: transfer.businessUnitId,
            assetId: transfer.assetId,
            employeeId: transfer.toEmployeeId,
            employeeName: transfer.toEmployeeName,
            department: transfer.toDepartment ?? transfer.asset.department,
            locationId: transfer.toLocationId ?? transfer.asset.locationId,
            locationName: transfer.toLocationName ?? null,
            assignedDate: now,
            handoverCondition: transfer.asset.physicalCondition,
            acknowledged: true,
            status: "ACTIVE",
            remarks: `Received via Transfer ${transfer.transferNo}`,
            createdBy: actor.name ?? actor.id,
          },
        });
      }
    } else if (status === "REJECTED") {
      await tx.asset.update({
        where: { id: transfer.assetId },
        data: {
          allocationStatus: transfer.asset.custodianName ? "ALLOCATED" : "AVAILABLE",
          activityLogs: {
            create: { action: "TRANSFER_REJECTED", description: `Transfer ${transfer.transferNo} rejected.`, actorName: actor.name ?? actor.id },
          },
        },
      });
    }
  };

  let result: Awaited<ReturnType<typeof decideWithPipeline>> = null;
  if (transfer.status === "PENDING_APPROVAL") {
    // Multilayer approval ("Asset Transfer" in Approval Setup): the asset only goes in
    // transit when the last stage approves; a rejection at any stage releases it.
    result = await decideWithPipeline(
      actor,
      {
        feature: "Asset Transfer",
        documentId: transfer.id,
        businessUnitId: transfer.businessUnitId,
        amount: Number(transfer.asset.netBookValue),
        comment: body.comment?.trim() || null,
      },
      nextStatus === "REJECTED" ? "reject" : "approve",
      (tx) => applyStatus(tx, nextStatus === "REJECTED" ? "REJECTED" : "IN_TRANSIT"),
    );
  } else {
    await prisma.$transaction((tx) => applyStatus(tx, nextStatus));
  }

  const updated = await prisma.assetTransfer.findUniqueOrThrow({ where: { id: transfer.id } });
  return ok({
    ...updated,
    assetTag: transfer.asset.assetTag,
    assetName: transfer.asset.assetName,
    transferDate: toIsoDate(updated.transferDate),
    receivedDate: toIsoDate(updated.receivedDate),
    createdAt: updated.createdAt.toISOString(),
    final: result?.final ?? true,
    approvalNote: result ? approvalNote(result) : null,
  });
});
