import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: () => testPrisma() };
});

import { markNoOrder, previewRetailOrder, retailOrderForm, retailOrderSheet } from "@/features/rtm/server/retail-order.service";
import { deliverySheet, deliveryDistributors, directDeliveryForm, directDeliverySheet } from "@/features/rtm/server/delivery.service";
import { cancelCollection, collectionOutlets, collectionSheet } from "@/features/rtm/server/collection.service";
import { cancelReturn, createReturn, returnSheet } from "@/features/rtm/server/return.service";
import { cancelOrder, createCollection, createOrder, deliverOrders, directDelivery, listCollections, listDeliveries, listOrders, outletBalances } from "@/features/rtm/server/sales.service";
import { adjustmentTemplate, bulkAdjust, cancelTransfer, createAdjustment, issueTransfer, listAdjustments, listTransfers, requestTransfer, reviewAdjustment, reviewTransfer, rollbackAdjustment, transferItemOptions } from "@/features/rtm/server/stock.service";
import ExcelJS from "exceljs";
import { withOffice } from "@/features/rtm/server/common";
import { distributorStockOptions, distributorStockReport } from "@/features/rtm/server/distributor-stock.service";
import { territoryFilters } from "@/features/rtm/server/territory.service";
import { ledgerOutlets, outletLedgerSummary } from "@/features/rtm/server/outlet-ledger.service";
import { rtmSalesReport, rtmSalesReportOptions } from "@/features/rtm/server/sales-analytics.service";
import { geoSalesOutlets, geoSalesReport, outletReport } from "@/features/rtm/server/geo-sales.service";
import { deliveryReport } from "@/features/rtm/server/delivery-report.service";
import { adminActor, businessUnitInput, companyInput, officeInput } from "./helpers/fixtures";
import { resetTestDb, startTestDb, stopTestDb, testPrisma } from "./helpers/test-db";

const DATE = "2026-12-03";
const day = (v: string) => new Date(`${v}T00:00:00.000Z`);

let bu: string;
let srId: string;
let tsmId: string;
const node: Record<string, string> = {};
const item: Record<string, string> = {};
const outlet: Record<string, string> = {};
let specialId: string;
let distributorId: string;

beforeAll(async () => {
  await startTestDb();
});
afterAll(async () => {
  await stopTestDb();
});

beforeEach(async () => {
  await resetTestDb();
  const db = testPrisma();
  const companyId = (await db.company.create({ data: companyInput })).id;
  bu = (await db.businessUnit.create({ data: { ...businessUnitInput, companyId } })).id;
  const officeId = (await db.office.create({ data: { ...officeInput, businessUnitId: bu } })).id;
  distributorId = (await db.customer.create({ data: { businessUnitId: bu, code: "D-001", name: "Rahman Distribution", customerType: "DISTRIBUTOR" } })).id;

  // Sales Setup: Territory › Base Point › Route › Market (two routes under the base point).
  const layers = [
    ["TER", "Territory"],
    ["BP", "Base Point"],
    ["RTE", "Route"],
    ["MKT", "Market"],
  ];
  const layerId: string[] = [];
  for (const [i, [code, name]] of layers.entries()) layerId.push((await db.salesTerritoryLayer.create({ data: { businessUnitId: bu, level: i + 1, code, name } })).id);
  const add = async (code: string, layer: number, parent: string | null) => (node[code] = (await db.salesTerritoryNode.create({ data: { businessUnitId: bu, layerId: layerId[layer], parentId: parent, code, name: code } })).id);
  await add("TER-1", 0, null);
  await add("BP-BADDA", 1, node["TER-1"]);
  await add("BP-OTHER", 1, node["TER-1"]);
  await add("RTE-SOUTH", 2, node["BP-BADDA"]);
  await add("RTE-NORTH", 2, node["BP-BADDA"]);
  await add("MKT-SOUTH", 3, node["RTE-SOUTH"]);
  await add("MKT-NORTH", 3, node["RTE-NORTH"]);

  // The SR sits on the base point, the TSM on the territory.
  const employee = (code: string, name: string) => db.employee.create({ data: { officeId, employeeCode: code, attendanceId: code, name, joiningDate: day("2024-01-01") } });
  srId = (await employee("SR-1", "Sumon SR")).id;
  tsmId = (await employee("TSM-1", "Masud TSM")).id;
  await db.salesTerritoryEmployee.create({ data: { nodeId: node["BP-BADDA"], employeeId: srId } });
  await db.salesTerritoryEmployee.create({ data: { nodeId: node["TER-1"], employeeId: tsmId } });

  // Items: two with a Standard Price, one without (not orderable).
  const newItem = async (code: string, name: string) => (item[code] = (await db.item.create({ data: { businessUnitId: bu, code, name, uom: "PCS", salesRate: 1 } })).id);
  await newItem("ATTA", "Marine Atta 1kg");
  await newItem("TRINK", "Trink Mango 7gm");
  await newItem("FOIL", "Bonruti Foil");
  await db.standardPrice.create({ data: { businessUnitId: bu, itemId: item.ATTA, effectiveFrom: day("2026-01-01"), tradingPrice: 50, mrp: 65 } });
  await db.standardPrice.create({ data: { businessUnitId: bu, itemId: item.ATTA, effectiveFrom: day("2026-12-01"), tradingPrice: 55, mrp: 70 } });
  await db.standardPrice.create({ data: { businessUnitId: bu, itemId: item.TRINK, effectiveFrom: day("2026-01-01"), tradingPrice: 3.96, mrp: 5 } });

  // Offers: a Product Discount of 10% on Atta; a Special Discount of 20 Tk on orders of 500 Tk+ (every outlet).
  const offer = { businessUnitId: bu, validFrom: day("2026-12-01"), validTo: day("2026-12-31"), createdBy: "test" };
  await db.rtmOffer.create({ data: { ...offer, kind: "PRODUCT", name: "Atta 10%", items: { create: [{ lineNo: 1, itemId: item.ATTA, discountBy: "PERCENT", discountValue: 10 }] } } });
  specialId = (await db.rtmOffer.create({ data: { ...offer, kind: "SPECIAL", name: "Big basket", isOpen: true, minAmount: 500, discountBy: "AMOUNT", discountAmount: 20 } })).id;

  const newOutlet = async (code: string, market: string) => {
    const o = await db.rtmOutlet.create({ data: { businessUnitId: bu, code, name: `Outlet ${code}`, distributorId, createdBy: "test", areas: { create: [{ nodeId: node[market], lineNo: 1 }] } } });
    outlet[code] = o.id;
  };
  await newOutlet("O-1", "MKT-SOUTH");
  await newOutlet("O-2", "MKT-SOUTH");
  await newOutlet("O-3", "MKT-NORTH");
});

describe("Retail Order filters", () => {
  it("lists a base point's SR under its routes and markets, but not managers above it", async () => {
    const t = await territoryFilters(adminActor);
    expect(t.basePoints.map((b) => b.id).sort()).toEqual([node["BP-BADDA"], node["BP-OTHER"]].sort());
    expect(t.routes.filter((r) => r.parentId === node["BP-BADDA"]).map((r) => r.id).sort()).toEqual([node["RTE-NORTH"], node["RTE-SOUTH"]].sort());
    const underMarket = t.salesForce.filter((s) => s.nodeIds.includes(node["MKT-SOUTH"])).map((s) => s.id);
    expect(underMarket).toEqual([srId]);
    // The TSM still covers the territory and shows when the base point is picked (assigned above it).
    expect(t.salesForce.find((s) => s.id === tsmId)?.nodeIds).toContain(node["TER-1"]);
  });
});

describe("Retail Order list", () => {
  it("lists the market's outlets as Pending with the SR covering the market", async () => {
    const rows = await retailOrderSheet(adminActor, { date: DATE, basePointId: node["BP-BADDA"], routeId: node["RTE-SOUTH"], marketId: node["MKT-SOUTH"] });
    expect(rows.map((r) => r.outletCode)).toEqual(["O-1", "O-2"]);
    expect(rows[0]).toMatchObject({ status: "PENDING", srId, itemQty: 0 });
    // A whole base point lists the outlets of all its markets.
    expect(await retailOrderSheet(adminActor, { date: DATE, basePointId: node["BP-BADDA"] })).toHaveLength(3);
    await expect(retailOrderSheet(adminActor, { date: DATE })).rejects.toThrow(/Pick the base point/);
  });
});

