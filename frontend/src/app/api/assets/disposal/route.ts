import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { badRequest, notFound } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { db } from "@/lib/prisma/client";

const toIsoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export const GET = apiHandler("purchase:read", async (_request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  const prisma = db();
  const list = await prisma.assetDisposal.findMany({
    where: { businessUnitId: { in: unitIds } },
    orderBy: { createdAt: "desc" },
  });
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
    }))
  );
});

export const POST = apiHandler("purchase:write", async (request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  const prisma = db();
  const body = (await request.json()) as Record<string, unknown>;

  const assetId = String(body.assetId ?? "").trim();
  const disposalReason = String(body.disposalReason ?? "").trim();
  if (!assetId) throw badRequest("Asset is required.");
  if (!disposalReason) throw badRequest("Disposal reason is required.");

  const asset = await prisma.asset.findFirst({ where: { id: assetId, businessUnitId: { in: unitIds } } });
  if (!asset) throw notFound("Asset not found.");
  if (asset.lifecycleStatus === "DISPOSED" || asset.lifecycleStatus === "WRITTEN_OFF") {
    throw badRequest(`Asset ${asset.assetTag} is already ${asset.lifecycleStatus}.`);
  }

  const netBookValue = Number(asset.netBookValue);
  const saleProceeds = Number(body.saleProceeds ?? 0) || 0;
  const disposalExpenses = Number(body.disposalExpenses ?? 0) || 0;
  // Gain / Loss = Net Disposal Proceeds - Net Book Value
  const gainOrLoss = Math.round((saleProceeds - disposalExpenses - netBookValue) * 100) / 100;

  const year = new Date().getFullYear();
  const count = await prisma.assetDisposal.count();
  const disposalNo = `DSP-${year}-${String(count + 1).padStart(5, "0")}`;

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
  const unitIds = await scopedBusinessUnitIds(actor);
  const prisma = db();
  const body = (await request.json()) as { id?: string; status?: string };
  if (!body.id || !body.status) throw badRequest("Disposal id and status are required.");

  const rec = await prisma.assetDisposal.findFirst({ where: { id: body.id, businessUnitId: { in: unitIds } } });
  if (!rec) throw notFound("Disposal request not found.");
  if (rec.status === "APPROVED") throw badRequest("Approved disposals are immutable.");

  const jvRef = body.status === "APPROVED" ? `JV-DSP-${rec.disposalNo.slice(-5)}` : null;

  const updated = await prisma.$transaction(async (tx) => {
    const u = await tx.assetDisposal.update({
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

    return u;
  });

  return ok({
    ...updated,
    disposalDate: toIsoDate(updated.disposalDate),
    netBookValue: Number(updated.netBookValue),
    saleProceeds: Number(updated.saleProceeds),
    disposalExpenses: Number(updated.disposalExpenses),
    gainOrLoss: Number(updated.gainOrLoss),
    approvedAt: updated.approvedAt ? updated.approvedAt.toISOString() : null,
    createdAt: updated.createdAt.toISOString(),
  });
});
