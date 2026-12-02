import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { badRequest } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { currentStages } from "@/lib/approval/engine";
import { db } from "@/lib/prisma/client";
import { nextMonthlyDocNo } from "@/lib/doc-serial";

const toIsoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const r2 = (n: number) => Math.round(n * 100) / 100;

interface PoLinePayload {
  categoryId?: string;
  itemName?: string;
  brand?: string;
  model?: string;
  specification?: string;
  quantity?: number;
  unitPrice?: number;
  vatPercent?: number;
}

export const GET = apiHandler("purchase:read", async (request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  const prisma = db();
  const status = new URL(request.url).searchParams.get("status") || undefined;

  const orders = await prisma.assetPurchaseOrder.findMany({
    where: {
      businessUnitId: { in: unitIds },
      ...(status ? { status } : {}),
    },
    include: { lines: true },
    orderBy: { createdAt: "desc" },
  });

  const pendingDocs = orders
    .filter((o) => o.status === "PENDING")
    .map((o) => ({ documentId: o.id, businessUnitId: o.businessUnitId, amount: Number(o.totalAmount) }));
  const stageMap = pendingDocs.length ? await currentStages("Asset Purchase Order", pendingDocs) : new Map();

  return ok(
    orders.map((o) => ({
      ...o,
      orderDate: toIsoDate(o.orderDate) ?? "",
      expectedDeliveryDate: toIsoDate(o.expectedDeliveryDate),
      subtotal: Number(o.subtotal),
      vatAmount: Number(o.vatAmount),
      discountAmount: Number(o.discountAmount),
      totalAmount: Number(o.totalAmount),
      approvedAt: o.approvedAt ? o.approvedAt.toISOString() : null,
      createdAt: o.createdAt.toISOString(),
      currentStage: o.status === "PENDING" ? stageMap.get(o.id) ?? null : null,
      lines: o.lines.map((l) => ({
        ...l,
        unitPrice: Number(l.unitPrice),
        vatPercent: Number(l.vatPercent),
        lineTotal: Number(l.lineTotal),
      })),
    }))
  );
});