describe("Create Retail Order", () => {
  it("shows only items priced in Standard Price Setup, at the TP and MRP of the order date", async () => {
    const form = await retailOrderForm(adminActor, { outletId: outlet["O-1"], date: DATE });
    expect(form.items.map((i) => [i.code, i.tp, i.mrp, i.minQty])).toEqual([
      ["ATTA", 55, 70, 0],
      ["TRINK", 3.96, 5, 0],
    ]);
    expect(form.items[0].offer).toMatch(/Atta 10%/);
    expect(form.specialDiscounts.map((s) => s.id)).toEqual([specialId]);
    expect(form.salesForce.map((s) => s.id)).toEqual([srId]);
    // Before December the older price applies and the offers are not valid yet.
    const earlier = await retailOrderForm(adminActor, { outletId: outlet["O-1"], date: "2026-11-15" });
    expect(earlier.items.find((i) => i.code === "ATTA")?.tp).toBe(50);
    expect(earlier.specialDiscounts).toEqual([]);
  });

  it("applies item offers per line and the special discount on the whole order", async () => {
    const priced = await previewRetailOrder(adminActor, { outletId: outlet["O-1"], orderDate: DATE, specialOfferId: specialId, lines: [{ itemId: item.ATTA, qty: 10 }, { itemId: item.TRINK, qty: 50 }, { itemId: item.FOIL, qty: 0 }] });
    expect(priced.subtotal).toBe(748); // 10 × 55 + 50 × 3.96
    expect(priced.lines.map((l) => l.discount)).toEqual([55, 0]);
    expect(priced.special?.discount).toBe(20);
    expect(priced.total).toBe(673);
    // Below the From Amount: the special discount is refused.
    await expect(previewRetailOrder(adminActor, { outletId: outlet["O-1"], orderDate: DATE, specialOfferId: specialId, lines: [{ itemId: item.ATTA, qty: 2 }] })).rejects.toThrow(/orders of 500/);
    await expect(previewRetailOrder(adminActor, { outletId: outlet["O-1"], orderDate: DATE, lines: [{ itemId: item.FOIL, qty: 1 }] })).rejects.toThrow(/Standard Price/);
  });

  it("saves the order at server prices, one per outlet per day, and the list shows it", async () => {
    const order = await createOrder(adminActor, { outletId: outlet["O-1"], orderDate: DATE, srId, lines: [{ itemId: item.ATTA, qty: 12 }] });
    expect(order).toMatchObject({ subtotal: 660, discount: 66, total: 594, srId, orderedQty: 12 });
    expect(order?.lines[0].rate).toBe(55);
    await expect(createOrder(adminActor, { outletId: outlet["O-1"], orderDate: DATE, lines: [{ itemId: item.TRINK, qty: 1 }] })).rejects.toThrow(/already has order/);

    await markNoOrder(adminActor, { outletId: outlet["O-2"], orderDate: DATE, srId, reason: "Shop closed" });
    await expect(markNoOrder(adminActor, { outletId: outlet["O-1"], orderDate: DATE })).rejects.toThrow(/already has order/);
    const rows = await retailOrderSheet(adminActor, { date: DATE, basePointId: node["BP-BADDA"], routeId: node["RTE-SOUTH"], marketId: node["MKT-SOUTH"], srId });
    expect(rows.map((r) => [r.outletCode, r.status, r.itemQty, r.total])).toEqual([
      ["O-1", "ORDERED", 12, 594],
      ["O-2", "NO_ORDER", 0, 0],
    ]);

    // Ordering after "No Order" replaces it.
    await createOrder(adminActor, { outletId: outlet["O-2"], orderDate: DATE, lines: [{ itemId: item.TRINK, qty: 24 }] });
    expect(await testPrisma().rtmNoOrder.count()).toBe(0);
  });
});

describe("SR area: Retail Order, Delivery, Collection, Sales Return, Direct Delivery", () => {
  it("shows a signed-in SR only the outlets and documents of their own Base Point", async () => {
    const db = testPrisma();
    // Another Base Point with its own route, market and outlet.
    const layerOf = async (code: string) => (await db.salesTerritoryLayer.findFirstOrThrow({ where: { businessUnitId: bu, code } })).id;
    const otherRoute = (await db.salesTerritoryNode.create({ data: { businessUnitId: bu, layerId: await layerOf("RTE"), parentId: node["BP-OTHER"], code: "RTE-OTHER", name: "RTE-OTHER" } })).id;
    const otherMarket = (await db.salesTerritoryNode.create({ data: { businessUnitId: bu, layerId: await layerOf("MKT"), parentId: otherRoute, code: "MKT-OTHER", name: "MKT-OTHER" } })).id;
    const away = (await db.rtmOutlet.create({ data: { businessUnitId: bu, code: "O-9", name: "Outlet O-9", distributorId, createdBy: "test", areas: { create: [{ nodeId: otherMarket, lineNo: 1 }] } } })).id;
    const own = await createOrder(adminActor, { outletId: outlet["O-1"], orderDate: DATE, lines: [{ itemId: item.ATTA, qty: 1 }] });
    const foreign = await createOrder(adminActor, { outletId: away, orderDate: DATE, lines: [{ itemId: item.ATTA, qty: 1 }] });

    // The SR (on BP-BADDA) logs in.
    const user = await db.user.create({ data: { name: "Sumon SR", phone: "01700000901", passwordHash: "x", erpAccess: true } });
    await db.employee.update({ where: { id: srId }, data: { userId: user.id } });
    const sr = { ...adminActor, id: user.id, isMaster: false, via: "session" as const };

    // Filters: only their Base Point (the Territory above stays as the way down to it).
    const t = await territoryFilters(sr);
    expect(t.basePoints.map((b) => b.id)).toEqual([node["BP-BADDA"]]);
    expect(t.routes.map((r) => r.id).sort()).toEqual([node["RTE-NORTH"], node["RTE-SOUTH"]].sort());
    expect(t.salesForce.map((s) => s.id)).toEqual([srId]);

    // Lists by area: the other Base Point is unknown; the Territory lists only their outlets.
    await expect(retailOrderSheet(sr, { date: DATE, basePointId: node["BP-OTHER"] })).rejects.toThrow(/Unknown base point/);
    expect((await retailOrderSheet(sr, { date: DATE, aboveId: node["TER-1"] })).map((r) => r.outletCode).sort()).toEqual(["O-1", "O-2", "O-3"]);
    expect((await collectionOutlets(sr, { aboveId: node["TER-1"] })).map((o) => o.code).sort()).toEqual(["O-1", "O-2", "O-3"]);
    await expect(deliverySheet(sr, { basePointId: node["BP-OTHER"], from: DATE, to: DATE })).rejects.toThrow(/Unknown base point/);
    await expect(directDeliverySheet(sr, { basePointId: node["BP-OTHER"], date: DATE })).rejects.toThrow(/Unknown base point/);
    await expect(returnSheet(sr, { basePointId: node["BP-OTHER"], date: DATE })).rejects.toThrow(/Unknown base point/);

    // Document lists, one outlet and one document: nothing outside their Base Point.
    expect((await listOrders(sr)).map((o) => o.id)).toEqual([own!.id]);
    expect(await listOrders(sr, { outletId: away })).toEqual([]);
    expect(await listDeliveries(sr, { outletId: away })).toEqual([]);
    expect(await listCollections(sr, { outletId: away })).toEqual([]);
    await expect(retailOrderForm(sr, { outletId: away, date: DATE })).rejects.toMatchObject({ status: 404 });
    await expect(directDeliveryForm(sr, { outletId: away, date: DATE })).rejects.toMatchObject({ status: 404 });
    await expect(createOrder(sr, { outletId: away, orderDate: "2026-12-04", lines: [{ itemId: item.ATTA, qty: 1 }] })).rejects.toMatchObject({ status: 404 });
    await expect(markNoOrder(sr, { outletId: away, orderDate: "2026-12-04", reason: "Closed" })).rejects.toMatchObject({ status: 404 });
    await expect(createCollection(sr, { outletId: away, collectionDate: DATE, amount: 1 })).rejects.toMatchObject({ status: 404 });
    await expect(cancelOrder(sr, foreign!.id)).rejects.toMatchObject({ status: 404 });
    await expect(deliverOrders(sr, { orderIds: [foreign!.id], deliveryDate: DATE })).rejects.toMatchObject({ status: 404 });

    // Outlet Ledger: Outlet, From and To only; the SR's outlet list is their Base Point's.
    expect((await ledgerOutlets(sr)).map((o) => o.code).sort()).toEqual(["O-1", "O-2", "O-3"]);
    expect((await ledgerOutlets(adminActor)).map((o) => o.code)).toContain("O-9");
    expect((await outletLedgerSummary(sr, { outletId: outlet["O-1"], from: DATE, to: DATE })).map((r) => r.outletCode)).toEqual(["O-1"]);
    await expect(outletLedgerSummary(sr, { outletId: away, from: DATE, to: DATE })).rejects.toThrow(/Outlet not found/);
    await expect(outletLedgerSummary(sr, { from: DATE, to: DATE })).rejects.toThrow(/Select the outlet/);

    // The admin and the TSM above the Base Point are not limited.
    expect((await listOrders(adminActor)).map((o) => o.id).sort()).toEqual([own!.id, foreign!.id].sort());
  });
});

