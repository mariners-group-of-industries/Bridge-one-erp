import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: () => testPrisma() };
});

import { createAttendanceConfig, updateAttendanceConfig } from "@/features/rtm/server/attendance-config.service";
import { attendanceDayWise, decideManualAttendance, deleteManualAttendance, judgeDay, saveManualAttendance } from "@/features/rtm/server/attendance.service";
import type { AttendanceConfigRow } from "@/features/rtm/lib/attendance-config";
import type { Actor } from "@/lib/auth/actor";
import { adminActor, businessUnitInput, companyInput, officeInput } from "./helpers/fixtures";
import { resetTestDb, startTestDb, stopTestDb, testPrisma } from "./helpers/test-db";

// A Tuesday (the default weekly holiday is Friday) and the Friday after it.
const DAY = "2026-12-01";
const FRIDAY = "2026-12-04";
const at = (time: string, date = DAY) => new Date(`${date}T${time}:00+06:00`);
const approver: Actor = { ...adminActor, id: "test-approver", name: "Approver" };

let bu: string;
let officeId: string;
const emp: Record<string, string> = {};
let configId: string;

beforeAll(startTestDb);
afterAll(stopTestDb);

beforeEach(async () => {
  await resetTestDb();
  const db = testPrisma();
  const companyId = (await db.company.create({ data: companyInput })).id;
  bu = (await db.businessUnit.create({ data: { ...businessUnitInput, companyId } })).id;
  officeId = (await db.office.create({ data: { ...officeInput, businessUnitId: bu } })).id;
  const layerId = (await db.salesTerritoryLayer.create({ data: { businessUnitId: bu, level: 1, code: "MKT", name: "Market" } })).id;
  const nodeId = (await db.salesTerritoryNode.create({ data: { businessUnitId: bu, layerId, code: "Bazar", name: "Bazar" } })).id;
  for (const [code, name] of [["SR-1", "Rahim"], ["SR-2", "Karim"], ["SR-3", "Selim"], ["SR-4", "Jamal"]]) {
    emp[code] = (await db.employee.create({ data: { officeId, employeeCode: code, name, designation: "SR", joiningDate: new Date("2024-01-01") } })).id;
    await db.salesTerritoryEmployee.create({ data: { nodeId, employeeId: emp[code] } });
  }
  configId = (
    await createAttendanceConfig(adminActor, {
      businessUnitId: bu,
      inTime: "09:00",
      lateGraceMin: 10,
      outTime: "18:00",
      halfDayAfter: "11:00",
      absentAfter: "13:00",
      minWorkHours: "8",
      firstVisitWithinMin: "60",
      autoCheckOut: "OUT_TIME",
    })
  ).id;
});

const visit = (employeeId: string, kind: "CHECK_IN" | "VISIT" | "CHECK_OUT", time: string, extra: { outOfArea?: boolean; date?: string } = {}) =>
  testPrisma().rtmVisit.create({ data: { businessUnitId: bu, employeeId, kind, visitedAt: at(time, extra.date), latitude: 23.81, longitude: 90.41, outOfArea: extra.outOfArea ?? false, createdBy: "test" } });
const report = async (date = DAY) => new Map((await attendanceDayWise(adminActor, { date })).rows.map((r) => [r.code, r]));

