import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { badRequest, notFound } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { decideWithPipeline } from "@/lib/approval/engine";
import { db } from "@/lib/prisma/client";

const toIsoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/** POST /api/assets/requisitions/[id]/reject — rejects Asset Requisition in Multilayer Approval. */
export const POST = apiHandler<{ params: Promise<{ id: string }> }>(
  "purchase:write",
  async (request, context, actor) => {
    const { id } = await context.params;
    const unitIds = await scopedBusinessUnitIds(actor);
    const prisma = db();
    const existing = await prisma.assetRequisition.findFirst({
      where: { id, businessUnitId: { in: unitIds } },
    });
    if (!existing) throw notFound("Asset requisition not found.");
    if (existing.status !== "PENDING") {
      throw badRequest(`Requisition ${existing.requisitionNo} is already ${existing.status.replace(/_/g, " ")}.`);
    }

    const body = (await request.json().catch(() => ({}))) as { comment?: string; comments?: string; rejectionReason?: string };
    const reason = (body.comment ?? body.comments ?? body.rejectionReason ?? "").trim() || null;

    await decideWithPipeline(
      actor,
      {
        feature: "Asset Requisition",
        documentId: existing.id,
        businessUnitId: existing.businessUnitId,
        amount: Number(existing.estimatedBudget),
        comment: reason,
      },
      "reject",
      async (tx) => {
        await tx.assetRequisition.update({
          where: { id: existing.id },
          data: {
            status: "REJECTED",
            rejectionReason: reason,
          },
        });
      }
    );

    const updated = await prisma.assetRequisition.findUniqueOrThrow({ where: { id: existing.id } });
    return ok({
      ...updated,
      estimatedBudget: Number(updated.estimatedBudget),
      requiredDate: toIsoDate(updated.requiredDate),
      approvedAt: updated.approvedAt ? updated.approvedAt.toISOString() : null,
      createdAt: updated.createdAt.toISOString(),
    });
  }
);