describe("Delivery", () => {
  const area = () => ({ basePointId: node["BP-BADDA"], routeId: node["RTE-SOUTH"], marketId: node["MKT-SOUTH"] });
  const stock = (itemId: string, qty: number) =>
    testPrisma().rtmStockEntry.create({ data: { businessUnitId: bu, distributorId, itemId, qty, source: "OPENING", postingDate: day("2026-12-01"), createdBy: "test" } });

  it("lists the market's orders for its distributor; Clear Order delivers each one in full and skips one short of stock", async () => {
    expect((await deliveryDistributors(adminActor, area())).map((d) => d.id)).toEqual([distributorId]);
    const atta = await createOrder(adminActor, { outletId: outlet["O-1"], orderDate: DATE, srId, lines: [{ itemId: item.ATTA, qty: 12 }] });
    const trink = await createOrder(adminActor, { outletId: outlet["O-2"], orderDate: DATE, lines: [{ itemId: item.TRINK, qty: 100 }] });
    await createOrder(adminActor, { outletId: outlet["O-3"], orderDate: DATE, lines: [{ itemId: item.TRINK, qty: 1 }] }); // another market
    await stock(item.ATTA, 20);
    await stock(item.TRINK, 10);

    const filters = { ...area(), deliveryType: "ORDER", distributorId, status: "ALL", from: DATE, to: DATE };
    const sheet = await deliverySheet(adminActor, filters);
    expect(sheet.orders.map((o) => o.number).sort()).toEqual([atta!.number, trink!.number].sort());

    // A delivery before the order date is refused.
    expect((await deliverOrders(adminActor, { orderIds: [atta!.id], deliveryDate: "2026-12-02" })).failed[0].message).toMatch(/deliver on or after/);

    const result = await deliverOrders(adminActor, { orderIds: [atta!.id, trink!.id], deliveryDate: DATE });
    expect(result.delivered.map((d) => d.orderId)).toEqual([atta!.id]);
    expect(result.failed).toMatchObject([{ orderId: trink!.id, message: expect.stringMatching(/Not enough distributor stock/) }]);

    const after = await deliverySheet(adminActor, filters);
    expect(Object.fromEntries(after.orders.map((o) => [o.id, [o.status, o.deliveredQty, o.deliveries.length]]))).toEqual({ [atta!.id]: ["COMPLETED", 12, 1], [trink!.id]: ["PENDING", 0, 0] });
    expect((await deliverySheet(adminActor, { ...filters, status: "PENDING" })).orders.map((o) => o.id)).toEqual([trink!.id]);
    // Delivering an order twice is refused.
    expect((await deliverOrders(adminActor, { orderIds: [atta!.id], deliveryDate: DATE })).failed[0].message).toMatch(/already delivered/);
    // The delivery carries the order's discount (10% Atta offer).
    const direct = await deliverySheet(adminActor, { ...filters, deliveryType: "DIRECT" });
    expect(direct.deliveries).toEqual([]);
    const delivered = await testPrisma().rtmDelivery.findFirstOrThrow({ where: { orderId: atta!.id } });
    expect([Number(delivered.subtotal), Number(delivered.discount), Number(delivered.total)]).toEqual([660, 66, 594]);
  });
});

describe("Retail Collection", () => {
  const area = () => ({ basePointId: node["BP-BADDA"], routeId: node["RTE-SOUTH"], marketId: node["MKT-SOUTH"] });

  it("shows each outlet's delivered, collected, rest and total due; collects at most the due; a cancel puts it back", async () => {
    expect((await collectionOutlets(adminActor, area())).map((o) => o.code)).toEqual(["O-1", "O-2"]);
    await testPrisma().rtmStockEntry.create({ data: { businessUnitId: bu, distributorId, itemId: item.ATTA, qty: 50, source: "OPENING", postingDate: day("2026-11-01"), createdBy: "test" } });
    // O-2 got goods on an earlier day and still owes; O-1 gets them today.
    const old = await createOrder(adminActor, { outletId: outlet["O-2"], orderDate: "2026-12-01", lines: [{ itemId: item.ATTA, qty: 2 }] });
    await deliverOrders(adminActor, { orderIds: [old!.id], deliveryDate: "2026-12-01" });
    const today = await createOrder(adminActor, { outletId: outlet["O-1"], orderDate: DATE, srId, lines: [{ itemId: item.ATTA, qty: 12 }] });
    await deliverOrders(adminActor, { orderIds: [today!.id], deliveryDate: DATE });

    const sheet = () => collectionSheet(adminActor, { ...area(), date: DATE });
    expect((await sheet()).map((r) => [r.outletCode, r.delivered, r.collected, r.rest, r.due, r.srId])).toEqual([
      ["O-1", 594, 0, 594, 594, srId],
      ["O-2", 0, 0, 0, 99, srId], // 2 × 55 less the 10% Atta discount
    ]);

    await expect(createCollection(adminActor, { outletId: outlet["O-1"], collectionDate: DATE, amount: 600 })).rejects.toThrow(/owes 594/);
    await expect(createCollection(adminActor, { outletId: outlet["O-1"], collectionDate: DATE, amount: 100, method: "BANK" })).rejects.toThrow(/reference/);
    const paid = await createCollection(adminActor, { outletId: outlet["O-1"], collectionDate: DATE, amount: 400, srId });
    await createCollection(adminActor, { outletId: outlet["O-2"], collectionDate: DATE, amount: 99, method: "MFS", reference: "BK-7781" });
    expect((await sheet()).map((r) => [r.outletCode, r.collected, r.rest, r.due, r.collections])).toEqual([
      ["O-1", 400, 194, 194, 1],
      ["O-2", 99, 0, 0, 1],
    ]);
    await expect(createCollection(adminActor, { outletId: outlet["O-2"], collectionDate: DATE, amount: 1 })).rejects.toThrow(/owes nothing/);

    await cancelCollection(adminActor, paid.id);
    await expect(cancelCollection(adminActor, paid.id)).rejects.toThrow(/already cancelled/);
    expect((await sheet()).find((r) => r.outletCode === "O-1")).toMatchObject({ collected: 0, rest: 594, due: 594 });
    // One outlet only, and a Sales Force filter that covers nobody here.
    expect((await collectionSheet(adminActor, { ...area(), date: DATE, outletId: outlet["O-2"] })).map((r) => r.outletCode)).toEqual(["O-2"]);
    expect(await collectionSheet(adminActor, { ...area(), date: DATE, srId: tsmId })).toEqual([]);
  });
});

