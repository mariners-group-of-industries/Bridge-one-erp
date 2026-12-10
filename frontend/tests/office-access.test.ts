import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: testPrisma };
});
import { createBusinessUnit } from "@/features/configuration/business-config/company-profile/server/business-unit.service";
import { saveCompany } from "@/features/configuration/business-config/company-profile/server/company.service";
import { createOffice } from "@/features/configuration/business-config/company-profile/server/office.service";
import { userOfficeAccess } from "@/lib/auth/office-access";
import { adminActor, businessUnitInput, companyInput, officeInput } from "./helpers/fixtures";
import { resetTestDb, startTestDb, stopTestDb, testPrisma } from "./helpers/test-db";

let unitA: string;
let unitB: string;
let a: string[];
let b: string[];
let userId: string;

beforeAll(async () => {
  await startTestDb();
});
afterAll(async () => {
  await stopTestDb();
});
beforeEach(async () => {
  await resetTestDb();
  await saveCompany(adminActor, companyInput);
  unitA = (await createBusinessUnit(adminActor, businessUnitInput)).id;
  unitB = (await createBusinessUnit(adminActor, { ...businessUnitInput, name: "Second Unit" })).id;
  a = [];
  for (const name of ["A1", "A2", "A3", "A4"]) a.push((await createOffice(adminActor, unitA, { ...officeInput, name })).id);
  b = [(await createOffice(adminActor, unitB, { ...officeInput, name: "B1" })).id];
  userId = (await testPrisma().user.create({ data: { name: "Limited", phone: "01700000088", passwordHash: "x" } })).id;
});

const sorted = (ids: string[] | null) => (ids ? [...ids].sort() : ids);

describe("office access from User Permission", () => {
  it("is not limited when org access was never set", async () => {
    expect(await userOfficeAccess(userId)).toBeNull();
  });

  it("is not limited with All offices", async () => {
    await testPrisma().user.update({ where: { id: userId }, data: { allOffices: true } });
    expect(await userOfficeAccess(userId)).toBeNull();
  });

  it("gives only the offices picked in a unit, not the unit's other offices", async () => {
    await testPrisma().userBusinessUnitAccess.create({ data: { userId, businessUnitId: unitA } });
    await testPrisma().userOfficeAccess.createMany({ data: [a[0], a[1]].map((officeId) => ({ userId, officeId })) });
    expect(sorted(await userOfficeAccess(userId))).toEqual(sorted([a[0], a[1]]));
  });

  it("gives every office of a unit granted without picking offices", async () => {
    await testPrisma().userBusinessUnitAccess.createMany({ data: [unitA, unitB].map((businessUnitId) => ({ userId, businessUnitId })) });
    await testPrisma().userOfficeAccess.create({ data: { userId, officeId: a[0] } });
    expect(sorted(await userOfficeAccess(userId))).toEqual(sorted([a[0], ...b]));
  });
});
