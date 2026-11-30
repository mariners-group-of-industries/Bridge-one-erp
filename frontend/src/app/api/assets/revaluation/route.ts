import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { badRequest, notFound } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { db } from "@/lib/prisma/client";

const toIsoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export const GET = apiHandler("purchase:read", async (_request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  const prisma = db();
  const list = await prisma.assetValuation.findMany({
    where: { businessUnitId: { in: unitIds } },
    orderBy: { createdAt: "desc" },
  });
  return ok(
    list.map((v) => ({
      ...v,
      valuationDate: toIsoDate(v.valuationDate),
      previousNbv: Number(v.previousNbv),
      newValue: Number(v.newValue),
      adjustmentAmount: Number(v.adjustmentAmount),
      approvedAt: v.approvedAt ? v.approvedAt.toISOString() : null,
      createdAt: v.createdAt.toISOString(),
    }))
  );
});

export const POST = apiHandler("purchase:write", async (request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  const prisma = db();
  const body = (await request.json()) as Record<string, unknown>;

  const assetId = String(body.assetId ?? "").trim();
  const newValue = Number(body.newValue ?? -1);
  if (!assetId) throw badRequest("Asset is required.");
  if (newValue < 0) throw badRequest("New value must be 0 or greater.");

  const asset = await prisma.asset.findFirst({ where: { id: assetId, businessUnitId: { in: unitIds } } });
  if (!asset) throw notFound("Asset not found.");

  const previousNbv = Number(asset.netBookValue);
  const adjustmentAmount = Math.round((newValue - previousNbv) * 100) / 100;
  const valuationType = String(body.valuationType ?? (adjustmentAmount < 0 ? "IMPAIRMENT" : "REVALUATION"));

  const year = new Date().getFullYear();
  const count = await prisma.assetValuation.count();
  const valuationNo = `VAL-${year}-${String(count + 1).padStart(5, "0")}`;

  const created = await prisma.assetValuation.create({
    data: {
      businessUnitId: asset.businessUnitId,
      valuationNo,
      assetId: asset.id,
      assetTag: asset.assetTag,
      assetName: asset.assetName,
      valuationType,
      valuationDate: typeof body.valuationDate === "string" && body.valuationDate ? new Date(body.valuationDate) : new Date(),
      previousNbv,
      newValue,
      adjustmentAmount,
      valuerName: typeof body.valuerName === "string" && body.valuerName.trim() ? body.valuerName.trim() : null,
      reportReference: typeof body.reportReference === "string" && body.reportReference.trim() ? body.reportReference.trim() : null,
      status: "PENDING_APPROVAL",
      remarks: typeof body.remarks === "string" && body.remarks.trim() ? body.remarks.trim() : null,
      createdBy: actor.name ?? actor.id,
    },
  });

  return ok({
    ...created,
    valuationDate: toIsoDate(created.valuationDate),
    previousNbv: Number(created.previousNbv),
    newValue: Number(created.newValue),
    adjustmentAmount: Number(created.adjustmentAmount),
    approvedAt: null,
    createdAt: created.createdAt.toISOString(),
  });
});

export const PATCH = apiHandler("purchase:write", async (request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  const prisma = db();
  const body = (await request.json()) as { id?: string; status?: string };
  if (!body.id || !body.status) throw badRequest("Valuation id and status are required.");

  const rec = await prisma.assetValuation.findFirst({ where: { id: body.id, businessUnitId: { in: unitIds } } });
  if (!rec) throw notFound("Valuation record not found.");
  if (rec.status === "POSTED") throw badRequest("Posted valuation adjustments are immutable.");

  const jvRef = body.status === "POSTED" ? `JV-VAL-${rec.valuationNo.slice(-5)}` : null;

  const updated = await prisma.$transaction(async (tx) => {
    const u = await tx.assetValuation.update({
      where: { id: rec.id },
      data: {
        status: body.status,
        ...(body.status === "POSTED"
          ? { approvedBy: actor.name ?? actor.id, approvedAt: new Date(), journalVoucherRef: jvRef }
          : {}),
      },
    });

    if (body.status === "POSTED") {
      await tx.asset.update({
        where: { id: rec.assetId },
        data: {
          netBookValue: Number(rec.newValue),
          updatedBy: actor.name ?? actor.id,
          activityLogs: {
            create: {
              action: rec.valuationType,
              description: `${rec.valuationType} (${rec.valuationNo}) posted: NBV adjusted from ৳${Number(rec.previousNbv).toLocaleString("en-IN")} to ৳${Number(rec.newValue).toLocaleString("en-IN")} · ${jvRef}.`,
              actorName: actor.name ?? actor.id,
            },
          },
        },
      });
    }
    return u;
  });

  return ok({
    ...updated,
    valuationDate: toIsoDate(updated.valuationDate),
    previousNbv: Number(updated.previousNbv),
    newValue: Number(updated.newValue),
    adjustmentAmount: Number(updated.adjustmentAmount),
    approvedAt: updated.approvedAt ? updated.approvedAt.toISOString() : null,
    createdAt: updated.createdAt.toISOString(),
  });
});
