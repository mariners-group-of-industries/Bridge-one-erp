import { prepareRequisition, REQUISITION_WITH_LINES, serializeRequisition } from "@/features/assets/server/requisition";
import { badRequest, notFound } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { resetApproval } from "@/lib/approval/engine";
import { db } from "@/lib/prisma/client";
import { assertOfficeAccess, assetAccess } from "@/features/assets/server/scope";

type Context = { params: Promise<{ id: string }> };

/**
 * PUT /api/assets/requisitions/[id] — edit a requisition still waiting for approval
 * (same body as create). Approvals already given are cleared: the changed request
 * goes through every stage again.
 */
export const PUT = apiHandler<Context>("purchase:write", async (request, context, actor) => {
  const { id } = await context.params;
  const access = await assetAccess(actor);
  const unitIds = access.unitIds;
  const prisma = db();
  const existing = await prisma.assetRequisition.findFirst({ where: { id, ...access.direct } });
  if (!existing) throw notFound("Asset requisition not found.");
  if (existing.status !== "PENDING") {
    throw badRequest(`Requisition ${existing.requisitionNo} is ${existing.status.replace(/_/g, " ").toLowerCase()}; only a requisition waiting for approval can be edited.`);
  }

  const body = (await request.json()) as Record<string, unknown>;
  const prepared = await prepareRequisition(prisma, unitIds, body, existing.requestedByName);
  assertOfficeAccess(access, prepared.header.officeId);

  const updated = await prisma.$transaction(async (tx) => {
    await tx.assetRequisitionLine.deleteMany({ where: { requisitionId: id } });
    await resetApproval(tx, "Asset Requisition", id);
    return tx.assetRequisition.update({
      where: { id },
      data: { businessUnitId: prepared.businessUnitId, ...prepared.header, lines: { create: prepared.lines } },
      include: REQUISITION_WITH_LINES,
    });
  });
  return ok(serializeRequisition(updated));
});