describe("RTM Sales Reports", () => {
  it("reports sales, returns, net and collection by item, outlet, SR and distributor for one office", async () => {
    const db = testPrisma();
    const office = await db.office.findFirstOrThrow({ where: { businessUnitId: bu } });
    const group = await db.customerGroup.create({ data: { businessUnitId: bu, name: "Dhaka Division" } });
    await db.customer.update({ where: { id: distributorId }, data: { officeId: office.id, customerGroupId: group.id } });
    // Sales Setup is kept per office (the report's area lists follow the picked office).
    await db.salesTerritoryNode.updateMany({ where: { businessUnitId: bu }, data: { officeId: office.id } });
    await db.rtmStockEntry.create({ data: { businessUnitId: bu, distributorId, itemId: item.ATTA, qty: 20, source: "OPENING", postingDate: day("2026-11-01"), createdBy: "test" } });
    await directDelivery(adminActor, { outletId: outlet["O-1"], deliveryDate: DATE, srId, lines: [{ itemId: item.ATTA, qty: 10 }] }); // 495 after 10%
    await directDelivery(adminActor, { outletId: outlet["O-3"], deliveryDate: DATE, lines: [{ itemId: item.ATTA, qty: 4 }] }); // 198
    const delivered = await db.rtmDelivery.findFirstOrThrow({ where: { outletId: outlet["O-1"] } });
    await createReturn(adminActor, { deliveryId: delivered.id, returnDate: DATE, reason: "Damaged", lines: [{ itemId: item.ATTA, qty: 2 }] }); // 99
    await createCollection(adminActor, { outletId: outlet["O-1"], collectionDate: DATE, srId, amount: 100 });

    const report = (f: Record<string, string>) => withOffice({ officeId: office.id, businessUnitId: bu }, () => rtmSalesReport(adminActor, { from: DATE, to: DATE, ...f }));
    const pick = (rows: { code: string; sales: number; returns: number; net: number; collection: number }[]) => rows.map((r) => [r.code, r.sales, r.returns, r.net, r.collection]);

    const items = await report({ reportType: "ITEM" });
    expect(items.rows.map((r) => [r.code, r.salesQty, r.sales, r.returnQty, r.returns, r.netQty, r.net, r.outlets])).toEqual([["ATTA", 14, 693, 2, 99, 12, 594, 2]]);
    expect(pick((await report({ reportType: "OUTLET" })).rows)).toEqual([["O-1", 495, 99, 396, 100], ["O-3", 198, 0, 198, 0]]);
    expect(pick((await report({ reportType: "SR" })).rows)).toEqual([["SR-1", 495, 99, 396, 100], ["—", 198, 0, 198, 0]]);
    const byDistributor = await report({ reportType: "DISTRIBUTOR", customerGroupId: group.id });
    expect(byDistributor.rows.map((r) => [r.code, r.extra, r.outlets, r.net, r.collection])).toEqual([["D-001", "Dhaka Division", 2, 594, 100]]);

    // Distributor Stock Report: opening, secondary sales and returns, balance at TP.
    const stock = await report({ reportType: "DISTRIBUTOR_STOCK" });
    const atta = stock.stock.find((r) => r.itemCode === "ATTA");
    expect(atta).toMatchObject({ distributorCode: "D-001", opening: 20, stock: 0, adjustment: 0, secondarySales: 14, secondaryReturn: 2, balance: 8, tpRate: 55, stockValue: 440 });
    expect((await report({ reportType: "DISTRIBUTOR_STOCK", itemId: item.ATTA })).stock.map((r) => r.itemCode)).toEqual(["ATTA"]);

    // GEO Achievement: Route Wise targets of the month against each route's net sales.
    await db.rtmTarget.createMany({ data: [
      { businessUnitId: bu, month: "2026-12", routeNodeId: node["RTE-SOUTH"], targetValue: 1000, createdBy: "test" },
      { businessUnitId: bu, month: "2026-12", routeNodeId: node["RTE-NORTH"], targetValue: 400, createdBy: "test" },
      { businessUnitId: bu, month: "2026-11", routeNodeId: node["RTE-SOUTH"], targetValue: 9999, createdBy: "test" },
    ] });
    const geo = (await report({ reportType: "GEO" })).geo;
    expect(geo.layers).toEqual(["Territory", "Base Point", "Route"]);
    expect(geo.months).toEqual(["2026-12"]);
    expect(geo.rows.map((r) => [...r.geo, r.target, r.achievement, r.percent, r.deviation])).toEqual([
      ["TER-1", "BP-BADDA", "RTE-NORTH", 400, 198, 49.5, -202],
      ["TER-1", "BP-BADDA", "RTE-SOUTH", 1000, 396, 39.6, -604],
    ]);
    // Narrowed to a route; November alone has only the November target.
    expect((await report({ reportType: "GEO", basePointId: node["BP-BADDA"] })).geo.rows).toHaveLength(2);
    expect((await report({ reportType: "GEO", from: "2026-11-01", to: "2026-11-30" })).geo.rows.map((r) => [r.target, r.achievement])).toEqual([[9999, 0]]);

    // Filters: the area (a route), the item (no collection then), and another period.
    expect(pick((await report({ reportType: "OUTLET", basePointId: node["BP-BADDA"], aboveId: "" })).rows).map((r) => r[0])).toEqual(["O-1", "O-3"]);
    expect((await report({ reportType: "OUTLET", itemId: item.TRINK })).rows).toEqual([]);
    expect((await report({ reportType: "OUTLET", itemId: item.ATTA })).withCollection).toBe(false);
    expect((await report({ reportType: "ITEM", from: "2026-11-01", to: "2026-11-30" })).rows).toEqual([]);
    // Another customer group, no office, no report type.
    expect((await report({ reportType: "DISTRIBUTOR", customerGroupId: (await db.customerGroup.create({ data: { businessUnitId: bu, name: "Other" } })).id })).rows).toEqual([]);
    await expect(rtmSalesReport(adminActor, { reportType: "ITEM", from: DATE, to: DATE })).rejects.toThrow(/Select the office/);
    await expect(report({ reportType: "" })).rejects.toThrow(/Select the report type/);

    // Lists for the office: the distributor with its group, and the items.
    const lists = await withOffice({ officeId: office.id, businessUnitId: bu }, () => rtmSalesReportOptions(adminActor));
    expect(lists.customerGroups.map((g) => g.name)).toEqual(["Dhaka Division"]);
    expect(lists.distributors).toEqual([{ id: distributorId, code: "D-001", name: "Rahman Distribution", customerGroupId: group.id }]);

    // A signed-in SR sees only their Base Point's outlets.
    await db.salesTerritoryEmployee.deleteMany({ where: { employeeId: srId } });
    await db.salesTerritoryEmployee.create({ data: { nodeId: node["RTE-SOUTH"], employeeId: srId } });
    const user = await db.user.create({ data: { name: "Sumon SR", phone: "01700000902", passwordHash: "x", erpAccess: true } });
    await db.employee.update({ where: { id: srId }, data: { userId: user.id } });
    const other = (await db.rtmOutlet.create({ data: { businessUnitId: bu, code: "O-8", name: "Outlet O-8", distributorId, createdBy: "test", areas: { create: [{ nodeId: node["BP-OTHER"], lineNo: 1 }] } } })).id;
    await db.rtmStockEntry.create({ data: { businessUnitId: bu, distributorId, itemId: item.ATTA, qty: 5, source: "OPENING", postingDate: day("2026-11-01"), createdBy: "test" } });
    await directDelivery(adminActor, { outletId: other, deliveryDate: DATE, lines: [{ itemId: item.ATTA, qty: 1 }] });
    const sr = { ...adminActor, id: user.id, isMaster: false, via: "session" as const };
    const mine = await withOffice({ officeId: office.id, businessUnitId: bu }, () => rtmSalesReport(sr, { reportType: "OUTLET", from: DATE, to: DATE }));
    expect(mine.rows.map((r) => r.code)).toEqual(["O-1", "O-3"]);
    // Distributor Stock: a distributor serving only another Base Point is left out for the SR.
    const away = (await db.customer.create({ data: { businessUnitId: bu, code: "D-002", name: "Away Distribution", customerType: "DISTRIBUTOR", officeId: office.id } })).id;
    await db.rtmOutlet.create({ data: { businessUnitId: bu, code: "O-7", name: "Outlet O-7", distributorId: away, createdBy: "test", areas: { create: [{ nodeId: node["BP-OTHER"], lineNo: 1 }] } } });
    const stockFor = (actor: typeof adminActor) => withOffice({ officeId: office.id, businessUnitId: bu }, () => rtmSalesReport(actor, { reportType: "DISTRIBUTOR_STOCK", from: DATE, to: DATE }));
    expect([...new Set((await stockFor(sr)).stock.map((r) => r.distributorCode))]).toEqual(["D-001"]);
    expect([...new Set((await stockFor(adminActor)).stock.map((r) => r.distributorCode))].sort()).toEqual(["D-001", "D-002"]);
    expect((await report({ reportType: "OUTLET" })).rows.map((r) => r.code).sort()).toEqual(["O-1", "O-3", "O-8"]);
  });
});

