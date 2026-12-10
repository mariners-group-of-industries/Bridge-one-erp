import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: testPrisma };
});
vi.mock("@/lib/auth/actor", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/auth/actor")>(),
  requireActor: vi.fn(),
}));

import { createBusinessUnit } from "@/features/configuration/business-config/company-profile/server/business-unit.service";
import { saveCompany } from "@/features/configuration/business-config/company-profile/server/company.service";
import { createOffice } from "@/features/configuration/business-config/company-profile/server/office.service";
import { createNode } from "@/features/configuration/sales-config/territory/server/territory.service";
import { getCalendar, getCalendarRange, getWeeklyRoutes, listCalendars, reviewTourPlanMonth, saveCalendar, saveTourPlanMonth, saveWeeklyRoutes, tourPlanMonthList, tourPlanTsms } from "@/features/rtm/server/field.service";
import { GET as calendarOptions } from "@/app/api/rtm/sr-calendar-setup/options/route";
import { requireActor } from "@/lib/auth/actor";
import { calendarAreaScope, calendarTerritoryFilters } from "@/features/rtm/server/calendar-territory.service";
import { checkApiAccess } from "@/lib/permissions/api-rules";
import { grantsFromList, permissionKey } from "@/lib/permissions/registry";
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
const employee = (code: string, designation: string, isActive = true) =>
  testPrisma().employee.create({ data: { officeId, employeeCode: code, name: `SR ${code}`, designation, isActive, joiningDate: new Date("2024-01-01") } });
/** Saves the whole month, as SR Calendar Create does. */
const create = async (employeeId: string, month = "2026-12") =>
  saveCalendar(adminActor, { employeeId, month, days: (await getCalendar(adminActor, employeeId, month)).map((d) => ({ day: d.day, dayType: d.dayType })) });

