import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: () => testPrisma() };
});

import { listTargetSetups, removeTargets, saveTargets, targetSetupOptions, targetSheet } from "@/features/rtm/server/target-setup.service";
import { adminActor, businessUnitInput, companyInput, officeInput } from "./helpers/fixtures";
import { resetTestDb, startTestDb, stopTestDb, testPrisma } from "./helpers/test-db";

let bu: string;
let officeId: string;
let barishal: string;
let dhakaTraders: string;
let noodles: string;
let chips: string;
let south: string;
let bpBarishal: string;
let route1: string;
let route2: string;
let market: string;
let sr: string;
let tsm: string;
let rsm: string;

beforeAll(startTestDb);
afterAll(stopTestDb);

beforeEach(async () => {
  await resetTestDb();
  const db = testPrisma();
  const companyId = (await db.company.create({ data: companyInput })).id;
  bu = (await db.businessUnit.create({ data: { ...businessUnitInput, companyId } })).id;
  officeId = (await db.office.create({ data: { ...officeInput, businessUnitId: bu } })).id;
  const layer = async (level: number, code: string, name: string) => (await db.salesTerritoryLayer.create({ data: { businessUnitId: bu, level, code, name } })).id;
  const [reg, ter, bp, rte, mkt] = [await layer(1, "REG", "Region"), await layer(2, "TER", "Territory"), await layer(3, "BP", "Base Point"), await layer(4, "RTE", "Route"), await layer(5, "MKT", "Market")];
  const node = async (code: string, layerId: string, parentId: string | null) => (await db.salesTerritoryNode.create({ data: { businessUnitId: bu, layerId, parentId, code, name: code } })).id;
  south = await node("R-SOUTH", reg, null);
  const terBarishal = await node("T-BARISHAL", ter, south);
  bpBarishal = await node("BP-BARISHAL", bp, terBarishal);
  route1 = await node("RT-1", rte, bpBarishal);
  route2 = await node("RT-2", rte, bpBarishal);
  market = await node("M-1", mkt, route1);
  const bpDhaka = await node("BP-DHAKA", bp, await node("T-DHAKA", ter, await node("R-CENTRAL", reg, null)));
  await node("RT-DHAKA", rte, bpDhaka);
  barishal = (await db.customer.create({ data: { businessUnitId: bu, code: "D-1", name: "FR Enterprise-Barishal", customerType: "DISTRIBUTOR", basePointId: bpBarishal } })).id;
  dhakaTraders = (await db.customer.create({ data: { businessUnitId: bu, code: "D-2", name: "Dhaka Traders", customerType: "DISTRIBUTOR", basePointId: bpDhaka } })).id;
  await db.customer.create({ data: { businessUnitId: bu, code: "C-1", name: "Retail Shop", customerType: "RETAILER" } });
  noodles = (await db.item.create({ data: { businessUnitId: bu, code: "FG-1", name: "Noodles", uom: "PCS", itemType: "Finished Goods" } })).id;
  chips = (await db.item.create({ data: { businessUnitId: bu, code: "FG-2", name: "Chips", uom: "PCS", itemType: "Finished Goods" } })).id;
  await db.item.create({ data: { businessUnitId: bu, code: "PM-1", name: "Bottle Cap", uom: "PCS", itemType: "Packaging Material" } });
  // Employees: an SR on route 1, a TSM on the Barishal territory, an RSM on the South region.
  const employee = async (code: string, name: string, designation: string, nodeId: string) => {
    const id = (await db.employee.create({ data: { officeId, employeeCode: code, name, designation, joiningDate: new Date("2024-01-01") } })).id;
    await db.salesTerritoryEmployee.create({ data: { nodeId, employeeId: id } });
    return id;
  };
  sr = await employee("E-1", "Rafi SR", "SR", route1);
  tsm = await employee("E-2", "Tanvir TSM", "TSM", terBarishal);
  rsm = await employee("E-3", "Rashed RSM", "RSM", south);
});

