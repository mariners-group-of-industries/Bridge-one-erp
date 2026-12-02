import { badRequest, notFound } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { db } from "@/lib/prisma/client";
import { nextMonthlyDocNo, resolveOfficeNameById } from "@/lib/doc-serial";
import { approvalNote, currentStages, decideWithPipeline } from "@/lib/approval/engine";
import { assetAccess } from "@/features/assets/server/scope";
import { assertAssetInService } from "@/features/assets/server/validate";

const toIsoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export const GET = apiHandler("purchase:read", async (_request, _context, actor) => {
  const access = await assetAccess(actor);
  const prisma = db();
  const list = await prisma.assetValuation.findMany({
    where: { ...access.byAssetId },
    orderBy: { createdAt: "desc" },
  });
  // Stage each pending record is waiting on (multilayer approval, Approval Setup).
  const pending = list.filter((v) => v.status === "PENDING_APPROVAL");
  const stageMap = pending.length
    ? await currentStages("Asset Revaluation", pending.map((v) => ({ documentId: v.id, businessUnitId: v.businessUnitId, amount: Math.abs(Number(v.adjustmentAmount)) })))
    : new Map();
  return ok(
    list.map((v) => ({
      ...v,
      valuationDate: toIsoDate(v.valuationDate),
      previousNbv: Number(v.previousNbv),
      newValue: Number(v.newValue),
      adjustmentAmount: Number(v.adjustmentAmount),
      approvedAt: v.approvedAt ? v.approvedAt.toISOString() : null,
      createdAt: v.createdAt.toISOString(),
      currentStage: v.status === "PENDING_APPROVAL" ? stageMap.get(v.id) ?? null : null,
    }))
  );
});

export const POST = apiHandler("purchase:write", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const prisma = db();
  const body = (await request.json()) as Record<string, unknown>;

  const assetId = String(body.assetId ?? "").trim();
  const newValue = Number(body.newValue ?? -1);
  if (!assetId) throw badRequest("Asset is required.");
  if (newValue < 0) throw badRequest("New value must be 0 or greater.");

  const asset = await prisma.asset.findFirst({ where: { id: assetId, ...access.direct } });
  if (!asset) throw notFound("Asset not found.");
  assertAssetInService(asset, "revalued");
  if (asset.lifecycleStatus === "PENDING_DISPOSAL") throw badRequest(`Asset ${asset.assetTag} has a disposal waiting for approval.`);
  const pendingVal = await prisma.assetValuation.findFirst({ where: { assetId: asset.id, status: "PENDING_APPROVAL" }, select: { valuationNo: true } });
  if (pendingVal) throw badRequest(`Asset ${asset.assetTag} already has valuation ${pendingVal.valuationNo} waiting for approval.`);

  const previousNbv = Number(asset.netBookValue);
  const adjustmentAmount = Math.round((newValue - previousNbv) * 100) / 100;
  const valuationType = String(body.valuationType ?? (adjustmentAmount < 0 ? "IMPAIRMENT" : "REVALUATION"));

  const officeName = await resolveOfficeNameById(prisma, asset.officeId);
  const valDateInput = typeof body.valuationDate === "string" && body.valuationDate ? body.valuationDate : new Date();
  const valuationNo = await nextMonthlyDocNo("VAL", officeName, valDateInput, async (stem) =>
    (
      await prisma.assetValuation.findFirst({
        where: { valuationNo: { startsWith: stem } },
        orderBy: { valuationNo: "desc" },
        select: { valuationNo: true },
      })
    )?.valuationNo,
  );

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
  const access = await assetAccess(actor);
  const prisma = db();
  const body = (await request.json()) as { id?: string; status?: string; comment?: string };
  if (!body.id || !body.status) throw badRequest("Valuation id and status are required.");

  const rec = await prisma.assetValuation.findFirst({ where: { id: body.id, ...access.byAssetId } });
  if (!rec) throw notFound("Valuation record not found.");
  if (rec.status === "POSTED") throw badRequest("Posted valuation adjustments are immutable.");

  const jvRef = body.status === "POSTED" ? rec.valuationNo.replace(/^VAL-/, "JV-") : null;

  // Approve / reject go through Approval Setup's pipeline for "Asset Revaluation"; the record is
  // only posted (asset updated, voucher referenced) when the last stage approves.
  if (rec.status !== "PENDING_APPROVAL") throw badRequest(`This valuation is already ${rec.status.replace(/_/g, " ").toLowerCase()}.`);
  if (body.status !== "POSTED" && body.status !== "REJECTED") throw badRequest("Status must be POSTED or REJECTED.");
  const result = await decideWithPipeline(
    actor,
    {
      feature: "Asset Revaluation",
      documentId: rec.id,
      businessUnitId: rec.businessUnitId,
      amount: Math.abs(Number(rec.adjustmentAmount)),
      comment: body.comment?.trim() || null,
    },
    body.status === "REJECTED" ? "reject" : "approve",
    async (tx) => {
      await tx.assetValuation.update({
        where: { id: rec.id },
        data: {
          status: body.status,
          ...(body.status === "POSTED"
            ? { approvedBy: actor.name ?? actor.id, approvedAt: new Date(), journalVoucherRef: jvRef }
            : {}),
        },
      });

      if (body.status === "POSTED") {
        // The adjustment is measured against the book value now (depreciation may have run
        // since the request), so the asset and the ledger move by the same amount.
        const current = await tx.asset.findUniqueOrThrow({ where: { id: rec.assetId }, select: { netBookValue: true } });
        const previousNbv = Number(current.netBookValue);
        await tx.assetValuation.update({
          where: { id: rec.id },
          data: { previousNbv, adjustmentAmount: Math.round((Number(rec.newValue) - previousNbv) * 100) / 100 },
        });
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
    },
  );
  const updated = await prisma.assetValuation.findUniqueOrThrow({ where: { id: rec.id } });

  return ok({
    ...updated,
    valuationDate: toIsoDate(updated.valuationDate),
    previousNbv: Number(updated.previousNbv),
    newValue: Number(updated.newValue),
    adjustmentAmount: Number(updated.adjustmentAmount),
    approvedAt: updated.approvedAt ? updated.approvedAt.toISOString() : null,
    createdAt: updated.createdAt.toISOString(),
    final: result?.final ?? true,
    approvalNote: result ? approvalNote(result) : null,
  });
});
