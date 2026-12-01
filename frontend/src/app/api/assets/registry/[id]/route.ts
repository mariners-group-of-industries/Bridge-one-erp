import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { notFound } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { db } from "@/lib/prisma/client";

const toIsoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export const GET = apiHandler<{ params: Promise<{ id: string }> }>(
  "purchase:read",
  async (_request, context, actor) => {
    const { id } = await context.params;
    const unitIds = await scopedBusinessUnitIds(actor);
    const prisma = db();

    const asset = await prisma.asset.findFirst({
      where: { id, businessUnitId: { in: unitIds } },
      include: {
        category: { select: { name: true, code: true } },
        location: { select: { name: true } },
        assignments: { orderBy: { assignedDate: "desc" } },
        transfers: { orderBy: { transferDate: "desc" } },
        activityLogs: { orderBy: { createdAt: "desc" }, take: 50 },
      },
    });
    if (!asset) throw notFound("Asset not found.");

    const [office, maintenances, warranties] = await Promise.all([
      asset.officeId ? prisma.office.findUnique({ where: { id: asset.officeId }, select: { name: true } }) : null,
      prisma.assetMaintenance.findMany({ where: { assetId: asset.id }, orderBy: { createdAt: "desc" }, take: 30 }),
      prisma.assetWarrantyInsurance.findMany({ where: { assetId: asset.id }, orderBy: { expiryDate: "asc" }, take: 20 }),
    ]);

    return ok({
      id: asset.id,
      businessUnitId: asset.businessUnitId,
      officeId: asset.officeId,
      officeName: office?.name ?? null,
      department: asset.department,
      assetTag: asset.assetTag,
      assetName: asset.assetName,
      categoryId: asset.categoryId,
      categoryName: asset.category.name,
      categoryCode: asset.category.code,
      subCategory: asset.subCategory,
      description: asset.description,
      brand: asset.brand,
      model: asset.model,
      serialNumber: asset.serialNumber,
      barcode: asset.barcode,
      locationId: asset.locationId,
      locationName: asset.location?.name ?? null,
      custodianEmployeeId: asset.custodianEmployeeId,
      custodianName: asset.custodianName,
      supplierId: asset.supplierId,
      supplierName: asset.supplierName,
      acquisitionType: asset.acquisitionType,
      poNumber: asset.poNumber,
      grnNumber: asset.grnNumber,
      invoiceNumber: asset.invoiceNumber,
      purchaseDate: toIsoDate(asset.purchaseDate),
      capitalizationDate: toIsoDate(asset.capitalizationDate),
      purchaseCost: Number(asset.purchaseCost),
      capitalizedCost: Number(asset.capitalizedCost),
      salvageValue: Number(asset.salvageValue),
      usefulLifeYears: asset.usefulLifeYears,
      depreciationMethod: asset.depreciationMethod,
      depreciationRate: Number(asset.depreciationRate),
      accumulatedDepreciation: Number(asset.accumulatedDepreciation),
      netBookValue: Number(asset.netBookValue),
      currencyCode: asset.currencyCode,
      warrantyProvider: asset.warrantyProvider,
      warrantyStartDate: toIsoDate(asset.warrantyStartDate),
      warrantyExpiryDate: toIsoDate(asset.warrantyExpiryDate),
      insurancePolicyNo: asset.insurancePolicyNo,
      insuranceProvider: asset.insuranceProvider,
      insuranceCoverage: asset.insuranceCoverage !== null ? Number(asset.insuranceCoverage) : null,
      insuranceExpiryDate: toIsoDate(asset.insuranceExpiryDate),
      lifecycleStatus: asset.lifecycleStatus,
      allocationStatus: asset.allocationStatus,
      physicalCondition: asset.physicalCondition,
      remarks: asset.remarks,
      tags: asset.tags,
      createdBy: asset.createdBy,
      createdAt: asset.createdAt.toISOString(),
      updatedAt: asset.updatedAt.toISOString(),
      assignments: asset.assignments.map((a) => ({
        ...a,
        assignedDate: toIsoDate(a.assignedDate),
        expectedReturnDate: toIsoDate(a.expectedReturnDate),
        returnedDate: toIsoDate(a.returnedDate),
        createdAt: a.createdAt.toISOString(),
      })),
      transfers: asset.transfers.map((t) => ({
        ...t,
        transferDate: toIsoDate(t.transferDate),
        receivedDate: toIsoDate(t.receivedDate),
        createdAt: t.createdAt.toISOString(),
      })),
      activityLogs: asset.activityLogs.map((l) => ({
        id: l.id,
        assetId: l.assetId,
        action: l.action,
        description: l.description,
        actorName: l.actorName,
        createdAt: l.createdAt.toISOString(),
      })),
      maintenances: maintenances.map((m) => ({
        ...m,
        scheduledDate: toIsoDate(m.scheduledDate) ?? "",
        completionDate: toIsoDate(m.completionDate),
        laborCost: Number(m.laborCost),
        partsCost: Number(m.partsCost),
        totalCost: Number(m.totalCost),
        downtimeHours: Number(m.downtimeHours),
        createdAt: m.createdAt.toISOString(),
      })),
      warranties: warranties.map((w) => ({
        ...w,
        coverageAmount: Number(w.coverageAmount),
        premiumAmount: Number(w.premiumAmount),
        startDate: toIsoDate(w.startDate) ?? "",
        expiryDate: toIsoDate(w.expiryDate) ?? "",
        createdAt: w.createdAt.toISOString(),
      })),
    });
  }
);