describe("RTM Configuration › Target Setup", () => {
  it("offers distributors, the unit's sales force and finished goods only", async () => {
    const o = await targetSetupOptions(adminActor);
    expect(o.distributors.map((d) => d.name)).toEqual(["Dhaka Traders", "FR Enterprise-Barishal"]);
    expect(o.employees.map((e) => e.name)).toEqual(["Rafi SR", "Rashed RSM", "Tanvir TSM"]);
    expect(o.items.map((i) => i.name).sort()).toEqual(["Chips", "Noodles"]);
  });

  it("Distributor Wise: saves, edits and clears a distributor's item-wise quantity target", async () => {
    const base = { basedOn: "DISTRIBUTOR", targetType: "QUANTITY", month: "2026-01", assigneeId: barishal } as const;
    expect(await saveTargets(adminActor, { ...base, rows: [{ itemId: noodles, qty: 120 }, { itemId: chips, qty: 40 }] })).toEqual({ saved: 2, cleared: 0 });
    let sheet = await targetSheet(adminActor, base);
    expect(sheet.quantities.sort((a, b) => a.qty - b.qty)).toEqual([{ itemId: chips, qty: 40 }, { itemId: noodles, qty: 120 }]);

    expect(await saveTargets(adminActor, { ...base, rows: [{ itemId: noodles, qty: 150 }, { itemId: chips, qty: null }] })).toEqual({ saved: 1, cleared: 1 });
    sheet = await targetSheet(adminActor, base);
    expect(sheet.quantities).toEqual([{ itemId: noodles, qty: 150 }]);
    expect(await testPrisma().rtmTarget.count()).toBe(1);

    expect((await targetSheet(adminActor, { ...base, month: "2026-02" })).quantities).toEqual([]);
    await expect(targetSheet(adminActor, { basedOn: "DISTRIBUTOR", targetType: "QUANTITY", month: "2026-01" })).rejects.toMatchObject({ status: 400 });
  });

  it("Distributor Wise: lists an area's distributors for a value target", async () => {
    const q = { basedOn: "DISTRIBUTOR", targetType: "VALUE", month: "2026-01" } as const;
    expect((await targetSheet(adminActor, { ...q, nodeId: south })).assignees.map((a) => a.id)).toEqual([barishal]);
    expect((await targetSheet(adminActor, { ...q, nodeId: market })).assignees.map((a) => a.id)).toEqual([barishal]); // served by its base point's distributor
    expect((await targetSheet(adminActor, q)).assignees).toHaveLength(2);

    await saveTargets(adminActor, { ...q, rows: [{ assigneeId: barishal, value: 500000 }, { assigneeId: dhakaTraders, value: 300000 }] });
    expect((await targetSheet(adminActor, { ...q, nodeId: south })).assignees[0].value).toBe(500000);
    await saveTargets(adminActor, { basedOn: "DISTRIBUTOR", targetType: "QUANTITY", month: "2026-01", assigneeId: barishal, rows: [{ itemId: noodles, qty: 10 }] });
    const { targets } = await listTargetSetups(adminActor, { basedOn: "DISTRIBUTOR" });
    expect(targets.map((t) => [t.assigneeName, t.targetType, t.items, t.total]).sort()).toEqual([
      ["Dhaka Traders", "VALUE", 0, 300000],
      ["FR Enterprise-Barishal", "QUANTITY", 1, 10],
      ["FR Enterprise-Barishal", "VALUE", 0, 500000],
    ]);

    await removeTargets(adminActor, { basedOn: "DISTRIBUTOR", targetType: "VALUE", month: "2026-01", assigneeId: barishal });
    expect((await listTargetSetups(adminActor, { basedOn: "DISTRIBUTOR" })).targets).toHaveLength(2);
    await expect(removeTargets(adminActor, { basedOn: "DISTRIBUTOR", targetType: "VALUE", month: "2026-01", assigneeId: barishal })).rejects.toMatchObject({ status: 404 });
  });

  it("Employee Wise: an area lists the employees in it and the field force above it, not managers higher up", async () => {
    const q = { basedOn: "EMPLOYEE", targetType: "VALUE", month: "2026-03" } as const;
    expect((await targetSheet(adminActor, { ...q, nodeId: south })).assignees.map((a) => a.name)).toEqual(["Rafi SR", "Rashed RSM", "Tanvir TSM"]);
    // A market on route 1: the SR of the route serves it; the TSM and RSM above the base point do not show.
    expect((await targetSheet(adminActor, { ...q, nodeId: market })).assignees.map((a) => a.name)).toEqual(["Rafi SR"]);

    await saveTargets(adminActor, { ...q, rows: [{ assigneeId: sr, value: 80000 }, { assigneeId: tsm, value: 400000 }] });
    await saveTargets(adminActor, { basedOn: "EMPLOYEE", targetType: "QUANTITY", month: "2026-03", assigneeId: sr, rows: [{ itemId: chips, qty: 25 }] });
    // Employee targets are stored apart from distributor ones, and the dashboard's value rows are plain employee rows.
    expect((await listTargetSetups(adminActor, { basedOn: "EMPLOYEE" })).targets).toHaveLength(3);
    expect((await listTargetSetups(adminActor, { basedOn: "DISTRIBUTOR" })).targets).toHaveLength(0);
    expect(await testPrisma().rtmTarget.count({ where: { employeeId: sr, itemId: null, targetValue: 80000 } })).toBe(1);
    // Someone outside the unit's Sales Setup is refused.
    const outsider = (await testPrisma().employee.create({ data: { officeId, employeeCode: "E-9", name: "Outsider", joiningDate: new Date("2024-01-01") } })).id;
    await expect(saveTargets(adminActor, { ...q, rows: [{ assigneeId: outsider, value: 1 }] })).rejects.toMatchObject({ status: 400 });
    void rsm;
  });

  it("Route Wise: an area lists its routes, each with a value", async () => {
    const q = { basedOn: "ROUTE", targetType: "VALUE", month: "2026-04" } as const;
    expect((await targetSheet(adminActor, { ...q, nodeId: bpBarishal })).assignees.map((a) => [a.name, a.hint])).toEqual([
      ["RT-1", "BP-BARISHAL"],
      ["RT-2", "BP-BARISHAL"],
    ]);
    expect((await targetSheet(adminActor, { ...q, nodeId: market })).assignees.map((a) => a.id)).toEqual([route1]); // the route above the market
    expect((await targetSheet(adminActor, q)).assignees).toHaveLength(3);

    await saveTargets(adminActor, { ...q, rows: [{ assigneeId: route1, value: 120000 }, { assigneeId: route2, value: 90000 }] });
    expect((await listTargetSetups(adminActor, { basedOn: "ROUTE" })).targets.map((t) => [t.assigneeName, t.total]).sort()).toEqual([
      ["RT-1", 120000],
      ["RT-2", 90000],
    ]);
    // A node that is not on the Route layer is not a route; Route Wise has no quantity target.
    await expect(saveTargets(adminActor, { ...q, rows: [{ assigneeId: bpBarishal, value: 1 }] })).rejects.toMatchObject({ status: 400 });
    await expect(targetSheet(adminActor, { ...q, targetType: "QUANTITY", assigneeId: route1 })).rejects.toMatchObject({ status: 400 });
  });

  it("rejects negative targets, non-distributors and bad months", async () => {
    await expect(saveTargets(adminActor, { basedOn: "DISTRIBUTOR", targetType: "QUANTITY", month: "2026-01", assigneeId: barishal, rows: [{ itemId: noodles, qty: -1 }] })).rejects.toBeTruthy();
    const retail = (await testPrisma().customer.findFirstOrThrow({ where: { code: "C-1" } })).id;
    await expect(saveTargets(adminActor, { basedOn: "DISTRIBUTOR", targetType: "VALUE", month: "2026-01", rows: [{ assigneeId: retail, value: 10 }] })).rejects.toMatchObject({ status: 400 });
    await expect(saveTargets(adminActor, { basedOn: "DISTRIBUTOR", targetType: "QUANTITY", month: "2026-13", assigneeId: barishal, rows: [{ itemId: noodles, qty: 1 }] })).rejects.toMatchObject({ status: 400 });
  });
});
