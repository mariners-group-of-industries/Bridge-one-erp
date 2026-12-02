import { badRequest, notFound } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { db } from "@/lib/prisma/client";
import { nextMonthlyDocNo, resolveOfficeNameById } from "@/lib/doc-serial";
import { assertAssetInService, nonNegative } from "@/features/assets/server/validate";
import { approvalNote, currentStages, decideWithPipeline } from "@/lib/approval/engine";
import { assetAccess } from "@/features/assets/server/scope";

const toIsoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export const GET = apiHandler("purchase:read", async (_request, _context, actor) => {
  const access = await assetAccess(actor);
  const prisma = db();
  const list = await prisma.assetCapitalization.findMany({
    where: { ...access.byAssetId },
    orderBy: { createdAt: "desc" },
  });
  // Stage each pending record is waiting on (multilayer approval, Approval Setup).
  const pending = list.filter((c) => c.status === "PENDING_APPROVAL");
  const stageMap = pending.length
    ? await currentStages("Asset Capitalization", pending.map((c) => ({ documentId: c.id, businessUnitId: c.businessUnitId, amount: Number(c.capitalizedValue) })))
    : new Map();
  return ok(
    list.map((c) => ({
      ...c,
      capitalizationDate: toIsoDate(c.capitalizationDate),
      availableForUseDate: toIsoDate(c.availableForUseDate),
      acquisitionCost: Number(c.acquisitionCost),
      additionalCosts: Number(c.additionalCosts),
      capitalizedValue: Number(c.capitalizedValue),
      approvedAt: c.approvedAt ? c.approvedAt.toISOString() : null,
      createdAt: c.createdAt.toISOString(),
      currentStage: c.status === "PENDING_APPROVAL" ? stageMap.get(c.id) ?? null : null,
    }))
  );
});

export const POST = apiHandler("purchase:write", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const prisma = db();
  const body = (await request.json()) as Record<string, unknown>;

  const assetId = String(body.assetId ?? "").trim();
  if (!assetId) throw badRequest("Asset is required.");

  const asset = await prisma.asset.findFirst({ where: { id: assetId, ...access.direct } });
  if (!asset) throw notFound("Asset not found.");
  assertAssetInService(asset, "capitalized");

  // One capitalization at a time per asset; once capitalized, later ones add improvement costs only.
  const pendingCap = await prisma.assetCapitalization.findFirst({ where: { assetId: asset.id, status: "PENDING_APPROVAL" }, select: { capitalizationNo: true } });
  if (pendingCap) throw badRequest(`Asset ${asset.assetTag} already has capitalization ${pendingCap.capitalizationNo} waiting for approval.`);
  const alreadyCapitalized = (await prisma.assetCapitalization.count({ where: { assetId: asset.id, status: "POSTED" } })) > 0;
  if (alreadyCapitalized && Number(body.acquisitionCost || 0) > 0) {
    throw badRequest(`Asset ${asset.assetTag} is already capitalized; enter only the additional (improvement) costs.`);
  }
  const acquisitionCost = alreadyCapitalized ? 0 : nonNegative(body.acquisitionCost, "Acquisition cost", Number(asset.purchaseCost) || 0);
  const additionalCosts = nonNegative(body.additionalCosts, "Additional costs");
  const capitalizedValue = Math.round((acquisitionCost + additionalCosts) * 100) / 100;
  if (capitalizedValue <= 0) throw badRequest("Capitalized value must be more than 0.");

  const officeName = await resolveOfficeNameById(prisma, asset.officeId);
  const capDateInput = typeof body.capitalizationDate === "string" && body.capitalizationDate ? body.capitalizationDate : new Date();
  const capitalizationNo = await nextMonthlyDocNo("CAP", officeName, capDateInput, async (stem) =>
    (
      await prisma.assetCapitalization.findFirst({
        where: { capitalizationNo: { startsWith: stem } },
        orderBy: { capitalizationNo: "desc" },
        select: { capitalizationNo: true },
      })
    )?.capitalizationNo,
  );

  const created = await prisma.assetCapitalization.create({
    data: {
      businessUnitId: asset.businessUnitId,
      capitalizationNo,
      assetId: asset.id,
      assetTag: asset.assetTag,
      assetName: asset.assetName,
      capitalizationDate: typeof body.capitalizationDate === "string" && body.capitalizationDate ? new Date(body.capitalizationDate) : new Date(),
      availableForUseDate: typeof body.availableForUseDate === "string" && body.availableForUseDate ? new Date(body.availableForUseDate) : null,
      isCwip: Boolean(body.isCwip),
      acquisitionCost,
      additionalCosts,
      capitalizedValue,
      glAssetAccount: typeof body.glAssetAccount === "string" && body.glAssetAccount.trim() ? body.glAssetAccount.trim() : "1500 - Fixed Assets",
      glClearingAccount: typeof body.glClearingAccount === "string" && body.glClearingAccount.trim() ? body.glClearingAccount.trim() : "2100 - GRNI / Clearing",
      status: "PENDING_APPROVAL",
      remarks: typeof body.remarks === "string" && body.remarks.trim() ? body.remarks.trim() : null,
      createdBy: actor.name ?? actor.id,
    },
  });

  return ok({
    ...created,
    capitalizationDate: toIsoDate(created.capitalizationDate),
    availableForUseDate: toIsoDate(created.availableForUseDate),
    acquisitionCost: Number(created.acquisitionCost),
    additionalCosts: Number(created.additionalCosts),
    capitalizedValue: Number(created.capitalizedValue),
    approvedAt: null,
    createdAt: created.createdAt.toISOString(),
  });
});

