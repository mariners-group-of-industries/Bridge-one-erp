import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: () => testPrisma() };
});

import { branchConfig, saveBranchFeatures, saveLayerRoles } from "@/features/rtm/server/branch-config.service";
import { recordMyFieldVisit } from "@/features/rtm/server/field-day.service";
import { saveOutlet } from "@/features/rtm/server/outlet.service";
import { retailOrderForm } from "@/features/rtm/server/retail-order.service";
import { cancelReturn, createReturn, decideReturn } from "@/features/rtm/server/return.service";
import { createCollection, createOrder, deliverOrders, outletBalances } from "@/features/rtm/server/sales.service";
import type { Actor } from "@/lib/auth/actor";
import { adminActor, businessUnitInput, companyInput, officeInput } from "./helpers/fixtures";
import { resetTestDb, startTestDb, stopTestDb, testPrisma } from "./helpers/test-db";

const today = new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);
const day = (v: string) => new Date(`${v}T00:00:00.000Z`);

let bu: string;
let distributorId: string;
let sr: Actor;
let srId: string;
const node: Record<string, string> = {};
const layer: Record<string, string> = {};
const item: Record<string, string> = {};
let outletId: string;

beforeAll(startTestDb);
afterAll(stopTestDb);

beforeEach(async () => {
  await resetTestDb();
  const db = testPrisma();
  const companyId = (await db.company.create({ data: companyInput })).id;
  bu = (await db.businessUnit.create({ data: { ...businessUnitInput, companyId } })).id;
  const officeId = (await db.office.create({ data: { ...officeInput, businessUnitId: bu } })).id;
  distributorId = (await db.customer.create({ data: { businessUnitId: bu, code: "D-001", name: "Rahman Distribution", customerType: "DISTRIBUTOR" } })).id;
  let parentId: string | null = null;
  for (const [i, [code, name]] of [["TER", "Territory"], ["BP", "Base Point"], ["RTE", "Route"], ["MKT", "Market"]].entries()) {
    layer[code] = (await db.salesTerritoryLayer.create({ data: { businessUnitId: bu, level: i + 1, code, name, isTerritory: code === "BP" } })).id;
    node[code] = parentId = (await db.salesTerritoryNode.create({ data: { businessUnitId: bu, layerId: layer[code], parentId, code: `${code}-1`, name: `${name} One` } })).id;
  }
  const user = await db.user.create({ data: { name: "Sumon", phone: "01700000093", passwordHash: "x", erpAccess: true } });
  srId = (await db.employee.create({ data: { officeId, employeeCode: "SR-1", name: "Sumon SR", joiningDate: day("2024-01-01"), userId: user.id } })).id;
  await db.salesTerritoryEmployee.create({ data: { nodeId: node.BP, employeeId: srId } });
  sr = { ...adminActor, id: user.id, name: "Sumon", via: "session" };
  for (const [code, name] of [["ATTA", "Marine Atta 1kg"], ["TRINK", "Trink Mango"]]) {
    item[code] = (await db.item.create({ data: { businessUnitId: bu, code, name, uom: "PCS", salesRate: 1 } })).id;
    await db.standardPrice.create({ data: { businessUnitId: bu, itemId: item[code], effectiveFrom: day("2026-01-01"), tradingPrice: 50, mrp: 60 } });
  }
  outletId = (await db.rtmOutlet.create({ data: { businessUnitId: bu, code: "O-1", name: "Karim Store", distributorId, createdBy: "test", areas: { create: [{ nodeId: node.MKT, lineNo: 1 }] } } })).id;
  await db.rtmStockEntry.create({ data: { businessUnitId: bu, distributorId, itemId: item.ATTA, qty: 20, source: "OPENING", postingDate: day("2026-11-01"), createdBy: "test" } });
});

const features = (f: Record<string, boolean>) => saveBranchFeatures(adminActor, { businessUnitId: bu, features: f });
const order = (actor: Actor, lines: { itemId: string; qty: number }[], outlet = outletId) => createOrder(actor, { outletId: outlet, orderDate: today, srId, lines });
const stockOf = async () => Number((await testPrisma().rtmStockEntry.aggregate({ where: { distributorId, itemId: item.ATTA }, _sum: { qty: true } }))._sum.qty ?? 0);
const dueOf = async () => (await outletBalances(testPrisma(), [outletId])).get(outletId);

