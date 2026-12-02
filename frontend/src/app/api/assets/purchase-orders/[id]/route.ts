import { linkRequisition, preparePurchaseOrder, serializePurchaseOrder } from "@/features/assets/server/purchase-order";
import { badRequest, notFound } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { resetApproval } from "@/lib/approval/engine";
import { db } from "@/lib/prisma/client";
import { assertOfficeAccess, assetAccess } from "@/features/assets/server/scope";

type Context = { params: Promise<{ id: string }> };

/**
 * PUT /api/assets/purchase-orders/[id] — edit an order still waiting for approval (same
 * body as create). Approvals already given are cleared, so it goes through every stage again.
 */
export const PUT = apiHandler<Context>("purchase:write", async (request, context, actor) => {
  const { id } = await context.params;
  const access = await assetAccess(actor);
  const unitIds = access.unitIds;
  const prisma = db();
  const existing = await prisma.assetPurchaseOrder.findFirst({ where: { id, ...access.direct } });
  if (!existing) throw notFound("Asset purchase order not found.");
  if (existing.status !== "PENDING") {
    throw badRequest(`Asset PO ${existing.poNumber} is ${existing.status.replace(/_/g, " ").toLowerCase()}; only an order waiting for approval can be edited.`);
  }

  const body = (await request.json()) as Record<string, unknown>;
  const prepared = await preparePurchaseOrder(prisma, unitIds, body);
  assertOfficeAccess(access, prepared.header.officeId);

  const updated = await prisma.$transaction(async (tx) => {
    await tx.assetPurchaseOrderLine.deleteMany({ where: { orderId: id } });
    await resetApproval(tx, "Asset Purchase Order", id);
    const order = await tx.assetPurchaseOrder.update({
      where: { id },
      data: { businessUnitId: prepared.businessUnitId, ...prepared.header, lines: { create: prepared.lines } },
      include: { lines: true },
    });
    // The requisition link may have changed: release the old one, mark the new one ordered.
    if (existing.requisitionId !== prepared.header.requisitionId) {
      await linkRequisition(tx, existing.requisitionId, false);
      await linkRequisition(tx, prepared.header.requisitionId, true);
    }
    return order;
  });
  return ok(serializePurchaseOrder(updated));
});
