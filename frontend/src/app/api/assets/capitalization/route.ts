import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { badRequest, notFound } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { db } from "@/lib/prisma/client";

const toIsoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export const GET = apiHandler("purchase:read", async (_request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  const prisma = db();
  const list = await prisma.assetCapitalization.findMany({
    where: { businessUnitId: { in: unitIds } },
    orderBy: { createdAt: "desc" },
  });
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
    }))
  );
});

export const POST = apiHandler("purchase:write", async (request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  const prisma = db();
  const body = (await request.json()) as Record<string, unknown>;

  const assetId = String(body.assetId ?? "").trim();
  if (!assetId) throw badRequest("Asset is required.");

  const asset = await prisma.asset.findFirst({ where: { id: assetId, businessUnitId: { in: unitIds } } });
  if (!asset) throw notFound("Asset not found.");

  const acquisitionCost = Number(body.acquisitionCost ?? asset.purchaseCost) || 0;
  const additionalCosts = Number(body.additionalCosts ?? 0) || 0;
  const capitalizedValue = acquisitionCost + additionalCosts;

  const year = new Date().getFullYear();
  const count = await prisma.assetCapitalization.count();
  const capitalizationNo = `CAP-${year}-${String(count + 1).padStart(5, "0")}`;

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
  const unitIds = await scopedBusinessUnitIds(actor);
  const prisma = db();
  const body = (await request.json()) as { id?: string; status?: string };
  if (!body.id || !body.status) throw badRequest("Capitalization id and status are required.");

  const rec = await prisma.assetCapitalization.findFirst({
    where: { id: body.id, businessUnitId: { in: unitIds } },
  });
  if (!rec) throw notFound("Capitalization record not found.");
  if (rec.status === "POSTED") throw badRequest("Posted capitalization records are immutable.");

  const jvRef = body.status === "POSTED" ? `JV-CAP-${rec.capitalizationNo.slice(-5)}` : null;

  const updated = await prisma.$transaction(async (tx) => {
    const u = await tx.assetCapitalization.update({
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
        const nbv = Math.max(0, capVal - Number(asset.accumulatedDepreciation));
        await tx.asset.update({
          where: { id: asset.id },
          data: {
            capitalizationDate: rec.capitalizationDate,
            availableForUseDate: rec.availableForUseDate,
            capitalizedCost: capVal,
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
    return u;
  });

  return ok({
    ...updated,
    capitalizationDate: toIsoDate(updated.capitalizationDate),
    availableForUseDate: toIsoDate(updated.availableForUseDate),
    acquisitionCost: Number(updated.acquisitionCost),
    additionalCosts: Number(updated.additionalCosts),
    capitalizedValue: Number(updated.capitalizedValue),
    approvedAt: updated.approvedAt ? updated.approvedAt.toISOString() : null,
    createdAt: updated.createdAt.toISOString(),
  });
});