export const PATCH = apiHandler<{ params: Promise<{ id: string }> }>(
  "purchase:write",
  async (request, context, actor) => {
    const { id } = await context.params;
    const unitIds = await scopedBusinessUnitIds(actor);
    const prisma = db();

    const existing = await prisma.asset.findFirst({ where: { id, businessUnitId: { in: unitIds } } });
    if (!existing) throw notFound("Asset not found.");

    const body = (await request.json()) as Record<string, unknown>;
    const updated = await prisma.asset.update({
      where: { id },
      data: {
        ...(typeof body.assetName === "string" ? { assetName: body.assetName.trim() } : {}),
        ...(typeof body.lifecycleStatus === "string" ? { lifecycleStatus: body.lifecycleStatus } : {}),
        ...(typeof body.physicalCondition === "string" ? { physicalCondition: body.physicalCondition } : {}),
        ...(typeof body.department === "string" ? { department: body.department.trim() || null } : {}),
        ...(typeof body.remarks === "string" ? { remarks: body.remarks.trim() || null } : {}),
        updatedBy: actor.name ?? actor.id,
        activityLogs: {
          create: {
            action: "UPDATED",
            description: `Asset profile updated (Condition: ${body.physicalCondition ?? existing.physicalCondition}, Status: ${body.lifecycleStatus ?? existing.lifecycleStatus}).`,
            actorName: actor.name ?? actor.id,
          },
        },
      },
    });

    return ok({
      ...updated,
      purchaseCost: Number(updated.purchaseCost),
      capitalizedCost: Number(updated.capitalizedCost),
      salvageValue: Number(updated.salvageValue),
      depreciationRate: Number(updated.depreciationRate),
      accumulatedDepreciation: Number(updated.accumulatedDepreciation),
      netBookValue: Number(updated.netBookValue),
    });
  }
);

export const DELETE = apiHandler<{ params: Promise<{ id: string }> }>(
  "purchase:write",
  async (_request, context, actor) => {
    const { id } = await context.params;
    const unitIds = await scopedBusinessUnitIds(actor);
    const prisma = db();

    const existing = await prisma.asset.findFirst({ where: { id, businessUnitId: { in: unitIds } } });
    if (!existing) throw notFound("Asset not found.");

    await prisma.asset.delete({ where: { id } });
    return ok({ deleted: true });
  }
);
