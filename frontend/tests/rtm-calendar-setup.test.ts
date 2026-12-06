import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: () => testPrisma() };
});

import { calendarDays, listCalendars, monthDays, removeCalendar, saveCalendar } from "@/features/rtm/server/calendar-setup.service";
import { adminActor, businessUnitInput, companyInput } from "./helpers/fixtures";
import { resetTestDb, startTestDb, stopTestDb, testPrisma } from "./helpers/test-db";

let bu: string;

beforeAll(startTestDb);
afterAll(stopTestDb);

beforeEach(async () => {
  await resetTestDb();
  const db = testPrisma();
  const companyId = (await db.company.create({ data: companyInput })).id;
  bu = (await db.businessUnit.create({ data: { ...businessUnitInput, companyId } })).id;
});

const month = (m: string, off: string[] = []) => monthDays(m).map((day) => ({ day, isOffDay: off.includes(day) }));

describe("RTM Configuration › Calendar Setup", () => {
  it("lists every day of a month with its weekday, Working Day until saved", async () => {
    const sheet = await calendarDays(adminActor, { businessUnitId: bu, month: "2026-12" });
    expect(sheet.saved).toBe(false);
    expect(sheet.days).toHaveLength(31);
    expect(sheet.days[0]).toEqual({ day: "2026-12-01", weekday: "Tuesday", isOffDay: false });
    expect(sheet.days.every((d) => !d.isOffDay)).toBe(true);
    expect((await calendarDays(adminActor, { businessUnitId: bu, month: "2028-02" })).days).toHaveLength(29);
  });

  it("saves a month, lists it with working and off day counts, and edits it", async () => {
    await saveCalendar(adminActor, { businessUnitId: bu, month: "2026-12", days: month("2026-12", ["2026-12-04", "2026-12-11", "2026-12-16"]) });
    const sheet = await calendarDays(adminActor, { businessUnitId: bu, month: "2026-12" });
    expect(sheet.saved).toBe(true);
    expect(sheet.days.filter((d) => d.isOffDay).map((d) => d.day)).toEqual(["2026-12-04", "2026-12-11", "2026-12-16"]);

    let list = await listCalendars(adminActor, { businessUnitId: bu });
    expect(list.months).toEqual([expect.objectContaining({ month: "2026-12", workingDays: 28, offDays: 3, branch: businessUnitInput.name })]);

    await saveCalendar(adminActor, { businessUnitId: bu, month: "2026-12", days: month("2026-12", ["2026-12-25"]) });
    list = await listCalendars(adminActor, { businessUnitId: bu, year: "2026", month: "12" });
    expect(list.months[0]).toMatchObject({ workingDays: 30, offDays: 1 });
    expect(await testPrisma().rtmCalendarDay.count()).toBe(31);
  });

  it("filters by year and month, newest month first", async () => {
    await saveCalendar(adminActor, { businessUnitId: bu, month: "2026-11", days: month("2026-11") });
    await saveCalendar(adminActor, { businessUnitId: bu, month: "2026-12", days: month("2026-12") });
    await saveCalendar(adminActor, { businessUnitId: bu, month: "2027-01", days: month("2027-01") });
    expect((await listCalendars(adminActor, { businessUnitId: bu })).months.map((m) => m.month)).toEqual(["2027-01", "2026-12", "2026-11"]);
    expect((await listCalendars(adminActor, { businessUnitId: bu, year: "2026" })).months.map((m) => m.month)).toEqual(["2026-12", "2026-11"]);
    expect((await listCalendars(adminActor, { businessUnitId: bu, month: "1" })).months.map((m) => m.month)).toEqual(["2027-01"]);
  });

  it("requires the whole month, and removes a saved month", async () => {
    await expect(saveCalendar(adminActor, { businessUnitId: bu, month: "2026-12", days: month("2026-12").slice(1) })).rejects.toThrow(/every day/);
    await expect(saveCalendar(adminActor, { businessUnitId: bu, month: "2026-12", days: [...month("2026-12"), { day: "2027-01-01", isOffDay: false }] })).rejects.toThrow();
    await expect(saveCalendar(adminActor, { businessUnitId: bu, month: "", days: month("2026-12") })).rejects.toThrow();
    await expect(calendarDays(adminActor, { businessUnitId: bu, month: "2026-13" })).rejects.toThrow(/YYYY-MM/);

    await saveCalendar(adminActor, { businessUnitId: bu, month: "2026-12", days: month("2026-12") });
    await removeCalendar(adminActor, { businessUnitId: bu, month: "2026-12" });
    expect((await listCalendars(adminActor, { businessUnitId: bu })).months).toEqual([]);
    await expect(removeCalendar(adminActor, { businessUnitId: bu, month: "2026-12" })).rejects.toThrow();
  });
});