describe("Delivery Report", () => {
  it("lists the period's orders, newest first, with ordered and delivered qty and value", async () => {
    const db = testPrisma();
    const office = await db.office.findFirstOrThrow({ where: { businessUnitId: bu } });
    await db.customer.update({ where: { id: distributorId }, data: { officeId: office.id } });
    await db.salesTerritoryNode.updateMany({ where: { businessUnitId: bu }, data: { officeId: office.id } });
    await db.rtmOutlet.update({ where: { id: outlet["O-1"] }, data: { phone: "01712845287" } });
    await db.rtmStockEntry.create({ data: { businessUnitId: bu, distributorId, itemId: item.ATTA, qty: 20, source: "OPENING", postingDate: day("2026-12-01"), createdBy: "test" } });

    const delivered = await createOrder(adminActor, { outletId: outlet["O-1"], orderDate: "2026-12-02", srId, lines: [{ itemId: item.ATTA, qty: 12 }] }); // 594
    const pending = await createOrder(adminActor, { outletId: outlet["O-3"], orderDate: DATE, lines: [{ itemId: item.TRINK, qty: 10 }] }); // 39.6
    const cancelled = await createOrder(adminActor, { outletId: outlet["O-2"], orderDate: DATE, lines: [{ itemId: item.TRINK, qty: 1 }] });
    await cancelOrder(adminActor, cancelled!.id);
    await createOrder(adminActor, { outletId: outlet["O-2"], orderDate: "2026-11-30", lines: [{ itemId: item.TRINK, qty: 1 }] }); // before the period
    await deliverOrders(adminActor, { orderIds: [delivered!.id], deliveryDate: DATE });

    const run = (f: Record<string, string>) => withOffice({ officeId: office.id, businessUnitId: bu }, () => deliveryReport(adminActor, { from: "2026-12-01", to: "2026-12-31", ...f }));
    const rows = await run({});
    expect(rows.map((r) => [r.orderNo, r.date, r.enrollNo, r.retailerName, r.retailContact, r.orderQty, r.orderValue, r.deliveryQty, r.deliveryValue])).toEqual([
      [pending!.number, DATE, null, "Outlet O-3", null, 10, 39.6, 0, 0],
      [delivered!.number, "2026-12-02", "SR-1", "Outlet O-1", "01712845287", 12, 594, 12, 594],
    ]);
    expect(rows[1].deliveries).toHaveLength(1);
    expect(rows[1].lines).toMatchObject([{ itemCode: "ATTA", qty: 12, deliveredQty: 12 }]);

    // Area, sales force and period narrow it; the dates must be in order.
    expect((await run({ marketId: node["MKT-SOUTH"], routeId: node["RTE-SOUTH"], basePointId: node["BP-BADDA"] })).map((r) => r.orderNo)).toEqual([delivered!.number]);
    expect((await run({ aboveId: node["TER-1"] })).map((r) => r.orderNo)).toHaveLength(2);
    expect((await run({ srId })).map((r) => r.orderNo)).toEqual([delivered!.number]);
    expect((await run({ from: "2026-11-01", to: "2026-11-30" })).map((r) => r.orderQty)).toEqual([1]);
    await expect(run({ from: "2026-12-31", to: "2026-12-01" })).rejects.toThrow(/To Date must be on or after/);

    // A signed-in SR of another Base Point sees none of these.
    const away = (await db.employee.create({ data: { officeId: office.id, employeeCode: "SR-2", attendanceId: "SR-2", name: "Other SR", joiningDate: day("2024-01-01") } })).id;
    await db.salesTerritoryEmployee.create({ data: { nodeId: node["BP-OTHER"], employeeId: away } });
    const user = await db.user.create({ data: { name: "Other SR", phone: "01700000904", passwordHash: "x", erpAccess: true } });
    await db.employee.update({ where: { id: away }, data: { userId: user.id } });
    const sr = { ...adminActor, id: user.id, isMaster: false, via: "session" as const };
    expect(await withOffice({ officeId: office.id, businessUnitId: bu }, () => deliveryReport(sr, { from: "2026-12-01", to: "2026-12-31" }))).toEqual([]);
    await expect(withOffice({ officeId: office.id, businessUnitId: bu }, () => deliveryReport(sr, { from: "2026-12-01", to: "2026-12-31", basePointId: node["BP-BADDA"] }))).rejects.toThrow(/Unknown base point/);
  });
});

