import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: testPrisma };
});
import { createBusinessUnit } from "@/features/configuration/business-config/company-profile/server/business-unit.service";
import { saveCompany } from "@/features/configuration/business-config/company-profile/server/company.service";
import { createOffice } from "@/features/configuration/business-config/company-profile/server/office.service";
import { assignEmployees, createNode } from "@/features/configuration/sales-config/territory/server/territory.service";
import { assertCustomerInArea, customersInArea, salesAreaScope } from "@/features/sales/lib/scope";
import { createCustomer, getCustomerCredit, listCustomers } from "@/features/sales/masters/services/masters.service";
import { AppError } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { adminActor, businessUnitInput, companyInput, officeInput } from "./helpers/fixtures";
import { resetTestDb, startTestDb, stopTestDb, testPrisma } from "./helpers/test-db";

let unitId: string;
let officeId: string;

beforeAll(async () => {
  await startTestDb();
});
afterAll(async () => {
  await stopTestDb();
});
beforeEach(async () => {
  await resetTestDb();
  await saveCompany(adminActor, companyInput);
  unitId = (await createBusinessUnit(adminActor, businessUnitInput)).id;
  officeId = (await createOffice(adminActor, unitId, officeInput)).id;
});

const node = async (parentId: string, name: string) => (await createNode(adminActor, { businessUnitId: unitId, parentId, name })).id;

/** A signed-in (non-master) user whose employee sits on `nodeId`, or on no place at all. */
async function salesUser(code: string, nodeId?: string): Promise<Actor> {
  const user = await testPrisma().user.create({ data: { name: code, phone: `0170000${code.padStart(4, "0")}`, passwordHash: "x" } });
  const employee = await testPrisma().employee.create({ data: { officeId, employeeCode: code, name: code, joiningDate: new Date("2024-01-01"), userId: user.id } });
  if (nodeId) await assignEmployees(adminActor, nodeId, { employees: [{ employeeId: employee.id }] });
  return { ...adminActor, id: user.id, isMaster: false, via: "session" };
}

/**
 * National › Dhaka (division) › Gazipur (territory) › Tongi (base point)
 *                              › Savar (territory)
 *           › Chattogram (division) › Agrabad (territory)
 */
async function setup() {
  const national = await node("", "Bangladesh");
  const dhaka = await node(national, "Dhaka");
  const gazipur = await node(dhaka, "Gazipur");
  const tongi = await node(gazipur, "Tongi");
  const savar = await node(dhaka, "Savar");
  const ctg = await node(national, "Chattogram");
  const agrabad = await node(ctg, "Agrabad");
  const areaOf = async (id: string) => (await testPrisma().salesTerritoryNode.findUniqueOrThrow({ where: { id } })).salesAreaId!;
  const customer = async (name: string, data: { territoryId?: string; basePointId?: string }) => {
    const { id } = await createCustomer(adminActor, { businessUnitId: unitId, name, creditDays: 0 });
    await testPrisma().customer.update({ where: { id }, data });
    return id;
  };
  const c = {
    tongi: await customer("Tongi Store", { territoryId: await areaOf(gazipur), basePointId: tongi }),
    gazipur: await customer("Gazipur Store", { territoryId: await areaOf(gazipur) }),
    savar: await customer("Savar Store", { territoryId: await areaOf(savar) }),
    agrabad: await customer("Agrabad Store", { territoryId: await areaOf(agrabad) }),
    nowhere: await customer("Unplaced Store", {}),
  };
  return { national, dhaka, gazipur, tongi, ctg, c };
}

const visible = async (actor: Actor) => (await listCustomers(actor, unitId)).map((row) => row.name).sort();

describe("sales area limit", () => {
  it("limits each sales user to the customers under their place", async () => {
    const { national, dhaka, gazipur, tongi } = await setup();
    const all = ["Agrabad Store", "Gazipur Store", "Savar Store", "Tongi Store", "Unplaced Store"];
    expect(await visible(await salesUser("1", national))).toEqual(all); // NSM: the whole business unit
    expect(await visible(await salesUser("2", dhaka))).toEqual(["Gazipur Store", "Savar Store", "Tongi Store", "Unplaced Store"]); // DSM (+ customers with no place yet)
    expect(await visible(await salesUser("3", gazipur))).toEqual(["Gazipur Store", "Tongi Store", "Unplaced Store"]); // TSM
    expect(await visible(await salesUser("4", tongi))).toEqual(["Tongi Store", "Unplaced Store"]); // SR
  });

  it("adds up places when someone is on more than one", async () => {
    const { tongi, ctg } = await setup();
    const sr = await salesUser("5", tongi);
    const employee = await testPrisma().employee.findFirstOrThrow({ where: { employeeCode: "5" } });
    await assignEmployees(adminActor, ctg, { employees: [{ employeeId: employee.id }] });
    expect(await visible({ ...sr })).toEqual(["Agrabad Store", "Tongi Store", "Unplaced Store"]);
  });

  it("leaves users without a place, the master account and API tokens unlimited", async () => {
    await setup();
    expect(await salesAreaScope(await salesUser("6"))).toBeNull();
    expect(await salesAreaScope(adminActor)).toBeNull();
    expect(await customersInArea({ ...adminActor, isMaster: false, via: "token" })).toEqual({});
  });

  it("refuses a customer outside the area by id", async () => {
    const { tongi, c } = await setup();
    const sr = await salesUser("7", tongi);
    await expect(assertCustomerInArea(sr, c.tongi)).resolves.toBeUndefined();
    await expect(assertCustomerInArea(sr, c.savar)).rejects.toBeInstanceOf(AppError);
    // A customer with no Base Point or Territory yet is open to every sales user.
    await expect(assertCustomerInArea(sr, c.nowhere)).resolves.toBeUndefined();
    await expect(getCustomerCredit(sr, c.agrabad, "2026-12-01")).rejects.toMatchObject({ status: 404 });
  });

  it("shows only unplaced customers on a place with no customers yet", async () => {
    const { national } = await setup();
    const empty = await node(national, "Rajshahi");
    expect(await visible(await salesUser("8", empty))).toEqual(["Unplaced Store"]);
    // Once placed, it leaves that user.
    await testPrisma().customer.updateMany({ where: { name: "Unplaced Store" }, data: { territoryId: (await testPrisma().salesTerritoryNode.findFirstOrThrow({ where: { name: "Savar" } })).salesAreaId } });
    expect(await visible(await salesUser("9", empty))).toEqual([]);
  });
});