export const PATCH = apiHandler("purchase:write", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const prisma = db();
  const body = (await request.json()) as { id?: string; status?: string; comment?: string };
  if (!body.id || !body.status) throw badRequest("Capitalization id and status are required.");

  const rec = await prisma.assetCapitalization.findFirst({
    where: { id: body.id, ...access.byAssetId },
  });
  if (!rec) throw notFound("Capitalization record not found.");
  if (rec.status === "POSTED") throw badRequest("Posted capitalization records are immutable.");

  const jvRef = body.status === "POSTED" ? rec.capitalizationNo.replace(/^CAP-/, "JV-") : null;

  // Approve / reject go through Approval Setup's pipeline for "Asset Capitalization"; the record is
  // only posted (asset updated, voucher referenced) when the last stage approves.
  if (rec.status !== "PENDING_APPROVAL") throw badRequest(`This capitalization is already ${rec.status.replace(/_/g, " ").toLowerCase()}.`);
  if (body.status !== "POSTED" && body.status !== "REJECTED") throw badRequest("Status must be POSTED or REJECTED.");
  const result = await decideWithPipeline(
    actor,
    {
      feature: "Asset Capitalization",
      documentId: rec.id,
      businessUnitId: rec.businessUnitId,
      amount: Number(rec.capitalizedValue),
      comment: body.comment?.trim() || null,
    },
    body.status === "REJECTED" ? "reject" : "approve",
    async (tx) => {
      await tx.assetCapitalization.update({
        where: { id: rec.id },
        data: {
          status: body.status,
          ...(body.status === "POSTED"
            ? { approvedBy: actor.name ?? actor.id, approvedAt: new Date(), journalVoucherRef: jvRef }
            : {}),
        },
      });

      if (body.status === "POSTED") {
        const asset = await tx.asset.findUnique({ where: { id: rec.assetId } });
        if (asset) {
          const capVal = Number(rec.capitalizedValue);
          // A later capitalization adds to the cost and book value; the first one sets them.
          const earlier = await tx.assetCapitalization.count({ where: { assetId: asset.id, status: "POSTED", id: { not: rec.id } } });
          const newCost = earlier ? Math.round((Number(asset.capitalizedCost) + capVal) * 100) / 100 : capVal;
          const nbv = earlier
            ? Math.round((Number(asset.netBookValue) + capVal) * 100) / 100
            : Math.max(0, capVal - Number(asset.accumulatedDepreciation));
          await tx.asset.update({
            where: { id: asset.id },
            data: {
              ...(earlier ? {} : { capitalizationDate: rec.capitalizationDate, availableForUseDate: rec.availableForUseDate }),
              capitalizedCost: newCost,
              netBookValue: nbv,
              lifecycleStatus: "ACTIVE",
              updatedBy: actor.name ?? actor.id,
              activityLogs: {
                create: {
                  action: "CAPITALIZED",
                  description: `Capitalized (${rec.capitalizationNo}) for ৳${capVal.toLocaleString("en-IN")} · GL Voucher: ${jvRef}.`,
                  actorName: actor.name ?? actor.id,
                },
              },
            },
          });
        }
      }
    },
  );
  const updated = await prisma.assetCapitalization.findUniqueOrThrow({ where: { id: rec.id } });

  return ok({
    ...updated,
    capitalizationDate: toIsoDate(updated.capitalizationDate),
    availableForUseDate: toIsoDate(updated.availableForUseDate),
    acquisitionCost: Number(updated.acquisitionCost),
    additionalCosts: Number(updated.additionalCosts),
    capitalizedValue: Number(updated.capitalizedValue),
    approvedAt: updated.approvedAt ? updated.approvedAt.toISOString() : null,
    createdAt: updated.createdAt.toISOString(),
    final: result?.final ?? true,
    approvalNote: result ? approvalNote(result) : null,
  });
});
