import { linkRequisition, serializePurchaseOrder } from "@/features/assets/server/purchase-order";
import { badRequest, notFound } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { db } from "@/lib/prisma/client";
import { assetAccess } from "@/features/assets/server/scope";

type Context = { params: Promise<{ id: string }> };

/**
 * POST /api/assets/purchase-orders/[id]/cancel { reason } — stop an order.
 * Nothing received yet: CANCELLED, and its requisition is free to order again.
 * Partly received: CLOSED — what arrived stays registered, the rest is not expected.
 */
export const POST = apiHandler<Context>("purchase:write", async (request, context, actor) => {
  const { id } = await context.params;
  const access = await assetAccess(actor);
  const prisma = db();
  const order = await prisma.assetPurchaseOrder.findFirst({ where: { id, ...access.direct } });
  if (!order) throw notFound("Asset purchase order not found.");
  if (!["PENDING", "APPROVED", "PARTIAL_RECEIVED"].includes(order.status)) {
    throw badRequest(`Asset PO ${order.poNumber} is ${order.status.replace(/_/g, " ").toLowerCase()} and cannot be cancelled.`);
  }
  const body = (await request.json().catch(() => ({}))) as { reason?: string };
  const reason = body.reason?.trim();
  if (!reason) throw badRequest("Give a reason for cancelling.");

  const partly = order.status === "PARTIAL_RECEIVED";
  const updated = await prisma.$transaction(async (tx) => {
    const u = await tx.assetPurchaseOrder.update({
      where: { id },
      data: {
        status: partly ? "CLOSED" : "CANCELLED",
        rejectionReason: `${partly ? "Closed" : "Cancelled"} by ${actor.name ?? actor.id}: ${reason}`,
      },
      include: { lines: true },
    });
    if (!partly) await linkRequisition(tx, order.requisitionId, false);
    return u;
  });
  return ok(serializePurchaseOrder(updated));
});