describe("GEO Sales Report and Outlet Report", () => {
  it("lists a market's orders of the day in time order, with km and minutes from the SR's previous order", async () => {
    const db = testPrisma();
    const office = await db.office.findFirstOrThrow({ where: { businessUnitId: bu } });
    await db.customer.update({ where: { id: distributorId }, data: { officeId: office.id } });
    await db.salesTerritoryNode.updateMany({ where: { businessUnitId: bu }, data: { officeId: office.id } });
    await db.rtmOutlet.update({ where: { id: outlet["O-1"] }, data: { latitude: 23.78, longitude: 90.42 } });
    await db.rtmOutlet.update({ where: { id: outlet["O-3"] }, data: { latitude: 23.79, longitude: 90.42 } });

    // The SR's day (Dhaka time): O-3 at 10:00 (another market), O-1 at 10:30, O-2 at 11:15.
    const at = async (code: string, iso: string, lines: { itemId: string; qty: number }[]) => {
      const o = await createOrder(adminActor, { outletId: outlet[code], orderDate: DATE, srId, lines });
      await db.rtmOrder.update({ where: { id: o!.id }, data: { createdAt: new Date(iso) } });
      return o!;
    };
    await at("O-3", "2026-12-03T04:00:00Z", [{ itemId: item.ATTA, qty: 1 }]);
    const first = await at("O-1", "2026-12-03T04:30:00Z", [{ itemId: item.ATTA, qty: 2 }, { itemId: item.TRINK, qty: 10 }]);
    await at("O-2", "2026-12-03T05:15:00Z", [{ itemId: item.TRINK, qty: 5 }]);
    // GPS of the visit at O-1 (a little south of O-3); O-2 has no place at all.
    await db.rtmVisit.create({ data: { businessUnitId: bu, employeeId: srId, outletId: outlet["O-1"], kind: "VISIT", visitedAt: new Date("2026-12-03T04:31:00Z"), latitude: 23.781, longitude: 90.42, createdBy: "test" } });

    const market = { basePointId: node["BP-BADDA"], routeId: node["RTE-SOUTH"], marketId: node["MKT-SOUTH"] };
    const run = <T,>(fn: () => Promise<T>) => withOffice({ officeId: office.id, businessUnitId: bu }, fn);
    expect((await run(() => geoSalesOutlets(adminActor, market))).map((o) => o.code)).toEqual(["O-1", "O-2"]);

    const rows = await run(() => geoSalesReport(adminActor, { ...market, date: DATE }));
    expect(rows.map((r) => [r.outletCode, r.fromPrevMinutes, r.qty, r.amount, r.salesForce, r.location?.source ?? null])).toEqual([
      ["O-1", 30, 12, first.total, "Sumon SR (SR-1)", "VISIT"],
      ["O-2", 45, 5, 19.8, "Sumon SR (SR-1)", null],
    ]);
    expect(rows[0].distanceKm).toBeCloseTo(1.001, 3); // 0.009° of latitude
    expect(rows[1].distanceKm).toBeNull();
    expect(rows[0].lines.map((l) => [l.itemCode, l.qty])).toEqual([["ATTA", 2], ["TRINK", 10]]);

    // One outlet; an outlet of another market; the filters it needs; another day.
    expect((await run(() => geoSalesReport(adminActor, { ...market, outletId: outlet["O-2"], date: DATE }))).map((r) => r.outletCode)).toEqual(["O-2"]);
    await expect(run(() => geoSalesReport(adminActor, { ...market, outletId: outlet["O-3"], date: DATE }))).rejects.toThrow(/not in the picked market/);
    await expect(run(() => geoSalesReport(adminActor, { ...market, marketId: "", date: DATE }))).rejects.toThrow(/Select the market/);
    await expect(run(() => geoSalesReport(adminActor, { ...market, date: "" }))).rejects.toThrow(/Order Date/);
    expect(await run(() => geoSalesReport(adminActor, { ...market, date: "2026-12-04" }))).toEqual([]);
    // Outlet Report: every outlet of the market with its order, No Order or pending.
    const extra = async (code: string) => (await db.rtmOutlet.create({ data: { businessUnitId: bu, code, name: `Outlet ${code}`, ownerName: "Karim", address: "Badda Link Road", distributorId, createdBy: "test", areas: { create: [{ nodeId: node["MKT-SOUTH"], lineNo: 1 }] } } })).id;
    await markNoOrder(adminActor, { outletId: await extra("O-4"), orderDate: DATE, srId, reason: "Shop closed" });
    await extra("O-5");
    const outletRows = await run(() => outletReport(adminActor, { ...market, date: DATE }));
    expect(outletRows.map((r) => [r.outletCode, r.status, r.orderNumber !== null, r.qty, r.amount, r.noOrderReason, r.visitedAt !== null])).toEqual([
      ["O-1", "ORDERED", true, 12, first.total, null, true],
      ["O-2", "ORDERED", true, 5, 19.8, null, false],
      ["O-4", "NO_ORDER", false, 0, 0, "Shop closed", false],
      ["O-5", "PENDING", false, 0, 0, null, false],
    ]);
    expect(outletRows[2]).toMatchObject({ ownerName: "Karim", address: "Badda Link Road", distributor: "Rahman Distribution", salesForce: "Sumon SR (SR-1)" });
    expect((await run(() => outletReport(adminActor, { ...market, outletId: outlet["O-1"], date: DATE }))).map((r) => r.outletCode)).toEqual(["O-1"]);
    await expect(run(() => outletReport(adminActor, { ...market, outletId: outlet["O-3"], date: DATE }))).rejects.toThrow(/not in the picked market/);
    await expect(run(() => outletReport(adminActor, { ...market, routeId: "", date: DATE }))).rejects.toThrow(/Select the route/);

    // A cancelled order drops out, and the next one measures from the one before it.
    await cancelOrder(adminActor, first.id);
    expect((await run(() => geoSalesReport(adminActor, { ...market, date: DATE }))).map((r) => [r.outletCode, r.fromPrevMinutes])).toEqual([["O-2", 75]]);

    // An SR of another Base Point cannot open this market.
    const away = (await db.employee.create({ data: { officeId: office.id, employeeCode: "SR-2", attendanceId: "SR-2", name: "Other SR", joiningDate: day("2024-01-01") } })).id;
    await db.salesTerritoryEmployee.create({ data: { nodeId: node["BP-OTHER"], employeeId: away } });
    const user = await db.user.create({ data: { name: "Other SR", phone: "01700000903", passwordHash: "x", erpAccess: true } });
    await db.employee.update({ where: { id: away }, data: { userId: user.id } });
    const sr = { ...adminActor, id: user.id, isMaster: false, via: "session" as const };
    await expect(run(() => geoSalesReport(sr, { ...market, date: DATE }))).rejects.toThrow(/Unknown base point/);
    await expect(run(() => outletReport(sr, { ...market, date: DATE }))).rejects.toThrow(/Unknown base point/);
  });
});

describe("Sales Return", () => {
  const area = () => ({ basePointId: node["BP-BADDA"], routeId: node["RTE-SOUTH"], marketId: node["MKT-SOUTH"] });
  const stockOf = async (itemId: string) => Number((await testPrisma().rtmStockEntry.aggregate({ where: { distributorId, itemId }, _sum: { qty: true } }))._sum.qty ?? 0);
  const dueOf = async (outletId: string) => (await outletBalances(testPrisma(), [outletId])).get(outletId);

  it("takes back at most what was delivered, at the price paid after discount; a cancel reverses it", async () => {
    await testPrisma().rtmStockEntry.create({ data: { businessUnitId: bu, distributorId, itemId: item.ATTA, qty: 20, source: "OPENING", postingDate: day("2026-11-01"), createdBy: "test" } });
    const order = await createOrder(adminActor, { outletId: outlet["O-1"], orderDate: DATE, srId, lines: [{ itemId: item.ATTA, qty: 12 }] });
    await deliverOrders(adminActor, { orderIds: [order!.id], deliveryDate: DATE });
    expect(await stockOf(item.ATTA)).toBe(8);
    expect(await dueOf(outlet["O-1"])).toBe(594);

    const filters = { ...area(), deliveryType: "ORDER", distributorId, date: DATE };
    const [row] = await returnSheet(adminActor, filters);
    expect(row).toMatchObject({ outletCode: "O-1", total: 594, returnStatus: "NONE" });
    expect(row.returnLines).toEqual([expect.objectContaining({ itemId: item.ATTA, delivered: 12, returned: 0, open: 12, rate: 49.5 })]); // 55 less 10%

    await expect(createReturn(adminActor, { deliveryId: row.id, returnDate: "2026-12-02", lines: [{ itemId: item.ATTA, qty: 1 }] })).rejects.toThrow(/on or after/);
    await expect(createReturn(adminActor, { deliveryId: row.id, returnDate: DATE, lines: [{ itemId: item.TRINK, qty: 1 }] })).rejects.toThrow(/not delivered/);
    const first = await createReturn(adminActor, { deliveryId: row.id, returnDate: DATE, reason: "Damaged", lines: [{ itemId: item.ATTA, qty: 2 }] });
    expect(first.total).toBe(99);
    expect(await stockOf(item.ATTA)).toBe(10);
    expect(await dueOf(outlet["O-1"])).toBe(495);
    // 10 left to return; 11 is refused, so the same goods cannot come back twice.
    await expect(createReturn(adminActor, { deliveryId: row.id, returnDate: DATE, lines: [{ itemId: item.ATTA, qty: 11 }] })).rejects.toThrow(/only 10/);
    const [after] = await returnSheet(adminActor, filters);
    expect(after).toMatchObject({ returnStatus: "PARTLY", returnedValue: 99 });

    await cancelReturn(adminActor, first.id);
    expect(await stockOf(item.ATTA)).toBe(8);
    expect(await dueOf(outlet["O-1"])).toBe(594);
    await expect(cancelReturn(adminActor, first.id)).rejects.toThrow(/already cancelled/);
    expect((await returnSheet(adminActor, filters))[0]).toMatchObject({ returnStatus: "NONE", returnedValue: 0 });

    await createReturn(adminActor, { deliveryId: row.id, returnDate: DATE, lines: [{ itemId: item.ATTA, qty: 12 }] });
    expect((await returnSheet(adminActor, filters))[0]).toMatchObject({ returnStatus: "FULL", returnedValue: 594 });
    expect(await dueOf(outlet["O-1"])).toBe(0);
    expect(await returnSheet(adminActor, { ...filters, deliveryType: "DIRECT" })).toEqual([]);
  });
});

