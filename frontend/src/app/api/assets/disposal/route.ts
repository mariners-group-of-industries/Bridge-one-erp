import { badRequest, notFound } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { db } from "@/lib/prisma/client";
import { nextMonthlyDocNo, resolveOfficeNameById } from "@/lib/doc-serial";
import { nonNegative } from "@/features/assets/server/validate";
import { approvalNote, currentStages, decideWithPipeline } from "@/lib/approval/engine";
import { assetAccess } from "@/features/assets/server/scope";

const toIsoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export const GET = apiHandler("purchase:read", async (_request, _context, actor) => {
  const access = await assetAccess(actor);
  const prisma = db();
  const list = await prisma.assetDisposal.findMany({
    where: { ...access.byAssetId },
    orderBy: { createdAt: "desc" },
  });
  // Stage each pending record is waiting on (multilayer approval, Approval Setup).
  const pending = list.filter((d) => d.status === "PENDING_APPROVAL");
  const stageMap = pending.length
    ? await currentStages("Asset Disposal", pending.map((d) => ({ documentId: d.id, businessUnitId: d.businessUnitId, amount: Number(d.netBookValue) })))
    : new Map();
  return ok(
    list.map((d) => ({
      ...d,
      disposalDate: toIsoDate(d.disposalDate),
      netBookValue: Number(d.netBookValue),
      saleProceeds: Number(d.saleProceeds),
      disposalExpenses: Number(d.disposalExpenses),
      gainOrLoss: Number(d.gainOrLoss),
      approvedAt: d.approvedAt ? d.approvedAt.toISOString() : null,
      createdAt: d.createdAt.toISOString(),
      currentStage: d.status === "PENDING_APPROVAL" ? stageMap.get(d.id) ?? null : null,
    }))
  );
});

export const POST = apiHandler("purchase:write", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const prisma = db();
  const body = (await request.json()) as Record<string, unknown>;

  const assetId = String(body.assetId ?? "").trim();
  const disposalReason = String(body.disposalReason ?? "").trim();
  if (!assetId) throw badRequest("Asset is required.");
  if (!disposalReason) throw badRequest("Disposal reason is required.");

  const asset = await prisma.asset.findFirst({ where: { id: assetId, ...access.direct } });
  if (!asset) throw notFound("Asset not found.");
  if (asset.lifecycleStatus === "DISPOSED" || asset.lifecycleStatus === "WRITTEN_OFF") {
    throw badRequest(`Asset ${asset.assetTag} is already ${asset.lifecycleStatus}.`);
  }

  const netBookValue = Number(asset.netBookValue);
  if (asset.lifecycleStatus === "PENDING_DISPOSAL") throw badRequest(`Asset ${asset.assetTag} already has a disposal waiting for approval.`);
  // A transfer on the way would otherwise move a disposed asset when received.
  if (asset.allocationStatus === "IN_TRANSIT") throw badRequest(`Asset ${asset.assetTag} is in transit; complete or reject the transfer before disposing of it.`);
  const saleProceeds = nonNegative(body.saleProceeds, "Sale proceeds");
  const disposalExpenses = nonNegative(body.disposalExpenses, "Disposal expenses");
  // Gain / Loss = Net Disposal Proceeds - Net Book Value
  const gainOrLoss = Math.round((saleProceeds - disposalExpenses - netBookValue) * 100) / 100;

  const officeName = await resolveOfficeNameById(prisma, asset.officeId);
  const dispDateInput = typeof body.disposalDate === "string" && body.disposalDate ? body.disposalDate : new Date();
  const disposalNo = await nextMonthlyDocNo("DSP", officeName, dispDateInput, async (stem) =>
    (
      await prisma.assetDisposal.findFirst({
        where: { disposalNo: { startsWith: stem } },
        orderBy: { disposalNo: "desc" },
        select: { disposalNo: true },
      })
    )?.disposalNo,
  );

  const created = await prisma.$transaction(async (tx) => {
    const rec = await tx.assetDisposal.create({
      data: {
        businessUnitId: asset.businessUnitId,
        disposalNo,
        assetId: asset.id,
        assetTag: asset.assetTag,
        assetName: asset.assetName,
        disposalMethod: String(body.disposalMethod ?? "SALE"),
        disposalDate: typeof body.disposalDate === "string" && body.disposalDate ? new Date(body.disposalDate) : new Date(),
        disposalReason,
        buyerName: typeof body.buyerName === "string" && body.buyerName.trim() ? body.buyerName.trim() : null,
        netBookValue,
        saleProceeds,
        disposalExpenses,
        gainOrLoss,
        status: "PENDING_APPROVAL",
        createdBy: actor.name ?? actor.id,
      },
    });

    await tx.asset.update({
      where: { id: asset.id },
      data: { lifecycleStatus: "PENDING_DISPOSAL" },
    });

    return rec;
  });

  return ok({
    ...created,
    disposalDate: toIsoDate(created.disposalDate),
    netBookValue: Number(created.netBookValue),
    saleProceeds: Number(created.saleProceeds),
    disposalExpenses: Number(created.disposalExpenses),
    gainOrLoss: Number(created.gainOrLoss),
    approvedAt: null,
    createdAt: created.createdAt.toISOString(),
  });
});

