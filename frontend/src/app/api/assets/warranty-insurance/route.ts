import { badRequest, notFound } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { db } from "@/lib/prisma/client";
import { nonNegative, requiredDate } from "@/features/assets/server/validate";
import { assetAccess } from "@/features/assets/server/scope";

const toIsoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export const GET = apiHandler("purchase:read", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const prisma = db();
  const recordType = new URL(request.url).searchParams.get("recordType") || undefined;

  // A warranty / policy past its expiry date is no longer active.
  const today = new Date(new Date().toISOString().slice(0, 10));
  await prisma.assetWarrantyInsurance.updateMany({
    where: { ...access.byAssetId, status: "ACTIVE", expiryDate: { lt: today } },
    data: { status: "EXPIRED" },
  });

  const list = await prisma.assetWarrantyInsurance.findMany({
    where: {
      ...access.byAssetId,
      ...(recordType ? { recordType } : {}),
    },
    orderBy: { expiryDate: "asc" },
  });

  return ok(
    list.map((w) => ({
      ...w,
      coverageAmount: Number(w.coverageAmount),
      premiumAmount: Number(w.premiumAmount),
      startDate: toIsoDate(w.startDate),
      expiryDate: toIsoDate(w.expiryDate),
      createdAt: w.createdAt.toISOString(),
    }))
  );
});

export const POST = apiHandler("purchase:write", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const prisma = db();
  const body = (await request.json()) as Record<string, unknown>;

  const assetId = String(body.assetId ?? "").trim();
  const provider = String(body.provider ?? "").trim();
  if (!assetId || !provider) throw badRequest("Asset and Provider are required.");

  const asset = await prisma.asset.findFirst({ where: { id: assetId, ...access.direct } });
  if (!asset) throw notFound("Asset not found.");

  const recordType = String(body.recordType ?? "WARRANTY");
  const startDate = requiredDate(body.startDate, "Start Date");
  const expiryDate = requiredDate(body.expiryDate, "Expiry Date");
  if (expiryDate < startDate) throw badRequest("Expiry Date cannot be before the Start Date.");
  const coverageAmount = nonNegative(body.coverageAmount, "Coverage amount");
  const premiumAmount = nonNegative(body.premiumAmount, "Premium amount");

  const created = await prisma.assetWarrantyInsurance.create({
    data: {
      businessUnitId: asset.businessUnitId,
      assetId: asset.id,
      assetTag: asset.assetTag,
      assetName: asset.assetName,
      recordType,
      provider,
      policyNumber: typeof body.policyNumber === "string" && body.policyNumber.trim() ? body.policyNumber.trim() : null,
      coverageAmount,
      premiumAmount,
      startDate,
      expiryDate,
      claimStatus: "NONE",
      status: "ACTIVE",
      createdBy: actor.name ?? actor.id,
    },
  });

  // Also sync expiry date onto the Asset master for dashboard alerts
  await prisma.asset.update({
    where: { id: asset.id },
    data:
      recordType === "INSURANCE"
        ? { insuranceProvider: provider, insurancePolicyNo: created.policyNumber, insuranceExpiryDate: expiryDate }
        : { warrantyProvider: provider, warrantyStartDate: startDate, warrantyExpiryDate: expiryDate },
  });

  return ok({
    ...created,
    coverageAmount: Number(created.coverageAmount),
    premiumAmount: Number(created.premiumAmount),
    startDate: toIsoDate(created.startDate),
    expiryDate: toIsoDate(created.expiryDate),
    createdAt: created.createdAt.toISOString(),
  });
});

export const PATCH = apiHandler("purchase:write", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const prisma = db();
  const body = (await request.json()) as { id?: string; claimStatus?: string; claimNotes?: string; status?: string };
  if (!body.id) throw badRequest("Record id is required.");

  const existing = await prisma.assetWarrantyInsurance.findFirst({
    where: { id: body.id, ...access.byAssetId },
  });
  if (!existing) throw notFound("Record not found.");
  const CLAIMS = ["NONE", "CLAIMED", "APPROVED", "REJECTED", "SETTLED"];
  const STATUSES = ["ACTIVE", "EXPIRED", "CANCELLED"];
  if (body.claimStatus && !CLAIMS.includes(body.claimStatus)) throw badRequest(`Unknown claim status "${body.claimStatus}".`);
  if (body.status && !STATUSES.includes(body.status)) throw badRequest(`Unknown status "${body.status}".`);

  const updated = await prisma.assetWarrantyInsurance.update({
    where: { id: existing.id },
    data: {
      ...(body.claimStatus ? { claimStatus: body.claimStatus } : {}),
      ...(typeof body.claimNotes === "string" ? { claimNotes: body.claimNotes.trim() || null } : {}),
      ...(body.status ? { status: body.status } : {}),
    },
  });

  return ok({
    ...updated,
    coverageAmount: Number(updated.coverageAmount),
    premiumAmount: Number(updated.premiumAmount),
    startDate: toIsoDate(updated.startDate),
    expiryDate: toIsoDate(updated.expiryDate),
    createdAt: updated.createdAt.toISOString(),
  });
});
