import { badRequest, notFound } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { db } from "@/lib/prisma/client";
import { nextMonthlyDocNo } from "@/lib/doc-serial";
import { assertOfficeAccess, assetAccess } from "@/features/assets/server/scope";
import { assertLocationInOffice } from "@/features/assets/server/validate";

const toIsoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export const GET = apiHandler("purchase:read", async (_request, _context, actor) => {
  const access = await assetAccess(actor);
  const prisma = db();
  const audits = await prisma.assetAudit.findMany({
    where: { ...access.direct },
    include: { items: { orderBy: { assetTag: "asc" } } },
    orderBy: { createdAt: "desc" },
  });

  return ok(
    audits.map((a) => ({
      ...a,
      auditDate: toIsoDate(a.auditDate),
      createdAt: a.createdAt.toISOString(),
      items: a.items.map((it) => ({
        ...it,
        verifiedAt: it.verifiedAt ? it.verifiedAt.toISOString() : null,
      })),
    }))
  );
});

/** Create a Physical Audit session & auto-populate all assets matching the chosen office/location. */
export const POST = apiHandler("purchase:write", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const unitIds = access.unitIds;
  if (!unitIds.length) throw badRequest("No business unit assigned.");
  const prisma = db();
  const body = (await request.json()) as Record<string, unknown>;

  const title = String(body.title ?? "").trim();
  if (!title) throw badRequest("Audit session title is required.");

  const businessUnitId = unitIds[0];
  const officeId = typeof body.officeId === "string" && body.officeId ? body.officeId : null;
  assertOfficeAccess(access, officeId);
  const locationId = typeof body.locationId === "string" && body.locationId ? body.locationId : null;
  await assertLocationInOffice(locationId, officeId);

  const [office, location, scopedAssets] = await Promise.all([
    officeId ? prisma.office.findUnique({ where: { id: officeId }, select: { name: true } }) : null,
    locationId ? prisma.assetLocation.findUnique({ where: { id: locationId }, select: { name: true } }) : null,
    prisma.asset.findMany({
      where: {
        ...access.direct,
        businessUnitId,
        lifecycleStatus: { notIn: ["DISPOSED", "WRITTEN_OFF"] },
        ...(officeId ? { officeId } : {}),
        ...(locationId ? { locationId } : {}),
      },
      include: { location: { select: { name: true } } },
      orderBy: { assetTag: "asc" },
    }),
  ]);

  const auditDateInput = typeof body.auditDate === "string" && body.auditDate ? body.auditDate : new Date();
  const auditNo = await nextMonthlyDocNo("AUD", office?.name, auditDateInput, async (stem) =>
    (
      await prisma.assetAudit.findFirst({
        where: { auditNo: { startsWith: stem } },
        orderBy: { auditNo: "desc" },
        select: { auditNo: true },
      })
    )?.auditNo,
  );

  const created = await prisma.assetAudit.create({
    data: {
      businessUnitId,
      auditNo,
      title,
      officeId,
      officeName: office?.name ?? "All Branches",
      locationId,
      locationName: location?.name ?? "All Locations",
      auditDate: typeof body.auditDate === "string" && body.auditDate ? new Date(body.auditDate) : new Date(),
      auditorName: typeof body.auditorName === "string" && body.auditorName.trim() ? body.auditorName.trim() : actor.name ?? "Auditor",
      status: "IN_PROGRESS",
      remarks: typeof body.remarks === "string" && body.remarks.trim() ? body.remarks.trim() : null,
      items: {
        create: scopedAssets.map((a) => ({
          assetId: a.id,
          assetTag: a.assetTag,
          assetName: a.assetName,
          expectedLocation: a.location?.name ?? office?.name ?? null,
          expectedCustodian: a.custodianName,
          result: "PENDING_VERIFICATION",
          physicalCondition: a.physicalCondition,
        })),
      },
    },
    include: { items: true },
  });

  return ok({
    ...created,
    auditDate: toIsoDate(created.auditDate),
    createdAt: created.createdAt.toISOString(),
    items: created.items.map((it) => ({ ...it, verifiedAt: null })),
  });
});

/** Verify an individual audit item or finalize an audit session. */
const AUDIT_RESULTS = ["PENDING_VERIFICATION", "VERIFIED", "LOCATION_MISMATCH", "CUSTODIAN_MISMATCH", "DAMAGED", "MISSING", "UNREGISTERED"];

export const PATCH = apiHandler("purchase:write", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const unitIds = access.unitIds;
  const prisma = db();
  const body = (await request.json()) as {
    auditId?: string;
    auditStatus?: string;
    itemId?: string;
    result?: string;
    physicalCondition?: string;
    remarks?: string;
  };

  if (body.itemId && body.result) {
    const item = await prisma.assetAuditItem.findUnique({
      where: { id: body.itemId },
      include: { audit: true },
    });
    if (!item || !unitIds.includes(item.audit.businessUnitId) || !access.canUseOffice(item.audit.officeId)) throw notFound("Audit item not found.");
    if (item.audit.status !== "IN_PROGRESS") throw badRequest(`Audit ${item.audit.auditNo} is ${item.audit.status.toLowerCase()}; its results are final.`);
    if (!AUDIT_RESULTS.includes(body.result)) throw badRequest(`Unknown audit result "${body.result}".`);

    const updated = await prisma.assetAuditItem.update({
      where: { id: item.id },
      data: {
        result: body.result,
        ...(body.physicalCondition ? { physicalCondition: body.physicalCondition } : {}),
        ...(typeof body.remarks === "string" ? { remarks: body.remarks.trim() || null } : {}),
        verifiedAt: new Date(),
      },
    });

    if (item.assetId) {
      const syncedCondition = body.physicalCondition || (body.result === "DAMAGED" ? "DAMAGED" : undefined);
      if (syncedCondition) {
        await prisma.asset.update({
          where: { id: item.assetId },
          data: { physicalCondition: syncedCondition, updatedBy: actor.name ?? actor.id },
        });
      }
      await prisma.assetActivityLog.create({
        data: {
          assetId: item.assetId,
          action: "AUDIT_VERIFIED",
          description: `Audit ${item.audit.auditNo}: marked ${body.result.replace(/_/g, " ")}${syncedCondition ? ` (${syncedCondition})` : ""}.`,
          actorName: actor.name ?? actor.id,
        },
      });
    }

    return ok({ ...updated, verifiedAt: updated.verifiedAt?.toISOString() ?? null });
  }

  if (body.auditId && body.auditStatus) {
    const audit = await prisma.assetAudit.findFirst({
      where: { id: body.auditId, ...access.direct },
    });
    if (!audit) throw notFound("Audit session not found.");
    if (!["IN_PROGRESS", "COMPLETED", "CANCELLED"].includes(body.auditStatus)) throw badRequest(`Unknown audit status "${body.auditStatus}".`);
    if (audit.status !== "IN_PROGRESS") throw badRequest(`Audit ${audit.auditNo} is already ${audit.status.toLowerCase()}.`);
    const updated = await prisma.assetAudit.update({
      where: { id: audit.id },
      data: { status: body.auditStatus },
    });
    return ok({ ...updated, auditDate: toIsoDate(updated.auditDate), createdAt: updated.createdAt.toISOString() });
  }

  throw badRequest("Provide itemId+result or auditId+auditStatus.");
});