export const PATCH = apiHandler("purchase:write", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const prisma = db();
  const body = (await request.json()) as { id?: string; status?: string; comment?: string };
  if (!body.id || !body.status) throw badRequest("Disposal id and status are required.");

  const rec = await prisma.assetDisposal.findFirst({ where: { id: body.id, ...access.byAssetId } });
  if (!rec) throw notFound("Disposal request not found.");
  if (rec.status === "APPROVED") throw badRequest("Approved disposals are immutable.");

  const jvRef = body.status === "APPROVED" ? rec.disposalNo.replace(/^DSP-/, "JV-") : null;

  // Approve / reject go through Approval Setup's pipeline for "Asset Disposal"; the record is
  // only approved (asset updated, voucher referenced) when the last stage approves.
  if (rec.status !== "PENDING_APPROVAL") throw badRequest(`This disposal is already ${rec.status.replace(/_/g, " ").toLowerCase()}.`);
  if (body.status !== "APPROVED" && body.status !== "REJECTED") throw badRequest("Status must be APPROVED or REJECTED.");
  const result = await decideWithPipeline(
    actor,
    {
      feature: "Asset Disposal",
      documentId: rec.id,
      businessUnitId: rec.businessUnitId,
      amount: Number(rec.netBookValue),
      comment: body.comment?.trim() || null,
    },
    body.status === "REJECTED" ? "reject" : "approve",
    async (tx) => {
      await tx.assetDisposal.update({
        where: { id: rec.id },
        data: {
          status: body.status,
          ...(body.status === "APPROVED"
            ? { approvedBy: actor.name ?? actor.id, approvedAt: new Date(), journalVoucherRef: jvRef }
            : {}),
        },
      });

      if (body.status === "APPROVED") {
        const nextLifecycle = rec.disposalMethod.includes("WRITE_OFF") ? "WRITTEN_OFF" : "DISPOSED";
        await tx.assetAssignment.updateMany({
          where: { assetId: rec.assetId, status: "ACTIVE" },
          data: {
            status: "RETURNED",
            returnedDate: new Date(),
            damageNotes: `Closed automatically upon asset ${nextLifecycle.toLowerCase()} (${rec.disposalNo})`,
          },
        });
        await tx.asset.update({
          where: { id: rec.assetId },
          data: {
            lifecycleStatus: nextLifecycle,
            allocationStatus: "UNASSIGNED",
            custodianEmployeeId: null,
            custodianName: null,
            netBookValue: 0,
            updatedBy: actor.name ?? actor.id,
            activityLogs: {
              create: {
                action: "DISPOSED",
                description: `Asset ${nextLifecycle} (${rec.disposalNo}, Method: ${rec.disposalMethod}). Proceeds: ৳${Number(rec.saleProceeds).toLocaleString("en-IN")}, Gain/Loss: ৳${Number(rec.gainOrLoss).toLocaleString("en-IN")} · ${jvRef}.`,
                actorName: actor.name ?? actor.id,
              },
            },
          },
        });
      } else if (body.status === "REJECTED") {
        await tx.asset.update({
          where: { id: rec.assetId },
          data: { lifecycleStatus: "ACTIVE" },
        });
      }

    },
  );
  const updated = await prisma.assetDisposal.findUniqueOrThrow({ where: { id: rec.id } });

  return ok({
    ...updated,
    disposalDate: toIsoDate(updated.disposalDate),
    netBookValue: Number(updated.netBookValue),
    saleProceeds: Number(updated.saleProceeds),
    disposalExpenses: Number(updated.disposalExpenses),
    gainOrLoss: Number(updated.gainOrLoss),
    approvedAt: updated.approvedAt ? updated.approvedAt.toISOString() : null,
    createdAt: updated.createdAt.toISOString(),
    final: result?.final ?? true,
    approvalNote: result ? approvalNote(result) : null,
  });
});
