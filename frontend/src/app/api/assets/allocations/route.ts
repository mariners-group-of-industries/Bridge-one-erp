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

  const list = await prisma.assetAssignment.findMany({
    where: {
      businessUnitId: { in: unitIds },
      ...(status ? { status } : {}),
    },
    include: { asset: { select: { assetTag: true, assetName: true } } },
    orderBy: { createdAt: "desc" },
  });

  return ok(
    list.map((a) => ({
      id: a.id,
      assetId: a.assetId,
      assetTag: a.asset.assetTag,
      assetName: a.asset.assetName,
      employeeId: a.employeeId,
      employeeName: a.employeeName,
      department: a.department,
      locationId: a.locationId,
      locationName: a.locationName,
      assignedDate: toIsoDate(a.assignedDate),
      expectedReturnDate: toIsoDate(a.expectedReturnDate),
      returnedDate: toIsoDate(a.returnedDate),
      handoverCondition: a.handoverCondition,
      returnCondition: a.returnCondition,
      accessories: a.accessories,
      damageNotes: a.damageNotes,
      receivingOfficer: a.receivingOfficer,
      acknowledged: a.acknowledged,
      status: a.status,
      remarks: a.remarks,
      createdBy: a.createdBy,
      createdAt: a.createdAt.toISOString(),
    }))
  );
});

/** Assign an available asset to an employee / department / location. */
export const POST = apiHandler("purchase:write", async (request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  const prisma = db();
  const body = (await request.json()) as Record<string, unknown>;

  const assetId = String(body.assetId ?? "").trim();
  const employeeName = String(body.employeeName ?? "").trim();
  if (!assetId) throw badRequest("Asset is required.");
  if (!employeeName) throw badRequest("Employee / Custodian name is required.");

  const asset = await prisma.asset.findFirst({
    where: { id: assetId, businessUnitId: { in: unitIds } },
  });
  if (!asset) throw notFound("Asset not found.");
  if (asset.allocationStatus === "ALLOCATED") {
    throw badRequest(`Asset ${asset.assetTag} is already allocated to ${asset.custodianName ?? "another custodian"}. Return or transfer it first.`);
  }

  const assignedDate = typeof body.assignedDate === "string" && body.assignedDate ? new Date(body.assignedDate) : new Date();
  const expectedReturnDate =
    typeof body.expectedReturnDate === "string" && body.expectedReturnDate ? new Date(body.expectedReturnDate) : null;
  const handoverCondition = typeof body.handoverCondition === "string" && body.handoverCondition ? body.handoverCondition : asset.physicalCondition;
  const department = typeof body.department === "string" && body.department.trim() ? body.department.trim() : null;
  const locationId = typeof body.locationId === "string" && body.locationId ? body.locationId : asset.locationId;
  const locationName = typeof body.locationName === "string" && body.locationName.trim() ? body.locationName.trim() : null;

  const created = await prisma.$transaction(async (tx) => {
    const rec = await tx.assetAssignment.create({
      data: {
        businessUnitId: asset.businessUnitId,
        assetId: asset.id,
        employeeId: typeof body.employeeId === "string" && body.employeeId ? body.employeeId : null,
        employeeName,
        department,
        locationId,
        locationName,
        assignedDate,
        expectedReturnDate,
        handoverCondition,
        accessories: typeof body.accessories === "string" && body.accessories.trim() ? body.accessories.trim() : null,
        acknowledged: Boolean(body.acknowledged),
        status: "ACTIVE",
        remarks: typeof body.remarks === "string" && body.remarks.trim() ? body.remarks.trim() : null,
        createdBy: actor.name ?? actor.id,
      },
    });

    await tx.asset.update({
      where: { id: asset.id },
      data: {
        allocationStatus: "ALLOCATED",
        custodianEmployeeId: typeof body.employeeId === "string" && body.employeeId ? body.employeeId : null,
        custodianName: employeeName,
        ...(department ? { department } : {}),
        ...(locationId ? { locationId } : {}),
        physicalCondition: handoverCondition,
        updatedBy: actor.name ?? actor.id,
        activityLogs: {
          create: {
            action: "ALLOCATED",
            description: `Assigned to ${employeeName}${department ? ` (${department})` : ""} in ${handoverCondition} condition.`,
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
    assignedDate: toIsoDate(created.assignedDate),
    expectedReturnDate: toIsoDate(created.expectedReturnDate),
    returnedDate: null,
    createdAt: created.createdAt.toISOString(),
  });
});

/** Process an Asset Return (check-in from custodian). */
export const PATCH = apiHandler("purchase:write", async (request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  const prisma = db();
  const body = (await request.json()) as Record<string, unknown>;

  const assignmentId = String(body.assignmentId ?? "").trim();
  if (!assignmentId) throw badRequest("Assignment ID is required.");

  const assignment = await prisma.assetAssignment.findFirst({
    where: { id: assignmentId, businessUnitId: { in: unitIds } },
    include: { asset: true },
  });
  if (!assignment) throw notFound("Assignment record not found.");
  if (assignment.status === "RETURNED") throw badRequest("This asset assignment is already returned.");

  const returnedDate = typeof body.returnedDate === "string" && body.returnedDate ? new Date(body.returnedDate) : new Date();
  const returnCondition = typeof body.returnCondition === "string" && body.returnCondition ? body.returnCondition : "GOOD";
  const damageNotes = typeof body.damageNotes === "string" && body.damageNotes.trim() ? body.damageNotes.trim() : null;
  const receivingOfficer =
    typeof body.receivingOfficer === "string" && body.receivingOfficer.trim()
      ? body.receivingOfficer.trim()
      : actor.name ?? actor.id;

  const updated = await prisma.$transaction(async (tx) => {
    const rec = await tx.assetAssignment.update({
      where: { id: assignment.id },
      data: {
        status: "RETURNED",
        returnedDate,
        returnCondition,
        damageNotes,
        receivingOfficer,
      },
    });

    await tx.asset.update({
      where: { id: assignment.assetId },
      data: {
        allocationStatus: "AVAILABLE",
        custodianEmployeeId: null,
        custodianName: null,
        physicalCondition: returnCondition,
        updatedBy: actor.name ?? actor.id,
        activityLogs: {
          create: {
            action: "RETURNED",
            description: `Returned by ${assignment.employeeName} (Condition: ${returnCondition}, Received by: ${receivingOfficer})${damageNotes ? ` — Notes: ${damageNotes}` : ""}.`,
            actorName: actor.name ?? actor.id,
          },
        },
      },
    });

    return rec;
  });

  return ok({
    ...updated,
    assetTag: assignment.asset.assetTag,
    assetName: assignment.asset.assetName,
    assignedDate: toIsoDate(updated.assignedDate),
    expectedReturnDate: toIsoDate(updated.expectedReturnDate),
    returnedDate: toIsoDate(updated.returnedDate),
    createdAt: updated.createdAt.toISOString(),
  });
});
