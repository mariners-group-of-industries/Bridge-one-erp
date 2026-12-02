import { badRequest } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { currentStages } from "@/lib/approval/engine";
import { db } from "@/lib/prisma/client";
import { nextMonthlyDocNo } from "@/lib/doc-serial";
import { linkRequisition, preparePurchaseOrder, serializePurchaseOrder } from "@/features/assets/server/purchase-order";
import { assertOfficeAccess, assetAccess } from "@/features/assets/server/scope";

const toIsoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);


export const GET = apiHandler("purchase:read", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const prisma = db();
  const status = new URL(request.url).searchParams.get("status") || undefined;

  const orders = await prisma.assetPurchaseOrder.findMany({
    where: {
      ...access.direct,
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
  const access = await assetAccess(actor);
  const unitIds = access.unitIds;
  if (!unitIds.length) throw badRequest("No business unit assigned.");
  const body = (await request.json()) as Record<string, unknown>;
  const prisma = db();
  const prepared = await preparePurchaseOrder(prisma, unitIds, body);
  assertOfficeAccess(access, prepared.header.officeId);

  const created = await prisma.$transaction(async (tx) => {
    const poNumber = await nextMonthlyDocNo("APO", prepared.officeName, prepared.orderDateInput || prepared.header.orderDate, async (stem) =>
      (
        await tx.assetPurchaseOrder.findFirst({
          where: { poNumber: { startsWith: stem } },
          orderBy: { poNumber: "desc" },
          select: { poNumber: true },
        })
      )?.poNumber,
    );
    const po = await tx.assetPurchaseOrder.create({
      data: {
        businessUnitId: prepared.businessUnitId,
        poNumber,
        ...prepared.header,
        status: "PENDING",
        createdBy: actor.name ?? actor.id,
        lines: { create: prepared.lines },
      },
      include: { lines: true },
    });
    await linkRequisition(tx, prepared.header.requisitionId, true);
    return po;
  });

  return ok(serializePurchaseOrder(created));
});