describe("RTM › Employee Tracking › Attendance (Day Wise)", () => {
  it("judges each sales person's day by the SR Attendance Config", async () => {
    // SR-1: late, out of area, first visit too late, never checked out → auto check-out at Out Time.
    await visit(emp["SR-1"], "CHECK_IN", "09:25", { outOfArea: true });
    await visit(emp["SR-1"], "VISIT", "10:40");
    // SR-3: on time but left early and worked short.
    await visit(emp["SR-3"], "CHECK_IN", "09:05");
    await visit(emp["SR-3"], "VISIT", "09:30");
    await visit(emp["SR-3"], "CHECK_OUT", "16:00");
    // SR-4: on approved leave; SR-2: nothing.
    await testPrisma().leaveApplication.create({ data: { employeeId: emp["SR-4"], leaveType: "Casual", fromDate: new Date(`${DAY}T00:00:00Z`), toDate: new Date(`${DAY}T00:00:00Z`), days: 1, reason: "Family", status: "Approved" } });

    const { counts } = await attendanceDayWise(adminActor, { date: DAY });
    expect(counts).toMatchObject({ PRESENT: 1, LATE: 1, ABSENT: 1, LEAVE: 1, OFF_DAY: 0 });
    const rows = await report();
    expect(rows.get("SR-1")).toMatchObject({ status: "LATE", checkIn: "09:25", checkOut: "18:00", lateMin: 25, visits: 1 });
    expect(rows.get("SR-1")!.flags).toEqual(["OUT_OF_AREA", "AUTO_CHECK_OUT", "LATE_FIRST_VISIT"]);
    expect(rows.get("SR-3")).toMatchObject({ status: "PRESENT", checkOut: "16:00", workMin: 415, flags: ["EARLY_LEAVE", "SHORT_HOURS"] });
    expect(rows.get("SR-2")).toMatchObject({ status: "ABSENT", checkIn: null });
    expect(rows.get("SR-4")).toMatchObject({ status: "LEAVE" });
  });

  it("calls a day Half Day or Absent by the check-in time", async () => {
    await visit(emp["SR-1"], "CHECK_IN", "11:30");
    await visit(emp["SR-2"], "CHECK_IN", "13:15");
    const rows = await report();
    expect(rows.get("SR-1")!.status).toBe("HALF_DAY");
    expect(rows.get("SR-2")!.status).toBe("ABSENT");
  });

  it("shows the weekly holiday, the unit's calendar and the SR's own calendar as Off Day", async () => {
    await visit(emp["SR-1"], "CHECK_IN", "09:00", { date: FRIDAY });
    let rows = await report(FRIDAY);
    expect(rows.get("SR-2")!.status).toBe("OFF_DAY");
    expect(rows.get("SR-1")).toMatchObject({ status: "PRESENT", flags: expect.arrayContaining(["WORKED_ON_OFF_DAY"]) });

    // The unit's Calendar Setup makes the Friday a working day…
    await testPrisma().rtmCalendarDay.create({ data: { businessUnitId: bu, day: new Date(`${FRIDAY}T00:00:00Z`), isOffDay: false, createdBy: "test" } });
    // …but SR-3's own calendar gives them a holiday.
    await testPrisma().rtmSrCalendarDay.create({ data: { businessUnitId: bu, employeeId: emp["SR-3"], day: new Date(`${FRIDAY}T00:00:00Z`), dayType: "HOLIDAY" } });
    rows = await report(FRIDAY);
    expect(rows.get("SR-2")!.status).toBe("ABSENT");
    expect(rows.get("SR-3")!.status).toBe("OFF_DAY");
  });

  it("counts a manual entry once someone else approves it", async () => {
    const entry = await saveManualAttendance(adminActor, { employeeId: emp["SR-2"], date: DAY, checkIn: "09:05", checkOut: "18:10", reason: "No GPS at the market" });
    expect(entry.status).toBe("PENDING");
    expect((await report()).get("SR-2")).toMatchObject({ status: "ABSENT", flags: ["MANUAL_PENDING"] });

    await expect(decideManualAttendance(adminActor, entry.id, "approve", {})).rejects.toThrow(/Someone else/);
    await expect(decideManualAttendance(approver, entry.id, "reject", {})).rejects.toThrow(/reason for rejecting/);
    await decideManualAttendance(approver, entry.id, "approve", {});
    expect((await report()).get("SR-2")).toMatchObject({ status: "PRESENT", checkIn: "09:05", checkOut: "18:10", flags: ["MANUAL", "NO_VISIT"] });

    await expect(saveManualAttendance(adminActor, { employeeId: emp["SR-2"], date: DAY, checkIn: "09:00", reason: "Again" })).rejects.toThrow(/already has an approved/);
    await expect(deleteManualAttendance(adminActor, entry.id)).rejects.toThrow(/cannot be removed/);
  });

  it("replaces a rejected entry, and follows the config's manual rules", async () => {
    await expect(saveManualAttendance(adminActor, { employeeId: emp["SR-2"], date: DAY, reason: "No time" })).rejects.toThrow(/Check In or Check Out/);
    await expect(saveManualAttendance(adminActor, { employeeId: emp["SR-2"], date: DAY, checkIn: "18:00", checkOut: "09:00", reason: "Wrong" })).rejects.toThrow(/after Check In/);
    await expect(saveManualAttendance(adminActor, { employeeId: emp["SR-2"], date: "2999-01-01", checkIn: "09:00", reason: "Future" })).rejects.toThrow(/not come yet/);

    const first = await saveManualAttendance(adminActor, { employeeId: emp["SR-2"], date: DAY, checkIn: "09:00", reason: "Phone off" });
    await decideManualAttendance(approver, first.id, "reject", { note: "No proof" });
    const again = await saveManualAttendance(adminActor, { employeeId: emp["SR-2"], date: DAY, checkIn: "09:02", reason: "Phone off, TSM saw me" });
    expect(again).toMatchObject({ id: first.id, status: "PENDING", checkIn: "09:02", decisionNote: null });
    await deleteManualAttendance(adminActor, again.id);

    // No approval needed: counts at once. Not allowed: refused.
    await updateAttendanceConfig(adminActor, configId, { inTime: "09:00", outTime: "18:00", manualAllowed: true, manualNeedsApproval: false });
    expect((await saveManualAttendance(adminActor, { employeeId: emp["SR-1"], date: DAY, checkIn: "09:00", reason: "GPS fault" })).status).toBe("APPROVED");
    await updateAttendanceConfig(adminActor, configId, { inTime: "09:00", outTime: "18:00", manualAllowed: false });
    await expect(saveManualAttendance(adminActor, { employeeId: emp["SR-3"], date: DAY, checkIn: "09:00", reason: "GPS fault" })).rejects.toThrow(/does not allow manual entry/);
  });

  it("refuses a day that has not come yet", async () => {
    await expect(attendanceDayWise(adminActor, { date: "2999-01-01" })).rejects.toThrow(/not come yet/);
  });
});

