import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: () => testPrisma() };
});

import {
  attendanceConfigFor,
  createAttendanceConfig,
  deleteAttendanceConfig,
  listAttendanceConfigs,
  updateAttendanceConfig,
} from "@/features/rtm/server/attendance-config.service";
import { adminActor, businessUnitInput, companyInput, officeInput } from "./helpers/fixtures";
import { resetTestDb, startTestDb, stopTestDb, testPrisma } from "./helpers/test-db";

let bu: string;
let dhaka: string;
let ctg: string;

beforeAll(startTestDb);
afterAll(stopTestDb);

beforeEach(async () => {
  await resetTestDb();
  const db = testPrisma();
  const companyId = (await db.company.create({ data: companyInput })).id;
  bu = (await db.businessUnit.create({ data: { ...businessUnitInput, companyId } })).id;
  dhaka = (await db.office.create({ data: { ...officeInput, name: "Dhaka", businessUnitId: bu } })).id;
  ctg = (await db.office.create({ data: { ...officeInput, name: "Chattogram", businessUnitId: bu } })).id;
  await db.employee.create({ data: { officeId: dhaka, employeeCode: "SR-1", name: "Rahim", designation: "SR", joiningDate: new Date("2024-01-01") } });
});

const base = { inTime: "09:00", outTime: "18:00", lateGraceMin: 15 };

describe("RTM Configuration › SR Attendance Config", () => {
  it("creates the unit default and lists it with the offices and designations to pick", async () => {
    await createAttendanceConfig(adminActor, { businessUnitId: bu, ...base, halfDayAfter: "11:00", absentAfter: "12:00", minWorkHours: "6" });
    const list = await listAttendanceConfigs(adminActor, bu);
    expect(list.offices.map((o) => o.name)).toEqual(["Chattogram", "Dhaka"]);
    expect(list.designations).toEqual(["SR"]);
    expect(list.configs).toEqual([
      expect.objectContaining({ officeId: null, designation: null, inTime: "09:00", lateGraceMin: 15, halfDayAfter: "11:00", absentAfter: "12:00", minWorkHours: 6, checkInPlace: "ANYWHERE", isActive: true }),
    ]);
  });

  it("refuses a second config for the same office and designation", async () => {
    await createAttendanceConfig(adminActor, { businessUnitId: bu, ...base, officeId: dhaka, designation: "SR" });
    await expect(createAttendanceConfig(adminActor, { businessUnitId: bu, ...base, officeId: dhaka, designation: "sr" })).rejects.toThrow(/already a config/);
    await expect(createAttendanceConfig(adminActor, { businessUnitId: bu, ...base, officeId: ctg, designation: "SR" })).resolves.toBeTruthy();
  });

  it("checks the times and the place rule", async () => {
    await expect(createAttendanceConfig(adminActor, { businessUnitId: bu, inTime: "18:00", outTime: "09:00" })).rejects.toThrow(/Out Time must be after In Time/);
    await expect(createAttendanceConfig(adminActor, { businessUnitId: bu, ...base, halfDayAfter: "12:00", absentAfter: "11:00" })).rejects.toThrow(/after the Half Day/);
    await expect(createAttendanceConfig(adminActor, { businessUnitId: bu, ...base, checkInPlace: "NEAR_OUTLET" })).rejects.toThrow(/radius is required/);
    await expect(createAttendanceConfig(adminActor, { businessUnitId: bu, ...base, checkInPlace: "FIXED_POINT", radiusM: "200" })).rejects.toThrow(/Latitude is required/);
    await expect(createAttendanceConfig(adminActor, { businessUnitId: bu, ...base, inTime: "9am" })).rejects.toThrow(/HH:MM/);
  });

  it("keeps a point and radius only for a place rule, and approval only when manual entry is allowed", async () => {
    const { id } = await createAttendanceConfig(adminActor, { businessUnitId: bu, ...base, checkInPlace: "FIXED_POINT", latitude: "23.81", longitude: "90.41", radiusM: "200", outsideAction: "BLOCK", manualAllowed: false, manualNeedsApproval: true });
    let [row] = (await listAttendanceConfigs(adminActor, bu)).configs;
    expect(row).toEqual(expect.objectContaining({ latitude: 23.81, longitude: 90.41, radiusM: 200, outsideAction: "BLOCK", manualAllowed: false, manualNeedsApproval: false }));
    await updateAttendanceConfig(adminActor, id, { ...base, checkInPlace: "ANYWHERE", latitude: "23.81", longitude: "90.41", radiusM: "200" });
    [row] = (await listAttendanceConfigs(adminActor, bu)).configs;
    expect(row).toEqual(expect.objectContaining({ checkInPlace: "ANYWHERE", latitude: null, longitude: null, radiusM: null }));
  });

  it("applies the most specific active config to an employee", async () => {
    const unitDefault = await createAttendanceConfig(adminActor, { businessUnitId: bu, ...base });
    const office = await createAttendanceConfig(adminActor, { businessUnitId: bu, ...base, officeId: dhaka, inTime: "09:30" });
    const designation = await createAttendanceConfig(adminActor, { businessUnitId: bu, ...base, designation: "SR", inTime: "08:30" });
    const both = await createAttendanceConfig(adminActor, { businessUnitId: bu, ...base, officeId: dhaka, designation: "SR", inTime: "08:00" });
    const sr = { businessUnitId: bu, officeId: dhaka, designation: "SR" };

    expect((await attendanceConfigFor(sr))?.id).toBe(both.id);
    await updateAttendanceConfig(adminActor, both.id, { isActive: false });
    expect((await attendanceConfigFor(sr))?.id).toBe(designation.id);
    await deleteAttendanceConfig(adminActor, designation.id);
    expect((await attendanceConfigFor(sr))?.id).toBe(office.id);
    expect((await attendanceConfigFor({ ...sr, officeId: ctg }))?.id).toBe(unitDefault.id);
    expect((await attendanceConfigFor({ ...sr, designation: "TSM" }))?.id).toBe(office.id);

    await deleteAttendanceConfig(adminActor, office.id);
    await deleteAttendanceConfig(adminActor, unitDefault.id);
    expect(await attendanceConfigFor(sr)).toBeNull();
  });
});
