import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: () => testPrisma() };
});

import { syncPartnerGroups } from "@/features/configuration/entity-master-data/customer/server/partner-groups";
import { createLayerTransfer, listLayerTransfers, reviewLayerTransfer, salesLayers } from "@/features/rtm/server/field.service";
import { adminActor, businessUnitInput, companyInput, officeInput } from "./helpers/fixtures";
import { resetTestDb, startTestDb, stopTestDb, testPrisma } from "./helpers/test-db";

let businessUnitId: string;
let distributorId: string;
const node: Record<string, string> = {};
const layer: Record<string, string> = {};

beforeAll(startTestDb);
afterAll(stopTestDb);

beforeEach(async () => {
  await resetTestDb();
  const db = testPrisma();
  const companyId = (await db.company.create({ data: companyInput })).id;
  businessUnitId = (await db.businessUnit.create({ data: { ...businessUnitInput, companyId } })).id;
  distributorId = (await db.customer.create({ data: { businessUnitId, code: "D-001", name: "Rahman Distribution", customerType: "DISTRIBUTOR" } })).id;
  // Region › Territory › Base Point › Market
  for (const [i, name] of ["Region", "Territory", "Base Point", "Market"].entries()) {
    layer[name] = (await db.salesTerritoryLayer.create({ data: { businessUnitId, level: i + 1, code: name.slice(0, 3).toUpperCase(), name, isTerritory: name === "Territory" } })).id;
  }
  const add = async (code: string, layerName: string, parent: string | null) =>
    (node[code] = (await db.salesTerritoryNode.create({ data: { businessUnitId, layerId: layer[layerName], parentId: parent, code, name: code } })).id);
  await add("Dhaka", "Region", null);
  await add("Savar", "Territory", node.Dhaka);
  await add("Gazipur", "Territory", node.Dhaka);
  await add("Hemayetpur", "Base Point", node.Savar);
  await add("Ashulia", "Base Point", node.Savar);
  await add("Tongi", "Base Point", node.Gazipur);
  await add("Bazar-1", "Market", node.Hemayetpur);
  await add("Bazar-2", "Market", node.Hemayetpur);
  await add("Station", "Market", node.Ashulia);
});

const outletOn = async (code: string, marketCode: string) => {
  const outlet = await testPrisma().rtmOutlet.create({ data: { businessUnitId, distributorId, code, name: code, approvalStatus: "APPROVED", createdBy: "test" } });
  await testPrisma().rtmOutletArea.create({ data: { outletId: outlet.id, nodeId: node[marketCode], lineNo: 1 } });
  return outlet.id;
};
const parentOf = async (code: string) => (await testPrisma().salesTerritoryNode.findUniqueOrThrow({ where: { id: node[code] } })).parentId;
const approve = async (number: string) => {
  const row = (await listLayerTransfers(adminActor)).find((t) => t.number === number)!;
  return reviewLayerTransfer(adminActor, row.id, "approve");
};

