import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: testPrisma };
});
import { createBusinessUnit } from "@/features/configuration/business-config/company-profile/server/business-unit.service";
import { saveCompany } from "@/features/configuration/business-config/company-profile/server/company.service";
import { createOffice } from "@/features/configuration/business-config/company-profile/server/office.service";
import { deleteEmployee, describeHistory, setEmployeeActive } from "@/features/configuration/entity-master-data/employee/server/employee-delete.service";
import { adminActor, businessUnitInput, companyInput, officeInput, scopedActor } from "./helpers/fixtures";
import { resetTestDb, startTestDb, stopTestDb, testPrisma } from "./helpers/test-db";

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
  const unitId = (await createBusinessUnit(adminActor, businessUnitInput)).id;
  officeId = (await createOffice(adminActor, unitId, officeInput)).id;
});

async function employeeWithLogin(code: string) {
  const user = await testPrisma().user.create({ data: { name: code, phone: `0170000${code}`, passwordHash: "x", erpAccess: true } });
  await testPrisma().userSession.create({ data: { userId: user.id, jti: `jti-${code}`, expiresAt: new Date(Date.now() + 86_400_000) } });
  const employee = await testPrisma().employee.create({
    data: { officeId, employeeCode: code, attendanceId: code, name: `Emp ${code}`, joiningDate: new Date("2024-01-01"), userId: user.id },
  });
  return { employeeId: employee.id, userId: user.id };
}

describe("deleting employees", () => {
  it("deletes an employee without history, keeps their punches unmatched and locks their login", async () => {
    const { employeeId, userId } = await employeeWithLogin("101");
    const device = await testPrisma().attendanceDevice.create({ data: { name: "Gate", ipAddress: "10.0.0.1", port: 4370, officeId } });
    await testPrisma().attendancePunch.create({ data: { deviceId: device.id, employeeId, deviceUserId: "101", punchTime: new Date("2026-11-01T03:00:00Z") } });

    await deleteEmployee(employeeId, adminActor);

    expect(await testPrisma().employee.findUnique({ where: { id: employeeId } })).toBeNull();
    expect(await testPrisma().attendancePunch.count({ where: { employeeId: null } })).toBe(1);
    expect(await testPrisma().user.findUnique({ where: { id: userId }, select: { isActive: true, erpAccess: true, status: true } })).toEqual({ isActive: false, erpAccess: false, status: "INACTIVE" });
    expect(await testPrisma().userSession.count({ where: { userId } })).toBe(0);
  });

  it("refuses to delete an employee with history and offers Inactive instead", async () => {
    const { employeeId, userId } = await employeeWithLogin("102");
    await testPrisma().overtimeEntry.create({ data: { employeeId, officeId, date: new Date("2026-11-01"), minutes: 60, source: "Manual" } });

    await expect(deleteEmployee(employeeId, adminActor)).rejects.toMatchObject({ status: 409, code: "IN_USE", message: expect.stringContaining("overtime (1)") });
    expect(await testPrisma().employee.count({ where: { id: employeeId } })).toBe(1);

    expect(await setEmployeeActive(employeeId, adminActor, false)).toEqual({ isActive: false });
    expect(await testPrisma().employee.findUnique({ where: { id: employeeId }, select: { isActive: true } })).toEqual({ isActive: false });
    expect(await testPrisma().user.findUnique({ where: { id: userId }, select: { isActive: true } })).toEqual({ isActive: false });
    expect(await testPrisma().overtimeEntry.count({ where: { employeeId } })).toBe(1);
    await expect(deleteEmployee(employeeId, adminActor)).rejects.toMatchObject({ message: expect.stringContaining("already Inactive") });
  });

  it("hides employees of other companies and protects the actor's own record", async () => {
    const { employeeId, userId } = await employeeWithLogin("103");
    await expect(deleteEmployee(employeeId, scopedActor(["00000000-0000-0000-0000-000000000000"]))).rejects.toMatchObject({ status: 404 });
    await expect(deleteEmployee(employeeId, { ...adminActor, id: userId })).rejects.toMatchObject({ status: 409 });
    expect(await testPrisma().employee.count({ where: { id: employeeId } })).toBe(1);
  });

  it("describes only the history that exists", () => {
    expect(describeHistory({})).toBe("");
    expect(describeHistory({ payrollRunLines: 3, leaveApplications: 0, rtmVisits: 2 })).toBe("payroll (3), RTM visits (2)");
  });
});