describe("Branch Config › Territory Config", () => {
  it("works the roles out from the layers, and locks them once territories exist", async () => {
    const config = await branchConfig(adminActor, bu);
    expect(config.locked).toBe(true);
    expect(config.layers.map((l) => [l.code, l.isCustomer, l.isLast, l.isSecondLast, l.isSrLevel, l.isManpower])).toEqual([
      ["TER", false, false, false, false, true],
      ["BP", true, false, false, true, true],
      ["RTE", false, false, true, false, false],
      ["MKT", false, true, false, false, false],
    ]);
    await expect(saveLayerRoles(adminActor, { businessUnitId: bu, layers: config.layers })).rejects.toThrow(/locked/);
  });

  it("saves the roles while the branch has no territory, one layer per role", async () => {
    const db = testPrisma();
    await db.rtmOutletArea.deleteMany({});
    await db.salesTerritoryEmployee.deleteMany({});
    for (const code of ["MKT", "RTE", "BP", "TER"]) await db.salesTerritoryNode.delete({ where: { id: node[code] } });
    const { layers } = await branchConfig(adminActor, bu);
    const roles = layers.map(({ id, isCustomer, isLast, isSecondLast, isSrLevel, isManpower }) => ({ id, isCustomer, isLast, isSecondLast, isSrLevel, isManpower }));
    await expect(saveLayerRoles(adminActor, { businessUnitId: bu, layers: roles.map((r) => ({ ...r, isLast: true })) })).rejects.toThrow(/exactly one layer as Is Last/);
    await expect(saveLayerRoles(adminActor, { businessUnitId: bu, layers: roles.map((r, i) => ({ ...r, isLast: i === 2, isSecondLast: i === 3 })) })).rejects.toThrow(/deepest layer/);

    // The SR works at Territory instead; customers sit there too.
    const saved = await saveLayerRoles(adminActor, { businessUnitId: bu, layers: roles.map((r, i) => ({ ...r, isSrLevel: i === 0, isCustomer: i === 0, isManpower: i === 0 })) });
    expect(saved.map((l) => [l.code, l.isCustomer, l.isSrLevel, l.isManpower, l.derived])).toEqual([
      ["TER", true, true, true, false],
      ["BP", false, false, false, false],
      ["RTE", false, false, false, false],
      ["MKT", false, false, false, false],
    ]);
    expect((await testPrisma().salesTerritoryLayer.findUniqueOrThrow({ where: { id: layer.TER } })).isTerritory).toBe(true);
  });
});