describe("judgeDay", () => {
  const none = { checkIn: null, checkOut: null, firstVisit: null, lastActivity: null, visits: 0, outOfArea: false };
  const config = { inTime: "09:00", lateGraceMin: 0, outTime: "18:00", earlyLeaveGraceMin: 0, halfDayAfter: null, absentAfter: "12:00", minWorkHours: null, firstVisitWithinMin: null, autoCheckOut: "LAST_ACTIVITY" } as unknown as AttendanceConfigRow;
  const base = { date: DAY, today: DAY, workStartTime: "09:30", off: null, manual: null } as const;

  it("is Not In Yet today until Absent After, Absent after it", () => {
    expect(judgeDay({ ...base, nowTime: "10:00", config, events: none }).status).toBe("NOT_IN_YET");
    expect(judgeDay({ ...base, nowTime: "12:30", config, events: none }).status).toBe("ABSENT");
  });

  it("uses only the Work start time without a config", () => {
    const events = { ...none, checkIn: at("09:40") };
    expect(judgeDay({ ...base, nowTime: "20:00", config: null, events })).toMatchObject({ status: "LATE", lateMin: 10, flags: [] });
  });

  it("auto checks out at the last activity", () => {
    const events = { ...none, checkIn: at("09:00"), firstVisit: at("09:30"), lastActivity: at("17:20"), visits: 3 };
    expect(judgeDay({ ...base, nowTime: "19:00", config, events })).toMatchObject({ status: "PRESENT", checkOut: "17:20", workMin: 500, flags: ["AUTO_CHECK_OUT"] });
  });
});