describe("SR Calendar Setup list", () => {
  it("keeps a signed-in SR inside their assigned base point in options, lists and calendar details", async () => {
    const territory = await node(await node(await node("", "Bangladesh"), "Dhaka"), "Gazipur");
    const own = await node(territory, "Tongi");
    const other = await node(territory, "Uttara");
    const ownRoute = await node(own, "Tongi Bazar");
    const otherRoute = await node(other, "Uttara Bazar");
    const sr = await employee("401", "Sales Representative");
    const colleague = await employee("402", "Sales Representative");
    const outsider = await employee("403", "Sales Representative");
    const prisma = testPrisma();
    const user = await prisma.user.create({ data: { name: sr.name, phone: "01700000401", passwordHash: "x", erpAccess: true } });
    await prisma.employee.update({ where: { id: sr.id }, data: { userId: user.id } });
    await prisma.salesTerritoryEmployee.createMany({ data: [
      { nodeId: ownRoute, employeeId: sr.id },
      { nodeId: own, employeeId: colleague.id },
      { nodeId: other, employeeId: outsider.id },
    ] });
    await create(colleague.id);
    await create(outsider.id);
    const actor = { ...adminActor, id: user.id, isMaster: false, via: "session" as const };
    vi.mocked(requireActor).mockResolvedValueOnce(actor);
    const response = await calendarOptions(new Request(`http://localhost/api/rtm/sr-calendar-setup/options?officeId=${officeId}`), undefined);
    expect(response.status).toBe(200);
    const { data: filters } = await response.json() as { data: Awaited<ReturnType<typeof import("@/features/rtm/server/calendar-territory.service").calendarTerritoryFilters>> };
    expect(filters.basePoints.map((n) => n.id)).toEqual([own]);
    expect(filters.routes.map((n) => n.id)).toEqual([ownRoute]);
    expect(filters.layers.flatMap((layer) => layer.nodes.map((n) => n.id))).toEqual([own, ownRoute]);
    expect((await listCalendars(actor, {})).map((row) => row.employeeId)).toEqual([colleague.id]);
    expect(await listCalendars(actor, { nodeId: other })).toEqual([]);
    expect(await listCalendars(actor, { nodeId: territory })).toEqual([]);
    await expect(getCalendar(actor, outsider.id, "2026-12")).rejects.toMatchObject({ status: 403 });
    await expect(getWeeklyRoutes(actor, outsider.id)).rejects.toMatchObject({ status: 403 });
    await expect(saveCalendar(actor, { employeeId: colleague.id, days: [
      { day: "2026-12-08", dayType: "WORKING", routeNodeId: otherRoute },
    ] }, "edit")).rejects.toMatchObject({ status: 403 });
    await expect(saveCalendar(actor, { employeeId: colleague.id, days: [
      { day: "2026-12-08", dayType: "WORKING", routeNodeId: ownRoute },
    ] }, "create")).rejects.toThrow(/already have a calendar/);
  });

  it("gives an SR placed above the Base Point layer every Base Point under their place, and nothing else", async () => {
    const division = await node(await node("", "Bangladesh"), "Dhaka");
    const gazipur = await node(division, "Gazipur");
    const savar = await node(division, "Savar");
    const tongi = await node(gazipur, "Tongi");
    const uttara = await node(gazipur, "Uttara");
    const hemayetpur = await node(savar, "Hemayetpur");
    const tongiRoute = await node(tongi, "Tongi Bazar");
    const sr = await employee("501", "SR");
    const colleague = await employee("502", "Sales Representative");
    const outsider = await employee("503", "Sales Representative");
    const prisma = testPrisma();
    const user = await prisma.user.create({ data: { name: sr.name, phone: "01700000501", passwordHash: "x", erpAccess: true } });
    await prisma.employee.update({ where: { id: sr.id }, data: { userId: user.id } });
    await prisma.salesTerritoryEmployee.createMany({ data: [
      { nodeId: gazipur, employeeId: sr.id },
      { nodeId: uttara, employeeId: colleague.id },
      { nodeId: hemayetpur, employeeId: outsider.id },
    ] });
    await create(colleague.id);
    await create(outsider.id);
    const actor = { ...adminActor, id: user.id, isMaster: false, via: "session" as const };
    const allowed = await calendarAreaScope(actor);
    expect([...allowed!].sort()).toEqual([tongi, uttara, tongiRoute].sort());
    const filters = await calendarTerritoryFilters(actor);
    expect(filters.basePoints.map((n) => n.id).sort()).toEqual([tongi, uttara].sort());
    expect((await listCalendars(actor, {})).map((row) => row.employeeId)).toEqual([colleague.id]);
    expect(await listCalendars(actor, { nodeId: hemayetpur })).toEqual([]);
    await expect(getCalendar(actor, outsider.id, "2026-12")).rejects.toMatchObject({ status: 403 });
  });

  it("requires Create for POST and Edit for PUT even with write access to other RTM pages", () => {
    const path = "/rtm/sr-calendar-setup";
    const url = "/api" + path;
    const view = permissionKey(path, "view");
    const viewer = grantsFromList([view, permissionKey("/rtm/tour-plan-setup", "create")]);
    expect(checkApiAccess(viewer, "GET", url + "/list").allowed).toBe(true);
    expect(checkApiAccess(viewer, "GET", url + "/options").allowed).toBe(true);
    expect(checkApiAccess(viewer, "POST", url).allowed).toBe(false);
    expect(checkApiAccess(viewer, "PUT", url).allowed).toBe(false);
    const creator = grantsFromList([view, permissionKey(path, "create")]);
    const editor = grantsFromList([view, permissionKey(path, "edit")]);
    expect(checkApiAccess(creator, "POST", url).allowed).toBe(true);
    expect(checkApiAccess(creator, "PUT", url).allowed).toBe(false);
    expect(checkApiAccess(editor, "POST", url).allowed).toBe(false);
    expect(checkApiAccess(editor, "PUT", url).allowed).toBe(true);
  });

  it("lists SRs with a calendar, with position and territory, filtered by base point, employee and status", async () => {
    // National › Dhaka (division) › Gazipur (territory) › Tongi (base point); › Savar (territory) › Hemayetpur (base point)
    const dhaka = await node(await node("", "Bangladesh"), "Dhaka");
    const tongi = await node(await node(dhaka, "Gazipur"), "Tongi");
    const hemayetpur = await node(await node(dhaka, "Savar"), "Hemayetpur");
    const a = await employee("101", "Sales Representative");
    const b = await employee("102", "Senior SR");
    const gone = await employee("103", "Sales Representative", false);
    const none = await employee("104", "Sales Representative");
    const place = (nodeId: string, employeeId: string) => testPrisma().salesTerritoryEmployee.create({ data: { nodeId, employeeId } });
    await place(tongi, a.id);
    await place(hemayetpur, b.id);
    await place(hemayetpur, none.id);
    await create(a.id);
    await create(b.id);
    await testPrisma().rtmSrCalendarDay.create({ data: { businessUnitId: unitId, employeeId: gone.id, day: new Date("2026-12-01"), dayType: "WORKING" } });

    const names = async (f: Record<string, string>) => (await listCalendars(adminActor, f)).map((r) => r.name);
    const all = await listCalendars(adminActor, { status: "ACTIVE" });
    expect(all.map((r) => r.name)).toEqual(["SR 101", "SR 102"]); // 104 has no calendar, 103 is inactive
    expect(all[0]).toMatchObject({ position: "Sales Representative", territory: "Gazipur", status: "ACTIVE", from: "2026-12-01", to: "2026-12-31" });
    expect(all[1]).toMatchObject({ position: "Senior SR", territory: "Savar" });

    expect(await names({ status: "ACTIVE", basePointId: tongi })).toEqual(["SR 101"]);
    expect(await names({ status: "ACTIVE", employeeId: b.id })).toEqual(["SR 102"]);
    expect(await names({ status: "INACTIVE" })).toEqual(["SR 103"]);
    expect(await names({ status: "" })).toEqual(["SR 101", "SR 102", "SR 103"]);
  });

  it("saves a route for each day and refuses a route of another business unit", async () => {
    const point = await node(await node(await node(await node("", "Bangladesh"), "Dhaka"), "Gazipur"), "Tongi");
    const route = await node(point, "Tongi Bazar");
    const sr = await employee("201", "Sales Representative");
    const days = await getCalendar(adminActor, sr.id, "2026-12");
    await saveCalendar(adminActor, { employeeId: sr.id, month: "2026-12", days: days.map((d) => ({ day: d.day, dayType: d.dayType, routeNodeId: d.weekday === "SATURDAY" ? route : undefined })) });

    const saved = await getCalendar(adminActor, sr.id, "2026-12");
    const saturdays = saved.filter((d) => d.weekday === "SATURDAY");
    expect(saturdays.every((d) => d.routeNodeId === route && d.routeName === "Tongi Bazar")).toBe(true);
    expect(saved.filter((d) => d.weekday !== "SATURDAY").every((d) => d.routeNodeId === "" && d.routeName === null)).toBe(true);

    // Edit opens on the Base Point of the saved routes, though the SR is not assigned in Sales Setup.
    expect(saved[0].basePointId).toBe(point);
    // The list places the SR by those routes too: under the base point and its territory.
    expect((await listCalendars(adminActor, { status: "ACTIVE", basePointId: point })).map((r) => [r.name, r.territory])).toEqual([["SR 201", "Gazipur"]]);

    // A weekend, holiday or leave day keeps no route.
    await saveCalendar(adminActor, { employeeId: sr.id, month: "2026-12", days: [{ day: "2026-12-05", dayType: "HOLIDAY", routeNodeId: route }] });
    expect((await getCalendar(adminActor, sr.id, "2026-12")).find((d) => d.day === "2026-12-05")).toMatchObject({ dayType: "HOLIDAY", routeNodeId: "" });

    const otherUnit = (await createBusinessUnit(adminActor, { ...businessUnitInput, name: "Other Unit" })).id;
    const foreign = (await createNode(adminActor, { businessUnitId: otherUnit, parentId: "", name: "Elsewhere" })).id;
    await expect(saveCalendar(adminActor, { employeeId: sr.id, month: "2026-12", days: [{ day: "2026-12-05", dayType: "WORKING", routeNodeId: foreign }] })).rejects.toThrow(/business unit/);
  });

  it("lists by any area: national, division, territory or base point", async () => {
    const national = await node("", "Bangladesh");
    const dhaka = await node(national, "Dhaka");
    const ctg = await node(national, "Chattogram");
    const tongi = await node(await node(dhaka, "Gazipur"), "Tongi");
    const patiya = await node(await node(ctg, "Patiya T"), "Patiya");
    const a = await employee("301", "Sales Representative");
    const b = await employee("302", "Sales Representative");
    await testPrisma().salesTerritoryEmployee.create({ data: { nodeId: tongi, employeeId: a.id } });
    await testPrisma().salesTerritoryEmployee.create({ data: { nodeId: patiya, employeeId: b.id } });
    await create(a.id);
    await create(b.id);
    const names = async (nodeId: string) => (await listCalendars(adminActor, { status: "ACTIVE", nodeId })).map((r) => r.name);
    expect(await names(national)).toEqual(["SR 301", "SR 302"]);
    expect(await names(dhaka)).toEqual(["SR 301"]);
    expect(await names(ctg)).toEqual(["SR 302"]);
  });

  it("From – To: every date in the range, saved with its category and route", async () => {
    const point = await node(await node(await node(await node("", "Bangladesh"), "Dhaka"), "Gazipur"), "Tongi");
    const route = await node(point, "Tongi Bazar");
    const sr = await employee("401", "Sales Representative");
    const days = await getCalendarRange(adminActor, sr.id, "2026-12-28", "2027-01-03");
    expect(days.map((d) => d.day)).toEqual(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
    await saveCalendar(adminActor, { employeeId: sr.id, days: days.map((d) => ({ day: d.day, dayType: d.day === "2027-01-01" ? "HOLIDAY" : d.dayType, routeNodeId: route })) });
    const saved = await getCalendarRange(adminActor, sr.id, "2026-12-28", "2027-01-03");
    expect(saved.find((d) => d.day === "2027-01-01")).toMatchObject({ dayType: "HOLIDAY", routeNodeId: "" });
    expect(saved.filter((d) => d.dayType === "WORKING").every((d) => d.routeNodeId === route)).toBe(true);
    await expect(getCalendarRange(adminActor, sr.id, "2027-01-03", "2026-12-28")).rejects.toThrow(/on or after/);
    await expect(getCalendarRange(adminActor, sr.id, "2026-01-01", "2027-06-01")).rejects.toThrow(/at most/);
  });

  it("Is Repeated: the weekday routes come back every 7 days for a year; holiday and leave stay", async () => {
    const point = await node(await node(await node(await node("", "Bangladesh"), "Dhaka"), "Gazipur"), "Tongi");
    const sat = await node(point, "Saturday Route");
    const sun = await node(point, "Sunday Route");
    const sr = await employee("501", "Sales Representative");
    // 2026-12-10 is a Thursday; a leave already marked on Saturday 2026-12-19.
    await testPrisma().rtmSrCalendarDay.create({ data: { businessUnitId: unitId, employeeId: sr.id, day: new Date("2026-12-19"), dayType: "LEAVE" } });
    const routes = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"].map((weekday) => ({ weekday, routeNodeId: weekday === "SATURDAY" ? sat : weekday === "SUNDAY" ? sun : undefined }));
    const result = await saveWeeklyRoutes(adminActor, { employeeId: sr.id, routes }, "2026-12-10");
    expect(result).toMatchObject({ from: "2026-12-10", to: "2027-12-09", kept: 1 });

    const dec = await getCalendarRange(adminActor, sr.id, "2026-12-10", "2026-12-31");
    expect(dec.filter((d) => d.weekday === "SATURDAY").map((d) => [d.day, d.dayType, d.routeNodeId])).toEqual([
      ["2026-12-12", "WORKING", sat],
      ["2026-12-19", "LEAVE", ""],
      ["2026-12-26", "WORKING", sat],
    ]);
    expect(dec.filter((d) => d.weekday === "SUNDAY").every((d) => d.routeNodeId === sun)).toBe(true);
    // A year on, still the same.
    expect((await getCalendarRange(adminActor, sr.id, "2027-12-04", "2027-12-04"))[0]).toMatchObject({ weekday: "SATURDAY", routeNodeId: sat });
    // Edit (Is Repeated) shows the pattern back, Sunday first.
    const week = await getWeeklyRoutes(adminActor, sr.id, "2026-12-10");
    expect(week.map((w) => [w.index, w.weekday, w.routeNodeId])).toEqual([
      [1, "SUNDAY", sun],
      [2, "MONDAY", ""],
      [3, "TUESDAY", ""],
      [4, "WEDNESDAY", ""],
      [5, "THURSDAY", ""],
      [6, "FRIDAY", ""],
      [7, "SATURDAY", sat],
    ]);
    expect(week[0].basePointId).toBe(point);
  });

  it("Tour Plan Setup lists every active employee, TSMs first", async () => {
    const gazipur = await node(await node(await node("", "Bangladesh"), "Dhaka"), "Gazipur");
    await employee("301", "Sales Representative");
    await employee("302", "Base Sales Manager");
    await employee("303", "Accountant");
    await employee("304", "TSM");
    await employee("305", "Driver", false);
    const placed = await employee("306", "Area Manager");
    await testPrisma().salesTerritoryEmployee.create({ data: { nodeId: gazipur, employeeId: placed.id } });

    const list = await tourPlanTsms(adminActor);
    // TSMs (by designation or placed on a Territory) first, then everyone else; the inactive 305 is left out.
    expect(list.map((e) => e.code)).toEqual(["304", "306", "301", "302", "303"]);
    expect(list.find((e) => e.code === "306")).toMatchObject({ territories: ["Gazipur"] });
  });

  it("is empty before any calendar is created", async () => {
    expect(await listCalendars(adminActor, {})).toEqual([]);
  });
});

describe("Tour Plan Setup list", () => {
  it("lists the month's tour plans by employee and approves a month at once", async () => {
    const tsm = await employee("301", "TSM");
    const days = [
      { date: "2026-12-01", activity: "Market visit", priority: "HIGH", startTime: "09:00", endTime: "17:00" },
      { date: "2026-12-02", activity: "Outlet visit", startTime: "09:00", endTime: "17:00" },
    ];
    expect(await tourPlanMonthList(adminActor, { year: "2026", month: "12" })).toEqual([]);
    await saveTourPlanMonth(adminActor, { employeeId: tsm.id, year: 2026, month: 12, days });
    expect(await tourPlanMonthList(adminActor, { year: "2026", month: "12" })).toMatchObject([{ employeeId: tsm.id, name: "SR 301", days: 2, pending: 2, approved: 0, status: "PENDING" }]);
    expect(await tourPlanMonthList(adminActor, { year: "2026", month: "11" })).toEqual([]);

    expect(await reviewTourPlanMonth(adminActor, { employeeId: tsm.id, year: 2026, month: 12 }, "approve")).toEqual({ count: 2 });
    expect((await tourPlanMonthList(adminActor, { year: "2026", month: "12" }))[0]).toMatchObject({ pending: 0, approved: 2, status: "APPROVED" });
    await expect(reviewTourPlanMonth(adminActor, { employeeId: tsm.id, year: 2026, month: 12 }, "approve")).rejects.toThrow(/waiting for approval/);
  });
});