export const POST = apiHandler("purchase:write", async (request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  if (!unitIds.length) throw badRequest("No business unit assigned.");
  const body = (await request.json()) as Record<string, unknown>;

  const supplierName = String(body.supplierName ?? "").trim();
  if (!supplierName) throw badRequest("Supplier / Vendor name is required.");

  const rawLines = Array.isArray(body.lines) ? (body.lines as PoLinePayload[]) : [];
  const validLines = rawLines.filter((l) => String(l.itemName ?? "").trim());
  if (!validLines.length) throw badRequest("Add at least one asset item line.");

  const prisma = db();
  const businessUnitId =
    typeof body.businessUnitId === "string" && unitIds.includes(body.businessUnitId)
      ? body.businessUnitId
      : unitIds[0];

  const officeId = typeof body.officeId === "string" && body.officeId ? body.officeId : null;
  const locationId = typeof body.locationId === "string" && body.locationId ? body.locationId : null;
  const supplierId = typeof body.supplierId === "string" && body.supplierId ? body.supplierId : null;
  const requisitionId = typeof body.requisitionId === "string" && body.requisitionId ? body.requisitionId : null;

  const [office, location, categories, reqRec] = await Promise.all([
    officeId ? prisma.office.findUnique({ where: { id: officeId }, select: { name: true } }) : null,
    locationId ? prisma.assetLocation.findUnique({ where: { id: locationId }, select: { name: true } }) : null,
    prisma.assetCategory.findMany({ where: { businessUnitId }, select: { id: true, name: true } }),
    requisitionId ? prisma.assetRequisition.findFirst({ where: { id: requisitionId, businessUnitId: { in: unitIds } } }) : null,
  ]);

  if (requisitionId && !reqRec) throw badRequest("Linked Asset Requisition not found.");
  if (reqRec && reqRec.status === "PENDING") {
    throw badRequest(`Requisition ${reqRec.requisitionNo} must be approved before creating an Asset Purchase Order.`);
  }

  const catMap = new Map(categories.map((c) => [c.id, c.name]));

  let subtotal = 0;
  let vatAmount = 0;
  const preparedLines = validLines.map((l) => {
    const qty = Math.max(1, Math.floor(Number(l.quantity ?? 1) || 1));
    const unitPrice = Math.max(0, Number(l.unitPrice ?? 0) || 0);
    const vatPercent = Math.max(0, Number(l.vatPercent ?? 0) || 0);
    const base = r2(qty * unitPrice);
    const lineVat = r2((base * vatPercent) / 100);
    const lineTotal = r2(base + lineVat);
    subtotal = r2(subtotal + base);
    vatAmount = r2(vatAmount + lineVat);
    const catId = typeof l.categoryId === "string" && l.categoryId ? l.categoryId : null;
    return {
      categoryId: catId,
      categoryName: catId ? catMap.get(catId) ?? null : null,
      itemName: String(l.itemName ?? "").trim(),
      brand: typeof l.brand === "string" && l.brand.trim() ? l.brand.trim() : null,
      model: typeof l.model === "string" && l.model.trim() ? l.model.trim() : null,
      specification: typeof l.specification === "string" && l.specification.trim() ? l.specification.trim() : null,
      quantity: qty,
      receivedQuantity: 0,
      unitPrice,
      vatPercent,
      lineTotal,
    };
  });

  const discountAmount = Math.max(0, Number(body.discountAmount ?? 0) || 0);
  const totalAmount = Math.max(0, r2(subtotal + vatAmount - discountAmount));
  const orderDateInput = typeof body.orderDate === "string" && body.orderDate ? body.orderDate : null;
  const orderDate = orderDateInput ? new Date(orderDateInput) : new Date();

  const poNumber = await nextMonthlyDocNo("APO", office?.name, orderDateInput || orderDate, async (stem) =>
    (
      await prisma.assetPurchaseOrder.findFirst({
        where: { poNumber: { startsWith: stem } },
        orderBy: { poNumber: "desc" },
        select: { poNumber: true },
      })
    )?.poNumber,
  );

  const created = await prisma.$transaction(async (tx) => {
    const po = await tx.assetPurchaseOrder.create({
      data: {
        businessUnitId,
        poNumber,
        requisitionId: reqRec?.id ?? null,
        requisitionNo: reqRec?.requisitionNo ?? null,
        officeId,
        officeName: office?.name ?? null,
        locationId,
        locationName: location?.name ?? null,
        department: typeof body.department === "string" && body.department.trim() ? body.department.trim() : reqRec?.department ?? null,
        supplierId,
        supplierName,
        orderDate,
        expectedDeliveryDate: typeof body.expectedDeliveryDate === "string" && body.expectedDeliveryDate ? new Date(body.expectedDeliveryDate) : null,
        paymentTerms: typeof body.paymentTerms === "string" && body.paymentTerms.trim() ? body.paymentTerms.trim() : null,
        currencyCode: typeof body.currencyCode === "string" && body.currencyCode ? body.currencyCode : "BDT",
        subtotal,
        vatAmount,
        discountAmount,
        totalAmount,
        status: "PENDING",
        remarks: typeof body.remarks === "string" && body.remarks.trim() ? body.remarks.trim() : null,
        createdBy: actor.name ?? actor.id,
        lines: { create: preparedLines },
      },
      include: { lines: true },
    });

    if (reqRec && (reqRec.status === "APPROVED" || reqRec.status === "PROCUREMENT_REQUESTED")) {
      await tx.assetRequisition.update({
        where: { id: reqRec.id },
        data: { status: "ORDERED" },
      });
    }

    return po;
  });

  return ok({
    ...created,
    orderDate: toIsoDate(created.orderDate) ?? "",
    expectedDeliveryDate: toIsoDate(created.expectedDeliveryDate),
    subtotal: Number(created.subtotal),
    vatAmount: Number(created.vatAmount),
    discountAmount: Number(created.discountAmount),
    totalAmount: Number(created.totalAmount),
    approvedAt: null,
    createdAt: created.createdAt.toISOString(),
    lines: created.lines.map((l) => ({
      ...l,
      unitPrice: Number(l.unitPrice),
      vatPercent: Number(l.vatPercent),
      lineTotal: Number(l.lineTotal),
    })),
  });
});