describe("Sales Layer Transfer", () => {
  it("Transfer: the areas under the From layer move under the To layer once approved; the From layer stays", async () => {
    const [raised] = await createLayerTransfer(adminActor, { type: "TRANSFER", sourceNodeId: node.Hemayetpur, destinationNodeId: node.Ashulia, remarks: "Re-route" });
    expect(raised).toMatchObject({ type: "TRANSFER", layer: "Base Point", status: "PENDING", source: { name: "Hemayetpur", parent: "Savar" }, destination: { name: "Ashulia" } });
    // Nothing moves before approval.
    expect(await parentOf("Bazar-1")).toBe(node.Hemayetpur);

    await approve(raised.number);
    expect([await parentOf("Bazar-1"), await parentOf("Bazar-2")]).toEqual([node.Ashulia, node.Ashulia]);
    expect((await testPrisma().salesTerritoryNode.findUniqueOrThrow({ where: { id: node.Hemayetpur } })).isActive).toBe(true);
    expect((await listLayerTransfers(adminActor, { type: "TRANSFER", layerLevel: "3" }))[0]).toMatchObject({ status: "COMPLETED", approvedBy: expect.any(String) });
    expect(await listLayerTransfers(adminActor, { type: "MERGE" })).toHaveLength(0);
  });

  it("Transfer on the last layer moves the outlets; a layer with nothing under it cannot be transferred", async () => {
    const outletId = await outletOn("OUT-1", "Bazar-1");
    const [raised] = await createLayerTransfer(adminActor, { type: "TRANSFER", sourceNodeId: node["Bazar-1"], destinationNodeId: node.Station });
    await approve(raised.number);
    expect((await testPrisma().rtmOutletArea.findMany({ where: { outletId } })).map((a) => a.nodeId)).toEqual([node.Station]);
    await expect(createLayerTransfer(adminActor, { type: "TRANSFER", sourceNodeId: node["Bazar-2"], destinationNodeId: node.Station })).rejects.toThrow("nothing under it");
  });

  it("Merge: the From layer joins the To layer (areas, outlets, people, reps, customers, future plans) and is closed", async () => {
    const db = testPrisma();
    const officeId = (await db.office.create({ data: { ...officeInput, businessUnitId } })).id;
    const sr = await db.employee.create({ data: { officeId, employeeCode: "SR-1", name: "Rahim", joiningDate: new Date("2024-01-01") } });
    await db.salesTerritoryEmployee.create({ data: { nodeId: node.Hemayetpur, employeeId: sr.id } });
    const rep = await db.salesPerson.create({ data: { businessUnitId, code: "SP-1", name: "Rahim", territoryNodeId: node.Hemayetpur } });
    const shop = await db.customer.create({ data: { businessUnitId, code: "C-1", name: "Karim Store", basePointId: node.Hemayetpur } });
    const past = await db.rtmSrCalendarDay.create({ data: { businessUnitId, dayType: "WORKING", employeeId: sr.id, day: new Date("2020-01-01"), routeNodeId: node.Hemayetpur } });
    const future = await db.rtmSrCalendarDay.create({ data: { businessUnitId, dayType: "WORKING", employeeId: sr.id, day: new Date("2099-01-01"), routeNodeId: node.Hemayetpur } });

    const [raised] = await createLayerTransfer(adminActor, { type: "MERGE", sourceNodeId: node.Hemayetpur, destinationNodeId: node.Ashulia });
    // One open change per layer node at a time.
    await expect(createLayerTransfer(adminActor, { type: "TRANSFER", sourceNodeId: node.Ashulia, destinationNodeId: node.Tongi })).rejects.toThrow("waiting for approval");
    await approve(raised.number);

    expect(await parentOf("Bazar-1")).toBe(node.Ashulia);
    expect((await db.salesTerritoryNode.findUniqueOrThrow({ where: { id: node.Hemayetpur } })).isActive).toBe(false);
    expect((await db.salesTerritoryEmployee.findMany({ where: { employeeId: sr.id } })).map((e) => e.nodeId)).toEqual([node.Ashulia]);
    expect((await db.salesPerson.findUniqueOrThrow({ where: { id: rep.id } })).territoryNodeId).toBe(node.Ashulia);
    expect((await db.customer.findUniqueOrThrow({ where: { id: shop.id } })).basePointId).toBe(node.Ashulia);
    expect((await db.rtmSrCalendarDay.findUniqueOrThrow({ where: { id: past.id } })).routeNodeId).toBe(node.Hemayetpur);
    expect((await db.rtmSrCalendarDay.findUniqueOrThrow({ where: { id: future.id } })).routeNodeId).toBe(node.Ashulia);
    // The closed layer leaves the pickers.
    expect((await salesLayers(adminActor)).map((n) => n.name)).not.toContain("Hemayetpur");
  });

  it("keeps customers' Partner Group and Sub Group in step after a Merge or Transfer of territories", async () => {
    const db = testPrisma();
    await db.salesTerritoryNode.create({ data: { businessUnitId, layerId: layer.Region, code: "Chattogram", name: "Chattogram" } });
    const ctg = (await db.salesTerritoryNode.findFirstOrThrow({ where: { code: "Chattogram" } })).id;
    await syncPartnerGroups([businessUnitId]);
    const groupOf = async (nodeId: string) => (await db.customerGroup.findFirstOrThrow({ where: { salesTerritoryNodeId: nodeId } })).id;
    const shop = await db.customer.create({ data: { businessUnitId, code: "C-2", name: "Savar Store", customerGroupId: await groupOf(node.Dhaka), subGroupId: await groupOf(node.Savar) } });

    // Merge Savar into Gazipur: the customer's Sub Group follows.
    const [merge] = await createLayerTransfer(adminActor, { type: "MERGE", sourceNodeId: node.Savar, destinationNodeId: node.Gazipur });
    await approve(merge.number);
    expect(await db.customer.findUniqueOrThrow({ where: { id: shop.id } })).toMatchObject({ subGroupId: await groupOf(node.Gazipur), customerGroupId: await groupOf(node.Dhaka) });

    // Transfer Dhaka's territories to Chattogram: the Partner Group follows the Sub Group's new parent.
    const [transfer] = await createLayerTransfer(adminActor, { type: "TRANSFER", sourceNodeId: node.Dhaka, destinationNodeId: ctg });
    await approve(transfer.number);
    expect(await db.customer.findUniqueOrThrow({ where: { id: shop.id } })).toMatchObject({ subGroupId: await groupOf(node.Gazipur), customerGroupId: await groupOf(ctg) });
  });

  it("rejects a mix of layers, the same node twice and a rejected transfer changes nothing", async () => {
    await expect(createLayerTransfer(adminActor, { type: "MERGE", sourceNodeId: node.Savar, destinationNodeId: node.Ashulia })).rejects.toThrow("same layer");
    await expect(createLayerTransfer(adminActor, { type: "MERGE", sourceNodeId: node.Savar, destinationNodeId: node.Savar })).rejects.toThrow("different");
    await expect(createLayerTransfer(adminActor, { type: "SWAP", sourceNodeId: node.Savar, destinationNodeId: node.Gazipur })).rejects.toThrow();
    const [raised] = await createLayerTransfer(adminActor, { type: "TRANSFER", sourceNodeId: node.Savar, destinationNodeId: node.Gazipur });
    const row = (await listLayerTransfers(adminActor)).find((t) => t.number === raised.number)!;
    await reviewLayerTransfer(adminActor, row.id, "reject");
    expect(await parentOf("Hemayetpur")).toBe(node.Savar);
    await expect(reviewLayerTransfer(adminActor, row.id, "approve")).rejects.toThrow("already rejected");
  });
});