describe("Direct Delivery", () => {
  const area = () => ({ basePointId: node["BP-BADDA"], routeId: node["RTE-SOUTH"], marketId: node["MKT-SOUTH"] });

  it("delivers without an order at TP with offers, out of the distributor's stock, and lists it for the outlet", async () => {
    await testPrisma().rtmStockEntry.create({ data: { businessUnitId: bu, distributorId, itemId: item.ATTA, qty: 15, source: "OPENING", postingDate: day("2026-11-01"), createdBy: "test" } });
    const sheet = () => directDeliverySheet(adminActor, { ...area(), distributorId, date: DATE });
    expect((await sheet()).map((r) => [r.outletCode, r.status, r.srId])).toEqual([
      ["O-1", "PENDING", srId],
      ["O-2", "PENDING", srId],
    ]);
    const form = await directDeliveryForm(adminActor, { outletId: outlet["O-1"], date: DATE });
    expect(form.allowed).toBe(true);
    expect(form.items.map((i) => [i.code, i.tp, i.stock])).toEqual([
      ["ATTA", 55, 15],
      ["TRINK", 3.96, 0],
    ]);

    await expect(directDelivery(adminActor, { outletId: outlet["O-1"], deliveryDate: DATE, lines: [{ itemId: item.TRINK, qty: 1 }] })).rejects.toThrow(/Not enough distributor stock/);
    const d = await directDelivery(adminActor, { outletId: outlet["O-1"], deliveryDate: DATE, srId, lines: [{ itemId: item.ATTA, qty: 10 }, { itemId: item.TRINK, qty: 0 }] });
    expect(d.total).toBe(495); // 10 × 55 less the 10% Atta offer
    const [row] = await sheet();
    expect(row).toMatchObject({ outletCode: "O-1", status: "DELIVERED", qty: 10, total: 495 });
    expect(row.deliveries[0]).toMatchObject({ isDirect: true, subtotal: 550, discount: 55 });
    expect((await outletBalances(testPrisma(), [outlet["O-1"]])).get(outlet["O-1"])).toBe(495);
    // Direct deliveries show under Delivery › Direct, not as orders.
    expect((await deliverySheet(adminActor, { ...area(), deliveryType: "DIRECT", distributorId, status: "ALL", from: DATE, to: DATE })).deliveries.map((x) => x.number)).toEqual([d.number]);

    await testPrisma().rtmSetting.create({ data: { businessUnitId: bu, key: "allowDirectDelivery", value: "false" } });
    await expect(directDelivery(adminActor, { outletId: outlet["O-1"], deliveryDate: DATE, lines: [{ itemId: item.ATTA, qty: 1 }] })).rejects.toThrow(/turned off/);
    expect((await directDeliveryForm(adminActor, { outletId: outlet["O-1"], date: DATE })).allowed).toBe(false);
  });
});

describe("Distributor Stock Transfer", () => {
  it("requests only what the sender holds, goes through approval, and issues once", async () => {
    const db = testPrisma();
    const other = (await db.customer.create({ data: { businessUnitId: bu, code: "D-002", name: "Karim Distribution", customerType: "DISTRIBUTOR" } })).id;
    await db.standardPrice.updateMany({ where: { itemId: item.ATTA }, data: { dealerPrice: 52 } });
    await db.rtmStockEntry.create({ data: { businessUnitId: bu, distributorId, itemId: item.ATTA, qty: 30, source: "OPENING", postingDate: day("2026-11-01"), createdBy: "test" } });
    const stockOf = async (d: string) => Number((await db.rtmStockEntry.aggregate({ where: { distributorId: d, itemId: item.ATTA }, _sum: { qty: true } }))._sum.qty ?? 0);

    // The item list holds sales items only (priced or in stock), not packaging like Foil.
    expect((await transferItemOptions(adminActor, { distributorId, date: DATE })).items.map((i) => [i.code, i.stock, i.dealerPrice])).toEqual([
      ["ATTA", 30, 52],
      ["TRINK", 0, null],
    ]);
    const ask = (lines: { itemId: string; qty: number }[]) => requestTransfer(adminActor, { requestDate: DATE, fromDistributorId: distributorId, toDistributorId: other, lines });
    await expect(ask([{ itemId: item.ATTA, qty: 31 }])).rejects.toThrow(/not enough stock/);
    await expect(ask([{ itemId: item.ATTA, qty: 1 }, { itemId: item.ATTA, qty: 2 }])).rejects.toThrow(/twice/);
    const t = await ask([{ itemId: item.ATTA, qty: 10 }]);
    const cancelled = await ask([{ itemId: item.ATTA, qty: 1 }]);
    await cancelTransfer(adminActor, cancelled.id);

    expect((await listTransfers(adminActor, { distributorId: other })).map((x) => [x.number, x.status])).toEqual([
      [cancelled.number, "CANCELLED"],
      [t.number, "PENDING"],
    ]);
    await expect(issueTransfer(adminActor, t.id, { lines: [] })).rejects.toThrow();
    await reviewTransfer(adminActor, t.id, "approve");
    const [line] = (await listTransfers(adminActor, { status: "APPROVED" }))[0].lines;
    await expect(issueTransfer(adminActor, t.id, { issueDate: "2099-01-01", lines: [{ lineId: line.lineId, qty: 10 }] })).rejects.toThrow(/future/);
    await expect(issueTransfer(adminActor, t.id, { issueDate: "2026-11-30", lines: [{ lineId: line.lineId, qty: 10 }] })).rejects.toThrow(/on or after/);
    await expect(issueTransfer(adminActor, t.id, { lines: [{ lineId: line.lineId, qty: 0 }] })).rejects.toThrow(/quantity to issue/);
    // The Issue page lists approved and issued transfers of the sender.
    expect((await listTransfers(adminActor, { senderId: distributorId, status: "APPROVED,COMPLETED" })).map((x) => x.number)).toEqual([t.number]);
    expect(await listTransfers(adminActor, { senderId: other })).toEqual([]);
    // Issuing less than requested closes it with what was issued.
    await issueTransfer(adminActor, t.id, { issueDate: DATE, lines: [{ lineId: line.lineId, qty: 8 }] });
    expect((await listTransfers(adminActor, { senderId: distributorId, status: "COMPLETED" }))[0].lines[0]).toMatchObject({ qty: 10, issuedQty: 8 });
    await expect(issueTransfer(adminActor, t.id, { lines: [{ lineId: line.lineId, qty: 10 }] })).rejects.toThrow(/not approved/);
    await expect(cancelTransfer(adminActor, t.id)).rejects.toThrow(/already issued/);
    expect([await stockOf(distributorId), await stockOf(other)]).toEqual([22, 8]);
  });
});

