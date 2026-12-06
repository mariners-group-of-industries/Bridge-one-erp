import type { Prisma } from "@/generated/prisma/client";
import { badRequest } from "@/lib/api/errors";
import { db } from "@/lib/prisma/client";
import { assertLocationInOffice, nonNegative, percent } from "./validate";

type Client = Prisma.TransactionClient | ReturnType<typeof db>;

const toIsoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const r2 = (n: number) => Math.round(n * 100) / 100;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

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

/**
 * Validates an asset purchase order body (create or edit): supplier, lines, prices, VAT,
 * discount and the linked requisition (which must be approved). Returns what is stored.
 */
export async function preparePurchaseOrder(prisma: Client, unitIds: string[], body: Record<string, unknown>) {
  let supplierName = String(body.supplierName ?? "").trim();

  const rawLines = Array.isArray(body.lines) ? (body.lines as PoLinePayload[]) : [];
  const validLines = rawLines.filter((l) => String(l.itemName ?? "").trim());
  if (!validLines.length) throw badRequest("Add at least one asset item line.");

  const businessUnitId = typeof body.businessUnitId === "string" && unitIds.includes(body.businessUnitId) ? body.businessUnitId : unitIds[0];
  if (!businessUnitId) throw badRequest("No business unit assigned.");
  const officeId = text(body.officeId);
  const locationId = text(body.locationId);
  await assertLocationInOffice(locationId, officeId);
  const supplierId = text(body.supplierId);
  // A supplier from the master must belong to the user's business units; its master name is kept,
  // so the asset's payable posts against the right supplier in Accounts and Purchase.
  if (supplierId) {
    const supplier = await prisma.supplier.findFirst({ where: { id: supplierId, businessUnitId: { in: unitIds } }, select: { name: true } });
    if (!supplier) throw badRequest("Supplier not found.");
    supplierName = supplier.name;
  }
  if (!supplierName) throw badRequest("Supplier / Vendor name is required.");
  const requisitionId = text(body.requisitionId);

  const [office, location, categories, reqRec] = await Promise.all([
    officeId ? prisma.office.findUnique({ where: { id: officeId }, select: { name: true } }) : null,
    locationId ? prisma.assetLocation.findUnique({ where: { id: locationId }, select: { name: true } }) : null,
    prisma.assetCategory.findMany({ where: { businessUnitId }, select: { id: true, name: true } }),
    requisitionId ? prisma.assetRequisition.findFirst({ where: { id: requisitionId, businessUnitId: { in: unitIds } } }) : null,
  ]);
  if (requisitionId && !reqRec) throw badRequest("Linked Asset Requisition not found.");
  if (reqRec && reqRec.status === "PENDING") throw badRequest(`Requisition ${reqRec.requisitionNo} must be approved before creating an Asset Purchase Order.`);
  if (reqRec && ["REJECTED", "CANCELLED", "FULFILLED"].includes(reqRec.status)) {
    throw badRequest(`Requisition ${reqRec.requisitionNo} is ${reqRec.status.toLowerCase()}; it cannot be ordered.`);
  }

  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  let subtotal = 0;
  let vatAmount = 0;
  const lines = validLines.map((l, index) => {
    const quantity = Number(l.quantity ?? 1);
    if (!Number.isInteger(quantity) || quantity < 1) throw badRequest(`Line ${index + 1}: quantity must be a whole number of at least 1.`);
    const unitPrice = nonNegative(l.unitPrice, `Line ${index + 1}: unit price`);
    const vatPercent = percent(l.vatPercent, `Line ${index + 1}: VAT`);
    const base = r2(quantity * unitPrice);
    const lineVat = r2((base * vatPercent) / 100);
    subtotal = r2(subtotal + base);
    vatAmount = r2(vatAmount + lineVat);
    const categoryId = typeof l.categoryId === "string" && l.categoryId ? l.categoryId : null;
    return {
      categoryId,
      categoryName: categoryId ? catMap.get(categoryId) ?? null : null,
      itemName: String(l.itemName ?? "").trim(),
      brand: text(l.brand),
      model: text(l.model),
      specification: text(l.specification),
      quantity,
      receivedQuantity: 0,
      unitPrice,
      vatPercent,
      lineTotal: r2(base + lineVat),
    };
  });

  const discountAmount = nonNegative(body.discountAmount, "Discount");
  if (discountAmount > r2(subtotal + vatAmount)) throw badRequest("Discount cannot be more than the order total.");
  const orderDateInput = text(body.orderDate);

  return {
    businessUnitId,
    reqRec,
    officeName: office?.name ?? null,
    orderDateInput,
    header: {
      requisitionId: reqRec?.id ?? null,
      requisitionNo: reqRec?.requisitionNo ?? null,
      officeId,
      officeName: office?.name ?? null,
      locationId,
      locationName: location?.name ?? null,
      department: text(body.department) ?? reqRec?.department ?? null,
      supplierId,
      supplierName,
      orderDate: orderDateInput ? new Date(orderDateInput) : new Date(),
      expectedDeliveryDate: text(body.expectedDeliveryDate) ? new Date(String(body.expectedDeliveryDate)) : null,
      paymentTerms: text(body.paymentTerms),
      currencyCode: text(body.currencyCode) ?? "BDT",
      subtotal,
      vatAmount,
      discountAmount,
      totalAmount: r2(subtotal + vatAmount - discountAmount),
      remarks: text(body.remarks),
    },
    lines,
  };
}

type OrderRow = Prisma.AssetPurchaseOrderGetPayload<{ include: { lines: true } }>;

export function serializePurchaseOrder(o: OrderRow) {
  return {
    ...o,
    orderDate: toIsoDate(o.orderDate) ?? "",
    expectedDeliveryDate: toIsoDate(o.expectedDeliveryDate),
    subtotal: Number(o.subtotal),
    vatAmount: Number(o.vatAmount),
    discountAmount: Number(o.discountAmount),
    totalAmount: Number(o.totalAmount),
    approvedAt: o.approvedAt ? o.approvedAt.toISOString() : null,
    createdAt: o.createdAt.toISOString(),
    lines: o.lines.map((l) => ({ ...l, unitPrice: Number(l.unitPrice), vatPercent: Number(l.vatPercent), lineTotal: Number(l.lineTotal) })),
  };
}

/** A requisition put on an order goes to ORDERED; one taken off an order goes back to APPROVED. */
export async function linkRequisition(tx: Prisma.TransactionClient, requisitionId: string | null, on: boolean) {
  if (!requisitionId) return;
  if (on) {
    await tx.assetRequisition.updateMany({ where: { id: requisitionId, status: { in: ["APPROVED", "PROCUREMENT_REQUESTED"] } }, data: { status: "ORDERED" } });
  } else {
    // Only if nothing has been given against it yet and no other open order carries it.
    const other = await tx.assetPurchaseOrder.count({ where: { requisitionId, status: { in: ["PENDING", "APPROVED", "PARTIAL_RECEIVED"] } } });
    if (!other) await tx.assetRequisition.updateMany({ where: { id: requisitionId, status: "ORDERED" }, data: { status: "APPROVED" } });
  }
}
