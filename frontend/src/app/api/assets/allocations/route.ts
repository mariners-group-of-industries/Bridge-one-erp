import { badRequest, notFound } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { db } from "@/lib/prisma/client";
import { recordRequisitionFulfilment } from "@/features/assets/server/requisition";
import { assetAccess } from "@/features/assets/server/scope";
import { assertLocationInOffice } from "@/features/assets/server/validate";

const toIsoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export const GET = apiHandler("purchase:read", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const prisma = db();
  const { searchParams } = new URL(request.url);
  const status = searchParams.get("status") || undefined;

  const list = await prisma.assetAssignment.findMany({
    where: {
      ...access.viaAsset,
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
  const access = await assetAccess(actor);
  const prisma = db();
  const body = (await request.json()) as Record<string, unknown>;

  // One or more assets handed to the same custodian ("assetIds"; "assetId" for one).
  const assetIds = [
    ...new Set(
      (Array.isArray(body.assetIds) ? body.assetIds : [body.assetId])
        .map((id) => String(id ?? "").trim())
        .filter(Boolean),
    ),
  ];
  const employeeName = String(body.employeeName ?? "").trim();
  if (!assetIds.length) throw badRequest("Select at least one asset.");
  if (!employeeName) throw badRequest("Employee / Custodian name is required.");

  const assets = await prisma.asset.findMany({ where: { id: { in: assetIds }, ...access.direct } });
  if (assets.length !== assetIds.length) throw notFound("One of the selected assets was not found.");
  for (const asset of assets) {
    if (asset.lifecycleStatus === "DISPOSED" || asset.lifecycleStatus === "WRITTEN_OFF" || asset.lifecycleStatus === "PENDING_DISPOSAL") {
      throw badRequest(`Asset ${asset.assetTag} cannot be allocated while ${asset.lifecycleStatus.replace(/_/g, " ")}.`);
    }
    if (asset.allocationStatus === "ALLOCATED") {
      throw badRequest(`Asset ${asset.assetTag} is already allocated to ${asset.custodianName ?? "another custodian"}. Return or transfer it first.`);
    }
    if (asset.allocationStatus === "IN_TRANSIT") {
      throw badRequest(`Asset ${asset.assetTag} is currently in transit. Complete or reject the pending transfer first.`);
    }
  }

  const employeeId = typeof body.employeeId === "string" && body.employeeId ? body.employeeId : null;
  const assignedDate = typeof body.assignedDate === "string" && body.assignedDate ? new Date(body.assignedDate) : new Date();
  const expectedReturnDate =
    typeof body.expectedReturnDate === "string" && body.expectedReturnDate ? new Date(body.expectedReturnDate) : null;
  if (expectedReturnDate && expectedReturnDate < assignedDate) throw badRequest("Expected return date cannot be before the assignment date.");
  const chosenCondition = typeof body.handoverCondition === "string" && body.handoverCondition ? body.handoverCondition : null;
  const department = typeof body.department === "string" && body.department.trim() ? body.department.trim() : null;
  const chosenLocationId = typeof body.locationId === "string" && body.locationId ? body.locationId : null;
  // The location must be in the office of every asset handed over.
  for (const asset of assets) await assertLocationInOffice(chosenLocationId, asset.officeId);
  const locationName = typeof body.locationName === "string" && body.locationName.trim() ? body.locationName.trim() : null;
  const requisitionId = typeof body.requisitionId === "string" && body.requisitionId.trim() ? body.requisitionId.trim() : null;
  const accessories = typeof body.accessories === "string" && body.accessories.trim() ? body.accessories.trim() : null;
  const remarks = typeof body.remarks === "string" && body.remarks.trim() ? body.remarks.trim() : null;

  const created = await prisma.$transaction(async (tx) => {
    const reqRec = requisitionId
      ? await tx.assetRequisition.findFirst({ where: { id: requisitionId, ...access.direct } })
      : null;

    const records = [];
    for (const asset of assets) {
      const handoverCondition = chosenCondition ?? asset.physicalCondition;
      const locationId = chosenLocationId ?? asset.locationId;
      // Guarded claim: fails if someone allocated or moved the asset since it was read.
      const claimed = await tx.asset.updateMany({
        where: { id: asset.id, allocationStatus: { notIn: ["ALLOCATED", "IN_TRANSIT"] } },
        data: {
          allocationStatus: "ALLOCATED",
          custodianEmployeeId: employeeId,
          custodianName: employeeName,
          ...(department ? { department } : {}),
          ...(locationId ? { locationId } : {}),
          physicalCondition: handoverCondition,
          updatedBy: actor.name ?? actor.id,
        },
      });
      if (!claimed.count) throw badRequest(`Asset ${asset.assetTag} was just allocated or moved by someone else. Refresh and try again.`);

      records.push(
        await tx.assetAssignment.create({
          data: {
            businessUnitId: asset.businessUnitId,
            assetId: asset.id,
            employeeId,
            employeeName,
            department,
            locationId,
            locationName,
            assignedDate,
            expectedReturnDate,
            handoverCondition,
            accessories,
            acknowledged: Boolean(body.acknowledged),
            status: "ACTIVE",
            remarks,
            createdBy: actor.name ?? actor.id,
          },
        }),
      );
      await tx.assetActivityLog.create({
        data: {
          assetId: asset.id,
          action: "ALLOCATED",
          description: `Assigned to ${employeeName}${department ? ` (${department})` : ""} in ${handoverCondition} condition${reqRec ? ` (Requisition ${reqRec.requisitionNo})` : ""}.`,
          actorName: actor.name ?? actor.id,
        },
      });
    }

    // Counts the allocated assets against the requisition lines (by category); it is
    // fulfilled once every line has been given in full.
    if (reqRec && reqRec.status !== "FULFILLED") {
      await recordRequisitionFulfilment(tx, reqRec.id, assets.map((a) => ({ categoryId: a.categoryId })), actor.name ?? actor.id);
    }

    return records;
  });

  const byId = new Map(assets.map((a) => [a.id, a]));
  const rows = created.map((rec) => ({
    ...rec,
    assetTag: byId.get(rec.assetId)?.assetTag ?? "",
    assetName: byId.get(rec.assetId)?.assetName ?? "",
    assignedDate: toIsoDate(rec.assignedDate),
    expectedReturnDate: toIsoDate(rec.expectedReturnDate),
    returnedDate: null,
    createdAt: rec.createdAt.toISOString(),
  }));
  // A single-asset request keeps its old single-record response.
  return ok(Array.isArray(body.assetIds) ? rows : rows[0]);
});

/** Process an Asset Return (check-in from custodian). */
export const PATCH = apiHandler("purchase:write", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const prisma = db();
  const body = (await request.json()) as Record<string, unknown>;

  // One or more assets checked in at once ("items"; "assignmentId" + condition for one).
  type ItemInput = { assignmentId?: unknown; returnCondition?: unknown; damageNotes?: unknown };
  const rawItems: ItemInput[] = Array.isArray(body.items)
    ? (body.items as ItemInput[])
    : [{ assignmentId: body.assignmentId, returnCondition: body.returnCondition, damageNotes: body.damageNotes }];
  const items = rawItems
    .map((i) => ({
      assignmentId: String(i?.assignmentId ?? "").trim(),
      returnCondition: typeof i?.returnCondition === "string" && i.returnCondition ? i.returnCondition : "GOOD",
      damageNotes: typeof i?.damageNotes === "string" && i.damageNotes.trim() ? i.damageNotes.trim() : null,
    }))
    .filter((i) => i.assignmentId);
  if (!items.length) throw badRequest("Select at least one allocated asset to return.");
  if (new Set(items.map((i) => i.assignmentId)).size !== items.length) throw badRequest("The same assignment is listed twice.");

  const assignments = await prisma.assetAssignment.findMany({
    where: { id: { in: items.map((i) => i.assignmentId) }, ...access.viaAsset },
    include: { asset: true },
  });
  if (assignments.length !== items.length) throw notFound("Assignment record not found.");
  const byId = new Map(assignments.map((a) => [a.id, a]));

  const returnedDate = typeof body.returnedDate === "string" && body.returnedDate ? new Date(body.returnedDate) : new Date();
  for (const a of assignments) {
    // Only a live assignment can be returned (not one already returned or transferred on).
    if (a.status !== "ACTIVE") throw badRequest(`Asset ${a.asset.assetTag} is not currently allocated (${a.status.toLowerCase()}).`);
    if (returnedDate < a.assignedDate) throw badRequest(`Asset ${a.asset.assetTag}: the return date is before it was assigned.`);
  }
  const receivingOfficer =
    typeof body.receivingOfficer === "string" && body.receivingOfficer.trim()
      ? body.receivingOfficer.trim()
      : actor.name ?? actor.id;

  const updated = await prisma.$transaction(async (tx) => {
    const records = [];
    for (const item of items) {
      const assignment = byId.get(item.assignmentId)!;
      // Guarded: fails if the assignment was returned or transferred since it was read.
      const done = await tx.assetAssignment.updateMany({
        where: { id: assignment.id, status: "ACTIVE" },
        data: { status: "RETURNED", returnedDate, returnCondition: item.returnCondition, damageNotes: item.damageNotes, receivingOfficer },
      });
      if (!done.count) throw badRequest(`Asset ${assignment.asset.assetTag} was just returned or transferred by someone else. Refresh and try again.`);

      await tx.asset.update({
        where: { id: assignment.assetId },
        data: {
          allocationStatus: "AVAILABLE",
          custodianEmployeeId: null,
          custodianName: null,
          physicalCondition: item.returnCondition,
          updatedBy: actor.name ?? actor.id,
          activityLogs: {
            create: {
              action: "RETURNED",
              description: `Returned by ${assignment.employeeName} (Condition: ${item.returnCondition}, Received by: ${receivingOfficer})${item.damageNotes ? ` — Notes: ${item.damageNotes}` : ""}.`,
              actorName: actor.name ?? actor.id,
            },
          },
        },
      });
      records.push(await tx.assetAssignment.findUniqueOrThrow({ where: { id: assignment.id } }));
    }
    return records;
  });

  const rows = updated.map((rec) => ({
    ...rec,
    assetTag: byId.get(rec.id)?.asset.assetTag ?? "",
    assetName: byId.get(rec.id)?.asset.assetName ?? "",
    assignedDate: toIsoDate(rec.assignedDate),
    expectedReturnDate: toIsoDate(rec.expectedReturnDate),
    returnedDate: toIsoDate(rec.returnedDate),
    createdAt: rec.createdAt.toISOString(),
  }));
  // A single-asset request keeps its old single-record response.
  return ok(Array.isArray(body.items) ? rows : rows[0]);
});
