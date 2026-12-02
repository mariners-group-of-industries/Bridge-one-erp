import { badRequest, notFound } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { nextMonthlyDocStart, resolveOfficeNameById, SERIAL_PADDING } from "@/lib/doc-serial";
import { db } from "@/lib/prisma/client";
import { recordRequisitionFulfilment } from "@/features/assets/server/requisition";
import { assetAccess } from "@/features/assets/server/scope";

const toIsoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/**
 * POST /api/assets/purchase-orders/[id]/receive
 * Receives an approved Asset Purchase Order and auto-registers each unit as a Fixed Asset
 * in the Asset Registry (MG-<CAT>-<YEAR>-<SEQ>), updating PO & linked Requisition statuses.
 */
export const POST = apiHandler<{ params: Promise<{ id: string }> }>(
  "purchase:write",
  async (request, context, actor) => {
    const { id } = await context.params;
    const access = await assetAccess(actor);
    const prisma = db();

    const order = await prisma.assetPurchaseOrder.findFirst({
      where: { id, ...access.direct },
      include: { lines: true },
    });
    if (!order) throw notFound("Asset purchase order not found.");
    if (order.status !== "APPROVED" && order.status !== "PARTIAL_RECEIVED") {
      throw badRequest(`Only Approved Asset Purchase Orders can be received (current status: ${order.status.replace(/_/g, " ")}).`);
    }

    const body = (await request.json().catch(() => ({}))) as {
      invoiceNumber?: string;
      lines?: { lineId: string; receiveQty: number }[];
    };
    const requestedMap = new Map((body.lines ?? []).map((l) => [l.lineId, Math.max(0, Math.floor(Number(l.receiveQty) || 0))]));

    const categories = await prisma.assetCategory.findMany({ where: { businessUnitId: order.businessUnitId } });
    const catById = new Map(categories.map((c) => [c.id, c]));
    let fallbackCategory = categories[0] ?? null;
    if (!fallbackCategory) {
      fallbackCategory = await prisma.assetCategory.create({
        data: {
          businessUnitId: order.businessUnitId,
          code: "GEN",
          name: "General Assets",
          depreciationMethod: "STRAIGHT_LINE",
          usefulLifeYears: 5,
          depreciationRate: 20,
          salvagePercent: 5,
        },
      });
    }

    const receiveDate = new Date();
    const result = await prisma.$transaction(async (tx) => {
      const officeName = order.officeName || (await resolveOfficeNameById(tx, order.officeId));
      const registeredAssets: { id: string; assetTag: string; assetName: string }[] = [];
      const receivedUnits: { categoryId: string | null }[] = [];
      let allReceived = true;

      for (const line of order.lines) {
        const remaining = Math.max(0, line.quantity - line.receivedQuantity);
        const qtyToReceive = body.lines ? Math.min(remaining, requestedMap.get(line.id) ?? 0) : remaining;

        if (qtyToReceive > 0) {
          const cat = (line.categoryId ? catById.get(line.categoryId) : null) ?? fallbackCategory!;
          const { stem, nextSeq } = await nextMonthlyDocStart(cat.code, officeName, receiveDate, async (s) =>
            (
              await tx.asset.findFirst({
                where: { assetTag: { startsWith: s } },
                orderBy: { assetTag: "desc" },
                select: { assetTag: true },
              })
            )?.assetTag,
          );
          const unitCost = Number(line.unitPrice);
          const salvageValue = Math.round((unitCost * Number(cat.salvagePercent)) / 100);

          for (let i = 0; i < qtyToReceive; i++) {
            const assetTag = `${stem}${String(nextSeq + i).padStart(SERIAL_PADDING, "0")}`;
            const created = await tx.asset.create({
              data: {
                businessUnitId: order.businessUnitId,
                officeId: order.officeId,
                department: order.department,
                assetTag,
                assetName: line.itemName,
                categoryId: cat.id,
                description: line.specification,
                brand: line.brand,
                model: line.model,
                barcode: assetTag,
                locationId: order.locationId,
                supplierId: order.supplierId,
                supplierName: order.supplierName,
                acquisitionType: "PO_GRN",
                poNumber: order.poNumber,
                invoiceNumber: body.invoiceNumber?.trim() || null,
                purchaseDate: order.orderDate,
                capitalizationDate: new Date(),
                purchaseCost: unitCost,
                capitalizedCost: unitCost,
                salvageValue,
                usefulLifeYears: cat.usefulLifeYears,
                depreciationMethod: cat.depreciationMethod,
                depreciationRate: cat.depreciationRate,
                accumulatedDepreciation: 0,
                netBookValue: unitCost,
                lifecycleStatus: "ACTIVE",
                allocationStatus: "AVAILABLE",
                physicalCondition: "NEW",
                remarks: `Received against Asset PO ${order.poNumber}${order.requisitionNo ? ` (Req: ${order.requisitionNo})` : ""}`,
                createdBy: actor.name ?? actor.id,
                updatedBy: actor.name ?? actor.id,
                activityLogs: {
                  create: {
                    action: "REGISTERED_FROM_PO",
                    description: `Asset ${assetTag} received & registered from Asset PO ${order.poNumber} (Supplier: ${order.supplierName}, Cost: ৳${unitCost.toLocaleString("en-IN")}).`,
                    actorName: actor.name ?? actor.id,
                  },
                },
              },
              select: { id: true, assetTag: true, assetName: true },
            });
            registeredAssets.push(created);
            receivedUnits.push({ categoryId: cat.id });
          }

          await tx.assetPurchaseOrderLine.update({
            where: { id: line.id },
            data: { receivedQuantity: line.receivedQuantity + qtyToReceive },
          });
        }

        if (line.receivedQuantity + qtyToReceive < line.quantity) {
          allReceived = false;
        }
      }

      if (!registeredAssets.length) {
        throw badRequest("No remaining asset quantity to receive on this purchase order.");
      }

      const nextStatus = allReceived ? "RECEIVED" : "PARTIAL_RECEIVED";
      const updatedOrder = await tx.assetPurchaseOrder.update({
        where: { id: order.id },
        data: { status: nextStatus },
        include: { lines: true },
      });

      // Each received unit counts against its requisition line; fulfilled when all are given.
      if (order.requisitionId) {
        await recordRequisitionFulfilment(tx, order.requisitionId, receivedUnits, actor.name ?? actor.id);
      }

      return { updatedOrder, registeredAssets };
    });

    return ok({
      order: {
        ...result.updatedOrder,
        orderDate: toIsoDate(result.updatedOrder.orderDate) ?? "",
        expectedDeliveryDate: toIsoDate(result.updatedOrder.expectedDeliveryDate),
        subtotal: Number(result.updatedOrder.subtotal),
        vatAmount: Number(result.updatedOrder.vatAmount),
        discountAmount: Number(result.updatedOrder.discountAmount),
        totalAmount: Number(result.updatedOrder.totalAmount),
        approvedAt: result.updatedOrder.approvedAt ? result.updatedOrder.approvedAt.toISOString() : null,
        createdAt: result.updatedOrder.createdAt.toISOString(),
        lines: result.updatedOrder.lines.map((l) => ({
          ...l,
          unitPrice: Number(l.unitPrice),
          vatPercent: Number(l.vatPercent),
          lineTotal: Number(l.lineTotal),
        })),
      },
      registeredAssets: result.registeredAssets,
    });
  }
);
