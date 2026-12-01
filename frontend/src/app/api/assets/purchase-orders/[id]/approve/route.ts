import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { badRequest, notFound } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { approvalNote, decideWithPipeline } from "@/lib/approval/engine";
import { db } from "@/lib/prisma/client";

const toIsoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/** POST /api/assets/purchase-orders/[id]/approve — Multilayer Approval for Asset Purchase Order. */
export const POST = apiHandler<{ params: Promise<{ id: string }> }>(
  "purchase:write",
  async (request, context, actor) => {
    const { id } = await context.params;
    const unitIds = await scopedBusinessUnitIds(actor);
    const prisma = db();
    const existing = await prisma.assetPurchaseOrder.findFirst({
      where: { id, businessUnitId: { in: unitIds } },
      include: { lines: true },
    });
    if (!existing) throw notFound("Asset purchase order not found.");
    if (existing.status !== "PENDING") {
      throw badRequest(`Asset PO ${existing.poNumber} is already ${existing.status.replace(/_/g, " ")}.`);
    }

    const body = (await request.json().catch(() => ({}))) as { comment?: string; comments?: string };
    const comment = (body.comment ?? body.comments ?? "").trim() || null;

    const result = await decideWithPipeline(
      actor,
      {
        feature: "Asset Purchase Order",
        documentId: existing.id,
        businessUnitId: existing.businessUnitId,
        amount: Number(existing.totalAmount),
        comment,
      },
      "approve",
      async (tx) => {
        await tx.assetPurchaseOrder.update({
          where: { id: existing.id },
          data: {
            status: "APPROVED",
            approvedBy: actor.name ?? actor.id,
            approvedAt: new Date(),
          },
        });
      }
    );

    const updated = await prisma.assetPurchaseOrder.findUniqueOrThrow({
      where: { id: existing.id },
      include: { lines: true },
    });

    return ok({
      ...updated,
      orderDate: toIsoDate(updated.orderDate) ?? "",
      expectedDeliveryDate: toIsoDate(updated.expectedDeliveryDate),
      subtotal: Number(updated.subtotal),
      vatAmount: Number(updated.vatAmount),
      discountAmount: Number(updated.discountAmount),
      totalAmount: Number(updated.totalAmount),
      approvedAt: updated.approvedAt ? updated.approvedAt.toISOString() : null,
      createdAt: updated.createdAt.toISOString(),
      lines: updated.lines.map((l) => ({
        ...l,
        unitPrice: Number(l.unitPrice),
        vatPercent: Number(l.vatPercent),
        lineTotal: Number(l.lineTotal),
      })),
      final: result?.final ?? true,
      approvalNote: result ? approvalNote(result) : null,
    });
  }
);
