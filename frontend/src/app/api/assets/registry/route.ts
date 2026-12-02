import { badRequest } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { nextMonthlyDocNo, resolveOfficeNameById } from "@/lib/doc-serial";
import { db } from "@/lib/prisma/client";
import { assertLocationInOffice, nonNegative } from "@/features/assets/server/validate";
import { recordRequisitionFulfilment } from "@/features/assets/server/requisition";
import { assertOfficeAccess, assetAccess } from "@/features/assets/server/scope";
import type { Prisma } from "@/generated/prisma/client";

const toIsoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const parseDate = (v: unknown) => (typeof v === "string" && v.trim() ? new Date(v) : null);

export const GET = apiHandler("purchase:read", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const unitIds = access.unitIds;
  const prisma = db();
  const { searchParams } = new URL(request.url);
  const search = searchParams.get("search")?.trim() || "";
  const categoryId = searchParams.get("categoryId") || undefined;
  const locationId = searchParams.get("locationId") || undefined;
  const officeId = searchParams.get("officeId") || undefined;
  const allocationStatus = searchParams.get("allocationStatus") || undefined;
  const lifecycleStatus = searchParams.get("lifecycleStatus") || undefined;
  const physicalCondition = searchParams.get("physicalCondition") || undefined;
  // Paging for the registry table; without "page" every match is returned (pickers, CSV export).
  const page = Math.max(0, Math.floor(Number(searchParams.get("page")) || 0));
  const pageSize = Math.min(200, Math.max(1, Math.floor(Number(searchParams.get("pageSize")) || 50)));

  const where: Prisma.AssetWhereInput = {
    ...access.direct,
    ...(categoryId ? { categoryId } : {}),
    ...(locationId ? { locationId } : {}),
    ...(officeId ? { officeId } : {}),
    ...(allocationStatus ? { allocationStatus } : {}),
    ...(lifecycleStatus ? { lifecycleStatus } : {}),
    ...(physicalCondition ? { physicalCondition } : {}),
    ...(search
      ? {
          OR: [
            { assetTag: { contains: search, mode: "insensitive" } },
            { assetName: { contains: search, mode: "insensitive" } },
            { serialNumber: { contains: search, mode: "insensitive" } },
            { brand: { contains: search, mode: "insensitive" } },
            { model: { contains: search, mode: "insensitive" } },
            { custodianName: { contains: search, mode: "insensitive" } },
            { department: { contains: search, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [assets, offices, total] = await Promise.all([
    prisma.asset.findMany({
      where,
      include: {
        category: { select: { name: true, code: true } },
        location: { select: { name: true } },
      },
      orderBy: { createdAt: "desc" },
      ...(page ? { skip: (page - 1) * pageSize, take: pageSize } : {}),
    }),
    prisma.office.findMany({
      where: { businessUnitId: { in: unitIds } },
      select: { id: true, name: true },
    }),
    page ? prisma.asset.count({ where }) : Promise.resolve(0),
  ]);

  const officeMap = new Map(offices.map((o) => [o.id, o.name]));

  const rows = assets.map((a) => ({
      id: a.id,
      businessUnitId: a.businessUnitId,
      officeId: a.officeId,
      officeName: a.officeId ? officeMap.get(a.officeId) ?? null : null,
      department: a.department,
      assetTag: a.assetTag,
      assetName: a.assetName,
      categoryId: a.categoryId,
      categoryName: a.category.name,
      categoryCode: a.category.code,
      subCategory: a.subCategory,
      description: a.description,
      brand: a.brand,
      model: a.model,
      serialNumber: a.serialNumber,
      barcode: a.barcode,
      locationId: a.locationId,
      locationName: a.location?.name ?? null,
      custodianEmployeeId: a.custodianEmployeeId,
      custodianName: a.custodianName,
      supplierId: a.supplierId,
      supplierName: a.supplierName,
      acquisitionType: a.acquisitionType,
      poNumber: a.poNumber,
      grnNumber: a.grnNumber,
      invoiceNumber: a.invoiceNumber,
      purchaseDate: toIsoDate(a.purchaseDate),
      capitalizationDate: toIsoDate(a.capitalizationDate),
      purchaseCost: Number(a.purchaseCost),
      capitalizedCost: Number(a.capitalizedCost),
      salvageValue: Number(a.salvageValue),
      usefulLifeYears: a.usefulLifeYears,
      depreciationMethod: a.depreciationMethod,
      depreciationRate: Number(a.depreciationRate),
      accumulatedDepreciation: Number(a.accumulatedDepreciation),
      netBookValue: Number(a.netBookValue),
      currencyCode: a.currencyCode,
      warrantyProvider: a.warrantyProvider,
      warrantyStartDate: toIsoDate(a.warrantyStartDate),
      warrantyExpiryDate: toIsoDate(a.warrantyExpiryDate),
      insurancePolicyNo: a.insurancePolicyNo,
      insuranceProvider: a.insuranceProvider,
      insuranceCoverage: a.insuranceCoverage !== null ? Number(a.insuranceCoverage) : null,
      insuranceExpiryDate: toIsoDate(a.insuranceExpiryDate),
      lifecycleStatus: a.lifecycleStatus,
      allocationStatus: a.allocationStatus,
      physicalCondition: a.physicalCondition,
      remarks: a.remarks,
      tags: a.tags,
      createdBy: a.createdBy,
      createdAt: a.createdAt.toISOString(),
      updatedAt: a.updatedAt.toISOString(),
    }));
  return ok(page ? { rows, total, page, pageSize } : rows);
});

export const POST = apiHandler("purchase:write", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const unitIds = access.unitIds;
  if (!unitIds.length) throw badRequest("No business unit assigned to your account.");

  const body = (await request.json()) as Record<string, unknown>;
  const assetName = String(body.assetName ?? "").trim();
  const categoryId = String(body.categoryId ?? "").trim();
  if (!assetName) throw badRequest("Asset Name is required.");
  if (!categoryId) throw badRequest("Asset Category is required.");

  const prisma = db();
  const businessUnitId =
    typeof body.businessUnitId === "string" && unitIds.includes(body.businessUnitId)
      ? body.businessUnitId
      : unitIds[0];

  const category = await prisma.assetCategory.findUnique({ where: { id: categoryId } });
  if (!category) throw badRequest("Invalid Asset Category.");

  // Check duplicate serial number if provided
  const serialNumber = typeof body.serialNumber === "string" && body.serialNumber.trim() ? body.serialNumber.trim() : null;
  if (serialNumber) {
    const dup = await prisma.asset.findFirst({
      where: { businessUnitId, serialNumber },
      select: { assetTag: true },
    });
    if (dup) throw badRequest(`Duplicate serial number: already registered under ${dup.assetTag}.`);
  }

  // Generate monthly office-coded Asset ID: <CAT>-<OFFICE_CODE><YY><MM><00001>
  const officeId = typeof body.officeId === "string" && body.officeId ? body.officeId : null;
  assertOfficeAccess(access, officeId);
  await assertLocationInOffice(typeof body.locationId === "string" ? body.locationId : null, officeId);
  const officeName = await resolveOfficeNameById(prisma, officeId);
  const tagDate = (typeof body.purchaseDate === "string" && body.purchaseDate.trim()) || new Date();
  const assetTag =
    typeof body.assetTag === "string" && body.assetTag.trim()
      ? body.assetTag.trim().toUpperCase()
      : await nextMonthlyDocNo(category.code, officeName, tagDate, async (stem) =>
          (
            await prisma.asset.findFirst({
              where: { assetTag: { startsWith: stem } },
              orderBy: { assetTag: "desc" },
              select: { assetTag: true },
            })
          )?.assetTag,
        );

  const purchaseCost = nonNegative(body.purchaseCost, "Purchase cost");
  const capitalizedCost = nonNegative(body.capitalizedCost, "Capitalized cost", purchaseCost) || purchaseCost;
  const salvageValue = nonNegative(body.salvageValue, "Salvage value");
  if (salvageValue > capitalizedCost) throw badRequest("Salvage value cannot be more than the asset's cost.");
  const accumulatedDepreciation = Number(body.accumulatedDepreciation ?? 0) || 0;
  const netBookValue = Math.max(0, capitalizedCost - accumulatedDepreciation);
  const requisitionId = typeof body.requisitionId === "string" && body.requisitionId.trim() ? body.requisitionId.trim() : null;

  const created = await prisma.$transaction(async (tx) => {
    const reqRec = requisitionId
      ? await tx.assetRequisition.findFirst({ where: { id: requisitionId, ...access.direct } })
      : null;

    const asset = await tx.asset.create({
      data: {
        businessUnitId,
        officeId: typeof body.officeId === "string" && body.officeId ? body.officeId : null,
        department: typeof body.department === "string" && body.department.trim() ? body.department.trim() : null,
        assetTag,
        assetName,
        categoryId,
        subCategory: typeof body.subCategory === "string" && body.subCategory.trim() ? body.subCategory.trim() : null,
        description: typeof body.description === "string" && body.description.trim() ? body.description.trim() : null,
        brand: typeof body.brand === "string" && body.brand.trim() ? body.brand.trim() : null,
        model: typeof body.model === "string" && body.model.trim() ? body.model.trim() : null,
        serialNumber,
        barcode: typeof body.barcode === "string" && body.barcode.trim() ? body.barcode.trim() : assetTag,
        locationId: typeof body.locationId === "string" && body.locationId ? body.locationId : null,
        supplierId: typeof body.supplierId === "string" && body.supplierId ? body.supplierId : null,
        supplierName: typeof body.supplierName === "string" && body.supplierName.trim() ? body.supplierName.trim() : null,
        acquisitionType: typeof body.acquisitionType === "string" && body.acquisitionType ? body.acquisitionType : "DIRECT_PURCHASE",
        poNumber: typeof body.poNumber === "string" && body.poNumber.trim() ? body.poNumber.trim() : null,
        grnNumber: typeof body.grnNumber === "string" && body.grnNumber.trim() ? body.grnNumber.trim() : null,
        invoiceNumber: typeof body.invoiceNumber === "string" && body.invoiceNumber.trim() ? body.invoiceNumber.trim() : null,
        purchaseDate: parseDate(body.purchaseDate),
        capitalizationDate: parseDate(body.capitalizationDate) ?? parseDate(body.purchaseDate),
        purchaseCost,
        capitalizedCost,
        salvageValue,
        usefulLifeYears: Number(body.usefulLifeYears ?? category.usefulLifeYears) || category.usefulLifeYears,
        depreciationMethod: typeof body.depreciationMethod === "string" && body.depreciationMethod ? body.depreciationMethod : category.depreciationMethod,
        depreciationRate: Number(body.depreciationRate ?? category.depreciationRate) || Number(category.depreciationRate),
        accumulatedDepreciation,
        netBookValue,
        warrantyProvider: typeof body.warrantyProvider === "string" && body.warrantyProvider.trim() ? body.warrantyProvider.trim() : null,
        warrantyStartDate: parseDate(body.warrantyStartDate),
        warrantyExpiryDate: parseDate(body.warrantyExpiryDate),
        insurancePolicyNo: typeof body.insurancePolicyNo === "string" && body.insurancePolicyNo.trim() ? body.insurancePolicyNo.trim() : null,
        insuranceProvider: typeof body.insuranceProvider === "string" && body.insuranceProvider.trim() ? body.insuranceProvider.trim() : null,
        insuranceCoverage: body.insuranceCoverage ? Number(body.insuranceCoverage) : null,
        insuranceExpiryDate: parseDate(body.insuranceExpiryDate),
        lifecycleStatus: typeof body.lifecycleStatus === "string" && body.lifecycleStatus ? body.lifecycleStatus : "ACTIVE",
        allocationStatus: "AVAILABLE",
        physicalCondition: typeof body.physicalCondition === "string" && body.physicalCondition ? body.physicalCondition : "NEW",
        remarks: typeof body.remarks === "string" && body.remarks.trim() ? body.remarks.trim() : null,
        tags: typeof body.tags === "string" && body.tags.trim() ? body.tags.trim() : null,
        createdBy: actor.name ?? actor.id,
        updatedBy: actor.name ?? actor.id,
        activityLogs: {
          create: {
            action: "REGISTERED",
            description: `Asset ${assetTag} (${assetName}) registered with purchase cost ৳${purchaseCost.toLocaleString("en-IN")}${reqRec ? ` against Requisition ${reqRec.requisitionNo}` : ""}.`,
            actorName: actor.name ?? actor.id,
          },
        },
      },
      include: {
        category: { select: { name: true, code: true } },
        location: { select: { name: true } },
      },
    });

    // One unit against the requisition line of this category.
    if (reqRec && reqRec.status !== "FULFILLED") {
      await recordRequisitionFulfilment(tx, reqRec.id, [{ categoryId }], actor.name ?? actor.id);
    }

    return asset;
  });

  return ok({
    ...created,
    categoryName: created.category.name,
    categoryCode: created.category.code,
    locationName: created.location?.name ?? null,
    purchaseCost: Number(created.purchaseCost),
    capitalizedCost: Number(created.capitalizedCost),
    salvageValue: Number(created.salvageValue),
    depreciationRate: Number(created.depreciationRate),
    accumulatedDepreciation: Number(created.accumulatedDepreciation),
    netBookValue: Number(created.netBookValue),
  });
});
