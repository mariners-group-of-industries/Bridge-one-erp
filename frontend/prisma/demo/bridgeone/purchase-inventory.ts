/**
 * Purchase & Inventory demo for "BridgeOne Demo", through the same services the
 * screens use: requisitions, purchase orders in each status, goods receipts
 * (stock in), a supplier payment, and inventory transfers / adjustments / store
 * issues at the factory.
 */
import { approveDocument, createDocument } from "@/features/inventory/server/inventory.service";
import { ALL_PERMISSIONS, type Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { purchaseStore } from "@/lib/purchase-store/store";
import type { DemoMaster } from "./master";

const ACTOR_NAME = "Demo Procurement";
const actor: Actor = { id: "demo-purchase", name: ACTOR_NAME, role: "ADMINISTRATOR", isMaster: true, permissions: new Set(ALL_PERMISSIONS), companyScope: "ALL" };
const purchaseActor = { id: actor.id, name: ACTOR_NAME, isMaster: true };

function day(today: string, offset: number): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  const monthStart = `${today.slice(0, 7)}-01`;
  const value = d.toISOString().slice(0, 10);
  return offset < 0 && value < monthStart ? monthStart : value;
}

export async function seedDemoPurchaseInventory(master: DemoMaster, today: string, log: (line: string) => void) {
  const prisma = db();
  const items = await prisma.item.findMany({
    where: { businessUnitId: master.businessUnitId, canBePurchased: true },
    select: { id: true, code: true, name: true, uom: true, purchasePrice: true },
    orderBy: { code: "asc" },
  });
  const byCode = (code: string) => {
    const it = items.find((i) => i.code === code);
    if (!it) throw new Error(`Demo item ${code} missing`);
    return it;
  };
  const suppliers = await prisma.supplier.findMany({ where: { businessUnitId: master.businessUnitId }, select: { id: true, name: true }, orderBy: { code: "asc" } });
  const supplier = (name: RegExp) => suppliers.find((s) => name.test(s.name))!;
  const factory = master.offices.factory;
  const materialWh = master.warehouses["Material Store"];
  const packWh = master.warehouses["Packaging Store"];
  const fgWh = master.warehouses["Finished Goods (FG) Store"];
  const maintWh = master.warehouses["Maintenance Store"];

  const reqLine = (code: string, qty: number) => {
    const it = byCode(code);
    const price = Number(it.purchasePrice ?? 0);
    return { itemId: it.id, itemCode: it.code, itemName: it.name, uom: it.uom, quantity: qty, estimatedUnitPrice: price, lineTotal: qty * price };
  };
  const poLine = (code: string, qty: number, price?: number) => {
    const it = byCode(code);
    const unitPrice = price ?? Number(it.purchasePrice ?? 0);
    return {
      itemId: it.id, itemCode: it.code, itemName: it.name, uom: it.uom, orderedQuantity: qty, unitPrice,
      receivedQuantity: 0, returnedQuantity: 0, outstandingQuantity: qty, discountPercentage: 0, discountAmount: 0, taxPercentage: 0, taxAmount: 0, lineTotal: qty * unitPrice,
    };
  };

  // Some setups approve on creation; approve only what is still waiting.
  const approve = async (id: string) => {
    const po = await purchaseStore.getPurchaseOrderById(id, purchaseActor);
    if (po?.status === "PENDING_APPROVAL" || po?.status === "DRAFT") await purchaseStore.updatePurchaseOrderStatus(id, "APPROVE", ACTOR_NAME, undefined, purchaseActor);
  };
  const approveReq = async (id: string, note?: string) => {
    const req = await purchaseStore.getRequisitionById(id, purchaseActor);
    if (req?.status === "SUBMITTED" || req?.status === "DRAFT") await purchaseStore.updateRequisitionStatus(id, "APPROVE", ACTOR_NAME, note, purchaseActor);
  };

  // ── Requisitions ──
  const requisition = (warehouseId: string, department: string, lines: ReturnType<typeof reqLine>[], offset: number, why: string) =>
    purchaseStore.createRequisition({
      companyId: master.companyId, officeId: factory.id, warehouseId, requestType: "LOCAL", department, requesterName: "Factory Manager",
      purchaseMethod: "DIRECT", requestDate: day(today, offset), requiredDeliveryDate: day(today, offset + 7), businessJustification: why, items: lines,
    }, ACTOR_NAME, purchaseActor);
  const reqMaterials = await requisition(materialWh, "Production", [reqLine("RM-2001", 1500), reqLine("RM-2004", 800), reqLine("RM-2007", 120)], -20, "Raw materials for this month's snacks production plan");
  await approveReq(reqMaterials.id, "Within budget");
  const reqPack = await requisition(packWh, "Production", [reqLine("PM-3001", 60000), reqLine("PM-3003", 2500)], -10, "Packaging for the festive season run");
  await approveReq(reqPack.id);
  const reqSpares = await requisition(maintWh, "Maintenance", [reqLine("SP-4001", 2), reqLine("SP-4002", 4)], -2, "Replace worn conveyor belt and sealing heaters on Line 2");

  // ── Purchase orders ──
  const order = (supplierId: string, warehouseId: string, lines: ReturnType<typeof poLine>[], offset: number, requisitionId?: string) =>
    purchaseStore.createPurchaseOrder({
      companyId: master.companyId, requisitionId, supplierId, officeId: factory.id, warehouseId, orderDate: day(today, offset), expectedDeliveryDate: day(today, offset + 5),
      paymentTerms: "Net 30 Days", deliveryTerms: "FOB Warehouse", shippingFee: 0, items: lines,
    }, ACTOR_NAME, purchaseActor);

  const poMaterials = await order(supplier(/Delta Agro/).id, materialWh, [poLine("RM-2001", 1500), poLine("RM-2007", 120)], -18, reqMaterials.id);
  await approve(poMaterials.id);
  const poOil = await order(supplier(/Bay Edible/).id, materialWh, [poLine("RM-2004", 800), poLine("RM-2003", 600)], -15);
  await approve(poOil.id);
  const poPack = await order(supplier(/Sunrise Packaging/).id, packWh, [poLine("PM-3001", 60000), poLine("PM-3003", 2500)], -8, reqPack.id);
  await approve(poPack.id);
  const poFlour = await order(supplier(/Golden Grain/).id, materialWh, [poLine("RM-2002", 2000), poLine("RM-2006", 900)], -3);
  const poPulp = await order(supplier(/Asia Pulp/).id, materialWh, [poLine("RM-2005", 1200, 210)], -1);
  await approve(poPulp.id);

  // ── Goods receipts: full, full, partial ──
  const receive = async (po: { id: string }, qty: (code: string, ordered: number) => number, offset: number, challan: string) => {
    const full = await purchaseStore.getPurchaseOrderById(po.id, purchaseActor);
    const grn = await purchaseStore.createGoodsReceipt({
      purchaseOrderId: po.id,
      receiptDate: day(today, offset),
      challanNumber: challan,
      items: full!.items.map((it) => ({ poItemId: it.id, itemId: it.itemId, itemName: it.itemName, currentReceivedQuantity: qty(it.itemCode, it.orderedQuantity), rejectedDamagedQuantity: 0, unitPrice: it.unitPrice })),
    }, ACTOR_NAME, purchaseActor);
    if ((await db().goodsReceipt.findUnique({ where: { id: grn.id }, select: { status: true } }))?.status === "DRAFT") {
      await purchaseStore.decideGoodsReceipt(grn.id, "approve", ACTOR_NAME, undefined, purchaseActor);
    }
    return grn;
  };
  const grnMaterials = await receive(poMaterials, (_c, q) => q, -14, "CH-DA-4471");
  await receive(poOil, (_c, q) => q, -11, "CH-BE-0928");
  await receive(poPack, (code, q) => (code === "PM-3001" ? q / 2 : q), -4, "CH-SP-1180");

  // ── Supplier payment for the first receipt ──
  const bank = await prisma.bankAccount.findFirst({ select: { id: true } });
  const payment = await purchaseStore.createSupplierPayment({
    supplierId: supplier(/Delta Agro/).id, receiptId: grnMaterials.id, officeId: factory.id, amount: 150000, method: "BANK", bankAccountId: bank?.id,
    referenceNumber: "TRF-DEMO-0001", paymentDate: day(today, -6), remarks: "Part payment against GRN",
  }, ACTOR_NAME, purchaseActor);
  const paymentId = payment && typeof payment === "object" && "id" in payment ? String((payment as { id: string }).id) : null;
  if (paymentId && (await prisma.supplierPayment.findUnique({ where: { id: paymentId }, select: { status: true } }))?.status === "DRAFT") {
    await purchaseStore.decideSupplierPayment(paymentId, "approve", ACTOR_NAME, undefined, purchaseActor);
  }
  log(`Purchase: 3 requisitions (1 pending: ${reqSpares.requisitionNumber}), 5 orders (${poFlour.poNumber} pending), 3 receipts, 1 supplier payment.`);

  // ── Inventory documents at the factory ──
  const potato = byCode("RM-2001").id;
  const spice = byCode("RM-2007").id;
  const pouch = byCode("PM-3001").id;
  const doc = async (type: "TRANSFER" | "STORE_ISSUE" | "STOCK_UPDATE" | "STORE_REQUISITION", input: Record<string, unknown>, approveIt: boolean) => {
    const created = await createDocument(actor, type, input);
    if (approveIt && created.status === "PENDING") await approveDocument(actor, type, created.id, {});
    return created;
  };
  await doc("TRANSFER", { docDate: day(today, -3), officeId: factory.id, warehouseId: packWh, toWarehouseId: materialWh, remarks: "Pouches to the production floor store", lines: [{ itemId: pouch, qty: 10000 }] }, true);
  await doc("STORE_ISSUE", { docDate: day(today, -2), officeId: factory.id, warehouseId: materialWh, partyName: "Snacks Line", remarks: "Issue for trial batch", lines: [{ itemId: spice, qty: 5 }] }, true);
  await doc("STOCK_UPDATE", { docDate: day(today, -1), officeId: factory.id, warehouseId: materialWh, subtype: "Damage", remarks: "Monthly count: moisture damaged bags", lines: [{ itemId: potato, qty: -12 }] }, false);
  await doc("STORE_REQUISITION", { docDate: day(today, 0), officeId: factory.id, warehouseId: fgWh, partyName: "Quality Control", remarks: "Samples for shelf-life test", lines: [{ itemId: potato, qty: 2 }] }, false);
  log("Inventory: transfer and store issue approved; stock adjustment and store requisition pending.");
}
