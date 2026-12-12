import { NextResponse } from "next/server";
import { apiHandler } from "@/lib/api/handler";
import { db } from "@/lib/prisma/client";
import type { Actor } from "@/lib/auth/actor";
import { posBusinessUnitIds } from "@/features/pos/server/pos-setup.service";
import { formatNumber, nextNumber } from "@/features/sales/lib/sequence";

const THRESHOLD = 10;
const TARGET_STOCK = 30;
const num = (v: unknown) => Number(v ?? 0);
const DEPARTMENT = "POS / Store Auto-Reorder";
/** Item master type "Service" (dishes, services) carries no stock, so it is never reordered. */
const isServiceItem = (itemType: string | null | undefined) => (itemType ?? "").trim().toLowerCase() === "service";

async function findLowStockItems(actor: Actor, requestedUnitId?: string | null) {
  // The unit picked in the top bar (or asked for), among those that use POS.
  const [unitId] = await posBusinessUnitIds(actor, requestedUnitId);
  if (!unitId) return { unitId: "", officeId: "", warehouseId: null as string | null, items: [] };

  // The store the POS sells from: the first active counter's warehouse, else the unit's first warehouse.
  const counter = await db().posCounter.findFirst({
    where: { businessUnitId: unitId, isActive: true },
    orderBy: { code: "asc" },
    select: { warehouse: { select: { id: true, officeId: true } } },
  });
  const warehouse =
    counter?.warehouse ?? (await db().warehouse.findFirst({ where: { office: { businessUnitId: unitId } }, orderBy: { name: "asc" }, select: { id: true, officeId: true } }));
  if (!warehouse) return { unitId, officeId: "", warehouseId: null as string | null, items: [] };

  const [stockAgg, catalog] = await Promise.all([
    db().stockEntry.groupBy({ by: ["itemId"], where: { warehouseId: warehouse.id }, _sum: { qty: true } }),
    db().item.findMany({
      where: { businessUnitId: unitId, isActive: true },
      select: { id: true, code: true, name: true, uom: true, itemType: true, salesRate: true, purchasePrice: true },
      orderBy: { name: "asc" },
    }),
  ]);

  const onHandMap = new Map(stockAgg.map((s) => [s.itemId, num(s._sum.qty)]));
  const items = catalog
    .filter((item) => !isServiceItem(item.itemType))
    .map((item) => {
      const onHand = Math.round((onHandMap.get(item.id) ?? 0) * 1000) / 1000;
      const suggestedQty = Math.max(0, Math.ceil(TARGET_STOCK - onHand));
      // What it costs to buy; without a purchase price, a rough 60% of the selling price.
      const estRate = num(item.purchasePrice) > 0 ? num(item.purchasePrice) : Math.round(num(item.salesRate) * 0.6);
      return {
        id: item.id,
        code: item.code,
        name: item.name,
        uom: item.uom || "Pcs",
        onHand,
        suggestedQty,
        estimatedUnitPrice: estRate,
      };
    })
    .filter((i) => i.onHand <= THRESHOLD && i.suggestedQty > 0);

  return { unitId, officeId: warehouse.officeId, warehouseId: warehouse.id, items };
}

const unitOf = (request: Request) => new URL(request.url).searchParams.get("businessUnitId");

async function handleGET(request: Request, _context: unknown, actor: Actor) {
  const data = await findLowStockItems(actor, unitOf(request));
  return NextResponse.json({ success: true, data: data.items });
}

async function handlePOST(request: Request, _context: unknown, actor: Actor) {
  const { unitId, officeId, warehouseId, items } = await findLowStockItems(actor, unitOf(request));
  if (!unitId || !officeId) {
    return NextResponse.json({ success: false, error: "Select a business unit with an office first." }, { status: 400 });
  }
  if (items.length === 0) {
    return NextResponse.json({ success: true, data: { created: false, message: "All stock levels are above the reorder threshold." } });
  }

  const today = new Date();
  const requiredDate = new Date(today.getTime() + 2 * 86_400_000);
  const picked = items.slice(0, 40);
  const totalEstimated = picked.reduce((sum, i) => sum + i.suggestedQty * i.estimatedUnitPrice, 0);

  // One auto draft at a time: pressing the button again does not pile up duplicate requisitions.
  const open = await db().purchaseRequisition.findFirst({
    where: { businessUnitId: unitId, department: DEPARTMENT, status: "DRAFT" },
    orderBy: { createdAt: "desc" },
    select: { number: true },
  });
  if (open) {
    return NextResponse.json({ success: true, data: { created: false, message: `Draft ${open.number} is still open. Review or submit it before making another.` } });
  }

  const created = await db().$transaction(async (tx) => {
    const seq = await nextNumber(tx, unitId, "PR_AUTO", today.getUTCFullYear());
    const number = formatNumber("PR-AUTO", today.getUTCFullYear(), seq);
    return tx.purchaseRequisition.create({
      data: {
        businessUnitId: unitId,
        officeId,
        warehouseId,
        number,
        department: DEPARTMENT,
        requestedBy: actor.name || "System Auto-Reorder",
        requisitionDate: today,
        requiredDate,
        status: "DRAFT",
        priority: "HIGH",
        totalEstimated,
        notes: `Auto-generated from low stock items (on hand <= ${THRESHOLD}).`,
        lines: {
          create: picked.map((item, idx) => ({
            lineNo: idx + 1,
            itemId: item.id,
            itemCode: item.code,
            itemName: item.name,
            uom: item.uom,
            quantity: item.suggestedQty,
            estimatedUnitPrice: item.estimatedUnitPrice,
            lineTotal: item.suggestedQty * item.estimatedUnitPrice,
            remarks: `On hand: ${item.onHand}`,
          })),
        },
      },
      select: { id: true, number: true, totalEstimated: true },
    });
  });

  return NextResponse.json(
    {
      success: true,
      data: { created: true, requisitionId: created.id, number: created.number, itemCount: picked.length, totalEstimated: num(created.totalEstimated) },
    },
    { status: 201 },
  );
}

export const GET = apiHandler("sales:read", handleGET);
export const POST = apiHandler("sales:write", handlePOST);
