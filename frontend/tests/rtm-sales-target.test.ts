import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: () => testPrisma() };
});

import { assignPlan, createPlan, planReport } from "@/features/sales/targets/services/target.service";
import { adminActor, businessUnitInput, companyInput, officeInput } from "./helpers/fixtures";
import { resetTestDb, startTestDb, stopTestDb, testPrisma } from "./helpers/test-db";

const day = (v: string) => new Date(`${v}T00:00:00.000Z`);

let bu: string;
let officeId: string;
let tsm: string;
let noNode: string;
let item: string;
const outlet: Record<string, string> = {};
let distributorId: string;

beforeAll(startTestDb);
afterAll(stopTestDb);

beforeEach(async () => {
  await resetTestDb();
  const db = testPrisma();
  const companyId = (await db.company.create({ data: companyInput })).id;
  bu = (await db.businessUnit.create({ data: { ...businessUnitInput, companyId } })).id;
  officeId = (await db.office.create({ data: { ...officeInput, businessUnitId: bu } })).id;
  distributorId = (await db.customer.create({ data: { businessUnitId: bu, code: "D-1", name: "Rahman Distribution", customerType: "DISTRIBUTOR" } })).id;
  const ter = (await db.salesTerritoryLayer.create({ data: { businessUnitId: bu, level: 1, code: "TER", name: "Territory" } })).id;
  const mkt = (await db.salesTerritoryLayer.create({ data: { businessUnitId: bu, level: 2, code: "MKT", name: "Market" } })).id;
  const node = async (code: string, layerId: string, parentId: string | null) => (await db.salesTerritoryNode.create({ data: { businessUnitId: bu, layerId, parentId, code, name: code } })).id;
  const khulna = await node("T-KHULNA", ter, null);
  const dhaka = await node("T-DHAKA", ter, null);
  const sonadanga = await node("M-SONADANGA", mkt, khulna);
  const badda = await node("M-BADDA", mkt, dhaka);
  // The TSM covers the Khulna territory; another sales person has no Sales Setup node.
  tsm = (await db.salesPerson.create({ data: { businessUnitId: bu, code: "SP-1", name: "Khulna TSM", designation: "TSM", territoryNodeId: khulna } })).id;
  noNode = (await db.salesPerson.create({ data: { businessUnitId: bu, code: "SP-2", name: "Floating SR" } })).id;
  item = (await db.item.create({ data: { businessUnitId: bu, code: "NOODLE", name: "Noodles", uom: "PCS" } })).id;
  for (const [code, market] of [["KH-1", sonadanga], ["DH-1", badda]] as const)
    outlet[code] = (await db.rtmOutlet.create({ data: { businessUnitId: bu, code, name: code, distributorId, createdBy: "t", areas: { create: [{ nodeId: market, lineNo: 1 }] } } })).id;
});

let seq = 0;
const deliver = (code: string, date: string, total: number, status: "COMPLETED" | "CANCELLED" = "COMPLETED") =>
  testPrisma().rtmDelivery.create({
    data: { businessUnitId: bu, number: `RD-${++seq}`, deliveryDate: day(date), outletId: outlet[code], distributorId, status, subtotal: total, total, createdBy: "t", lines: { create: [{ lineNo: 1, itemId: item, qty: total / 10, rate: 10, amount: total }] } },
  });

describe("RTM Sales Target achievement", () => {
  it("counts RTM deliveries and collections of the outlets under the sales person's Sales Setup node", async () => {
    const plan = await createPlan(adminActor, { officeId, createDate: "2026-12-01", basis: "AMOUNT", name: "December Push", targetAmount: 5000, startDate: "2026-12-01", endDate: "2026-12-31", customerGroupWise: false, domain: "RTM", lines: [] });
    await assignPlan(adminActor, {
      planId: plan.id,
      rows: [
        { salesPersonId: tsm, targetAmount: 1000, commissionBasis: "PERCENT", commissionRate: 5, minimumCollection: 300 },
        { salesPersonId: noNode, targetAmount: 1000, commissionBasis: "AMOUNT", commissionRate: 100, minimumCollection: 0 },
      ],
    });
    await deliver("KH-1", "2026-12-05", 800); // counted
    await deliver("KH-1", "2026-12-06", 400, "CANCELLED"); // cancelled: not counted
    await deliver("KH-1", "2026-11-30", 900); // before the target: not counted
    await deliver("DH-1", "2026-12-05", 700); // Dhaka: outside the TSM's territory
    await testPrisma().rtmCollection.create({ data: { businessUnitId: bu, number: "RC-1", collectionDate: day("2026-12-07"), outletId: outlet["KH-1"], distributorId, amount: 300, createdBy: "t" } });

    let rows = await planReport(adminActor, { planId: plan.id, domain: "RTM" });
    const row = (name: string) => rows.find((r) => r.salesPersonName === name)!;
    expect(row("Khulna TSM")).toMatchObject({ achieved: 800, collection: 300, percent: 80, earned: false, commission: 0 });
    expect(row("Floating SR")).toMatchObject({ achieved: 0, collection: 0 });

    await deliver("KH-1", "2026-12-20", 300);
    rows = await planReport(adminActor, { planId: plan.id, domain: "RTM" });
    expect(row("Khulna TSM")).toMatchObject({ achieved: 1100, earned: true, commission: 55 }); // 5% of 1,100
  });
});

describe("RTM Sales Target: Collection target type", () => {
  it("is met by the money collected, not by sales", async () => {
    const plan = await createPlan(adminActor, { officeId, createDate: "2026-12-01", basis: "COLLECTION", name: "December Collection", targetAmount: 1000, startDate: "2026-12-01", endDate: "2026-12-31", customerGroupWise: false, domain: "RTM", lines: [] });
    await assignPlan(adminActor, { planId: plan.id, rows: [{ salesPersonId: tsm, targetAmount: 500, commissionBasis: "AMOUNT", commissionRate: 200, minimumCollection: 0 }] });
    await deliver("KH-1", "2026-12-05", 5000); // big sales do not meet a collection target
    await testPrisma().rtmCollection.create({ data: { businessUnitId: bu, number: "RC-9", collectionDate: day("2026-12-08"), outletId: outlet["KH-1"], distributorId, amount: 450, createdBy: "t" } });
    let [row] = await planReport(adminActor, { planId: plan.id, domain: "RTM" });
    expect(row).toMatchObject({ basis: "COLLECTION", achieved: 450, collection: 450, percent: 90, earned: false });
    await testPrisma().rtmCollection.create({ data: { businessUnitId: bu, number: "RC-10", collectionDate: day("2026-12-09"), outletId: outlet["KH-1"], distributorId, amount: 50, createdBy: "t" } });
    [row] = await planReport(adminActor, { planId: plan.id, domain: "RTM" });
    expect(row).toMatchObject({ achieved: 500, earned: true, commission: 200 });
    // Only RTM targets offer Collection on the form; Sales targets keep Amount / Quantity.
    const { planBasesOf } = await import("@/features/sales/targets/schemas/target.schema");
    expect(planBasesOf("RTM")).toEqual(["AMOUNT", "COLLECTION"]);
    expect(planBasesOf("SALES")).toEqual(["AMOUNT", "QUANTITY"]);
  });
});