describe("Branch Config › Branch Features", () => {
  it("has the defaults until saved", async () => {
    expect(Object.fromEntries((await branchConfig(adminActor, bu)).features.map((f) => [f.feature, f.on]))).toEqual({
      outletApprovalRequired: true,
      stockCheckInSecondarySales: false,
      activeFieldDayRequiredForOrder: false,
      orderCreateAboveSrLevel: true,
      damageApprovalRequired: false,
    });
  });

  it("Outlet Approval Required off: a new outlet is approved at once", async () => {
    const outlet = { name: "New Shop", distributorId, phone: "01711000000", ownerName: "Abdul Karim", contactPerson: "Rafiq", salesPeriod: "MONTHLY", areaNodeIds: [node.MKT] };
    const first = await saveOutlet(adminActor, outlet);
    expect((await testPrisma().rtmOutlet.findUniqueOrThrow({ where: { id: first.id } })).approvalStatus).toBe("PENDING");
    await features({ outletApprovalRequired: false });
    const second = await saveOutlet(adminActor, { ...outlet, name: "Newer Shop" });
    expect(await testPrisma().rtmOutlet.findUniqueOrThrow({ where: { id: second.id } })).toMatchObject({ approvalStatus: "APPROVED", approvedBy: "Auto (no approval required)" });
  });

  it("Stock Check in Secondary Sales: only what the distributor can still supply", async () => {
    await features({ stockCheckInSecondarySales: true });
    const form = await retailOrderForm(adminActor, { outletId, date: today });
    expect(form.stockChecked).toBe(true);
    // Trink has no stock: hidden.
    expect(form.items.map((i) => [i.code, i.available])).toEqual([["ATTA", 20]]);
    await expect(order(adminActor, [{ itemId: item.ATTA, qty: 21 }])).rejects.toThrow(/can supply only 20/);
    await order(adminActor, [{ itemId: item.ATTA, qty: 15 }]);
    // The open order holds 15 of the 20 for another outlet.
    const other = (await testPrisma().rtmOutlet.create({ data: { businessUnitId: bu, code: "O-2", name: "Rahim Store", distributorId, createdBy: "test", areas: { create: [{ nodeId: node.MKT, lineNo: 1 }] } } })).id;
    await expect(order(adminActor, [{ itemId: item.ATTA, qty: 6 }], other)).rejects.toThrow(/can supply only 5/);
    await expect(order(adminActor, [{ itemId: item.TRINK, qty: 1 }], other)).rejects.toThrow(/Trink Mango: the distributor can supply only 0/);
  });

  it("Active Field Day Required for Order: the SR's own order needs a check-in today", async () => {
    await features({ activeFieldDayRequiredForOrder: true });
    await expect(order(sr, [{ itemId: item.ATTA, qty: 1 }])).rejects.toThrow(/Check in on My Field Day first/);
    // An office user (no employee) is not held to it.
    const other = (await testPrisma().rtmOutlet.create({ data: { businessUnitId: bu, code: "O-2", name: "Rahim Store", distributorId, createdBy: "test", areas: { create: [{ nodeId: node.MKT, lineNo: 1 }] } } })).id;
    await expect(order(adminActor, [{ itemId: item.ATTA, qty: 1 }], other)).resolves.toBeTruthy();
    await recordMyFieldVisit(sr, { kind: "CHECK_IN", latitude: 23.81, longitude: 90.41 });
    await expect(order(sr, [{ itemId: item.ATTA, qty: 1 }])).resolves.toBeTruthy();
  });

  it("Order Create Above SR Level off: only SR level users create orders and collections", async () => {
    await features({ orderCreateAboveSrLevel: false });
    await expect(order(adminActor, [{ itemId: item.ATTA, qty: 2 }])).rejects.toThrow(/Only sales people at the SR level can create retail orders/);
    const o = await order(sr, [{ itemId: item.ATTA, qty: 2 }]);
    await expect(deliverOrders(adminActor, { orderIds: [o!.id], deliveryDate: today })).rejects.toThrow(/create deliveries/);
    await deliverOrders(sr, { orderIds: [o!.id], deliveryDate: today });
    await expect(createCollection(adminActor, { outletId, collectionDate: today, amount: 10, method: "CASH" })).rejects.toThrow(/create collections/);
  });

  it("Damage Approval Required: a return moves nothing until approved", async () => {
    const o = await order(adminActor, [{ itemId: item.ATTA, qty: 10 }]);
    const { delivered, failed } = await deliverOrders(adminActor, { orderIds: [o!.id], deliveryDate: today });
    expect(failed).toEqual([]);
    const deliveryId = (await testPrisma().rtmDelivery.findFirstOrThrow({ where: { number: delivered[0].number } })).id;
    expect([await stockOf(), await dueOf()]).toEqual([10, 500]);

    await features({ damageApprovalRequired: true });
    const pending = await createReturn(adminActor, { deliveryId, returnDate: today, reason: "Damaged", lines: [{ itemId: item.ATTA, qty: 4 }] });
    expect(pending).toMatchObject({ pending: true });
    expect([await stockOf(), await dueOf()]).toEqual([10, 500]);
    // The pending 4 are held: only 6 more can come back.
    await expect(createReturn(adminActor, { deliveryId, returnDate: today, lines: [{ itemId: item.ATTA, qty: 7 }] })).rejects.toThrow(/only 6/);
    await expect(cancelReturn(adminActor, pending.id)).rejects.toThrow(/reject it instead/);

    await decideReturn(adminActor, pending.id, "approve", {});
    expect([await stockOf(), await dueOf()]).toEqual([14, 300]);

    const second = await createReturn(adminActor, { deliveryId, returnDate: today, lines: [{ itemId: item.ATTA, qty: 2 }] });
    await expect(decideReturn(adminActor, second.id, "reject", {})).rejects.toThrow(/reason for rejecting/);
    await decideReturn(adminActor, second.id, "reject", { note: "Not damaged" });
    expect([await stockOf(), await dueOf()]).toEqual([14, 300]);
    expect(await testPrisma().rtmReturn.findUniqueOrThrow({ where: { id: second.id } })).toMatchObject({ status: "REJECTED", decisionNote: "Not damaged" });
    await expect(decideReturn(adminActor, second.id, "approve", {})).rejects.toThrow(/not waiting for approval/);
  });
});