describe("Distributor Stock Adjustment", () => {
  it("adjusts to the counted stock, keeps current and physical stock per item, and rolls back", async () => {
    const db = testPrisma();
    await db.standardPrice.updateMany({ where: { itemId: item.ATTA }, data: { dealerPrice: 52 } });
    await db.rtmStockEntry.create({ data: { businessUnitId: bu, distributorId, itemId: item.ATTA, qty: 30, source: "OPENING", postingDate: day("2026-11-01"), createdBy: "test" } });
    const stockOf = async (itemId: string) => Number((await db.rtmStockEntry.aggregate({ where: { distributorId, itemId }, _sum: { qty: true } }))._sum.qty ?? 0);
    const month = { year: 2026, month: 12 };

    await expect(createAdjustment(adminActor, { ...month, distributorId, reason: "Physical count", lines: [{ itemId: item.ATTA, counted: 30 }] })).rejects.toThrow(/matches the current stock/);
    await expect(createAdjustment(adminActor, { ...month, distributorId, reason: "Physical count", lines: [{ itemId: item.ATTA, counted: 1 }, { itemId: item.ATTA, counted: 2 }] })).rejects.toThrow(/twice/);
    const saved = await createAdjustment(adminActor, { ...month, distributorId, reason: "Physical count", remarks: "December audit", lines: [{ itemId: item.ATTA, counted: 26, remarks: "4 torn bags" }, { itemId: item.TRINK, counted: 12 }] });
    let [a] = await listAdjustments(adminActor, { year: "2026", month: "12" });
    expect(a).toMatchObject({ number: saved.number, status: "PENDING", netQty: 8 });
    expect(a.lines.map((l) => [l.itemCode, l.bookQty, l.physicalQty, l.qty, l.rate, l.value, l.remarks])).toEqual([
      ["ATTA", 30, 26, -4, 52, -208, "4 torn bags"],
      ["TRINK", 0, 12, 12, 1, 12, null], // no dealer price: the item's sales rate
    ]);
    expect(await stockOf(item.ATTA)).toBe(30); // nothing moves until approved
    await reviewAdjustment(adminActor, saved.id, "approve");
    expect([await stockOf(item.ATTA), await stockOf(item.TRINK)]).toEqual([26, 12]);
    await rollbackAdjustment(adminActor, saved.id);
    expect([await stockOf(item.ATTA), await stockOf(item.TRINK)]).toEqual([30, 0]);
    [a] = await listAdjustments(adminActor, { year: "2026", month: "12" });
    expect(a.status).toBe("CANCELLED");
  });

  it("downloads a filled count sheet and uploads it back as one adjustment per distributor", async () => {
    const db = testPrisma();
    await db.rtmStockEntry.create({ data: { businessUnitId: bu, distributorId, itemId: item.ATTA, qty: 30, source: "OPENING", postingDate: day("2026-11-01"), createdBy: "test" } });
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(Buffer.from(await adjustmentTemplate(adminActor, { distributorIds: [distributorId], itemsToCount: "ALL" })) as never);
    const sheet = book.worksheets[0];
    const rows = sheet.getSheetValues().slice(2).map((r) => (r as unknown[]).slice(1, 8));
    expect(rows).toEqual([
      ["D-001", "Rahman Distribution", "ATTA", "Marine Atta 1kg", "PCS", 30, ""],
      ["D-001", "Rahman Distribution", "TRINK", "Trink Mango 7gm", "PCS", 0, ""],
    ]);
    const inStock = new ExcelJS.Workbook();
    await inStock.xlsx.load(Buffer.from(await adjustmentTemplate(adminActor, { distributorIds: [distributorId], itemsToCount: "IN_STOCK" })) as never);
    expect(inStock.worksheets[0].rowCount).toBe(2);

    // Count Atta only; Trink is left blank (not counted).
    sheet.getRow(2).getCell(8).value = 28;
    sheet.getRow(2).getCell(9).value = "Short 2";
    const result = await bulkAdjust(adminActor, new Uint8Array(await book.xlsx.writeBuffer()), { year: "2026", month: "12", remarks: "Bulk audit" });
    expect(result).toEqual({ created: 1, distributors: 1, unchanged: 0 });
    const [a] = await listAdjustments(adminActor, { year: "2026", month: "12" });
    expect(a).toMatchObject({ remarks: "Bulk audit", status: "PENDING" });
    expect(a.lines.map((l) => [l.itemCode, l.bookQty, l.physicalQty, l.qty, l.remarks])).toEqual([["ATTA", 30, 28, -2, "Short 2"]]);
  });
});

describe("Territory layers across business units", () => {
  it("shows one layer per level, named as in the unit that uses it most", async () => {
    const db = testPrisma();
    const companyId = (await db.businessUnit.findUniqueOrThrow({ where: { id: bu } })).companyId;
    const other = (await db.businessUnit.create({ data: { ...businessUnitInput, name: "Marinozz", companyId } })).id;
    // The same level: this unit calls it "Territory" (with entries), the new one "Base" (the default, empty).
    for (const [i, [code, name]] of [["TER", "Base"], ["BP", "Base Point"]].entries()) await db.salesTerritoryLayer.create({ data: { businessUnitId: other, level: i + 1, code, name } });
    const t = await territoryFilters(adminActor);
    expect(t.layers.map((l) => [l.level, l.name])).toEqual([
      [1, "Territory"],
      [2, "Base Point"],
      [3, "Route"],
      [4, "Market"],
    ]);
  });
});

describe("RTM area down to the Territory, per office", () => {
  it("lists outlets from the territory level, and the tree follows the Office filter", async () => {
    // Territory only (Base Point, Route and Market left open): every outlet under it.
    const rows = await retailOrderSheet(adminActor, { date: DATE, aboveId: node["TER-1"] });
    expect(rows.map((r) => r.outletCode).sort()).toEqual(["O-1", "O-2", "O-3"]);

    // Sales Setup is per office: with the Office filter, only that office's tree.
    const db = testPrisma();
    const office = await db.office.findFirstOrThrow({ where: { businessUnitId: bu } });
    const other = await db.office.create({ data: { ...officeInput, name: "Branch", businessUnitId: bu } });
    await db.salesTerritoryNode.updateMany({ where: { businessUnitId: bu }, data: { officeId: office.id } });
    const inOffice = await withOffice({ officeId: office.id, businessUnitId: bu }, () => territoryFilters(adminActor));
    expect(inOffice.basePoints.map((b) => b.id).sort()).toEqual([node["BP-BADDA"], node["BP-OTHER"]].sort());
    const inOther = await withOffice({ officeId: other.id, businessUnitId: bu }, () => territoryFilters(adminActor));
    expect(inOther.basePoints).toEqual([]);
  });
});

describe("Distributor Stock report", () => {
  it("shows opening, each movement of the period, balance and value per distributor and item", async () => {
    const db = testPrisma();
    const entry = (itemId: string, qty: number, source: string, date: string) =>
      db.rtmStockEntry.create({ data: { businessUnitId: bu, distributorId, itemId, qty, source: source as never, postingDate: day(date), createdBy: "test" } });
    await entry(item.ATTA, 20, "OPENING", "2026-11-01"); // before the period: opening
    await entry(item.ATTA, 5, "PRIMARY", "2026-11-20");
    await entry(item.ATTA, 100, "PRIMARY", "2026-12-01");
    await entry(item.ATTA, -3, "ADJUSTMENT", "2026-12-02");
    await entry(item.ATTA, -10, "PRIMARY_RETURN", "2026-12-02");
    await entry(item.ATTA, -40, "DELIVERY", "2026-12-03");
    await entry(item.ATTA, 4, "RETURN", "2026-12-03");
    await entry(item.ATTA, 6, "TRANSFER_IN", "2026-12-03");
    await entry(item.ATTA, -7, "TRANSFER_OUT", "2026-12-03");
    await entry(item.ATTA, 999, "PRIMARY", "2026-12-20"); // after the period

    const rows = await distributorStockReport(adminActor, { from: "2026-12-01", to: DATE });
    const atta = rows.find((r) => r.itemCode === "ATTA")!;
    expect(atta).toMatchObject({ distributorName: "Rahman Distribution", opening: 25, stock: 100, adjustment: -3, returned: 10, secondarySales: 40, secondaryReturn: 4, transferIn: 6, transferOut: 7, balance: 75, tpRate: 55, stockValue: 4125 });
    // Every sales item shows, moved or not.
    expect(rows.find((r) => r.itemCode === "TRINK")).toMatchObject({ opening: 0, balance: 0, tpRate: 3.96 });
    // A Finished Goods item without a Standard Price still shows (TP 0); packaging without a price does not.
    await db.item.create({ data: { businessUnitId: bu, code: "BONRUTI", name: "Bonruti 120 gm", uom: "PCS", itemType: "Finished Goods" } });
    const withGoods = await distributorStockReport(adminActor, { from: "2026-12-01", to: DATE });
    expect(withGoods.find((r) => r.itemCode === "BONRUTI")).toMatchObject({ balance: 0, tpRate: 0, stockValue: 0 });
    expect(withGoods.some((r) => r.itemCode === "FOIL")).toBe(false);
    expect((await distributorStockOptions(adminActor)).items.map((i) => i.code)).toContain("BONRUTI");
    // Narrowed by item, by area (the distributor's outlets are in the market) and by distributor.
    expect((await distributorStockReport(adminActor, { from: "2026-12-01", to: DATE, itemId: item.ATTA })).map((r) => r.itemCode)).toEqual(["ATTA"]);
    expect(await distributorStockReport(adminActor, { from: "2026-12-01", to: DATE, marketId: node["MKT-SOUTH"] })).toHaveLength(withGoods.length);
    expect(await distributorStockReport(adminActor, { from: "2026-12-01", to: DATE, aboveId: node["TER-1"], basePointId: node["BP-OTHER"] })).toEqual([]);
    await expect(distributorStockReport(adminActor, { from: DATE, to: "2026-12-01" })).rejects.toThrow(/after To/);
    expect((await distributorStockOptions(adminActor)).distributors.map((d) => d.code)).toEqual(["D-001"]);
  });
});
