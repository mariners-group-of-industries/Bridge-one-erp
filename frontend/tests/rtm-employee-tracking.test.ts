import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: () => testPrisma() };
});

import { myFieldDay, recordMyFieldVisit } from "@/features/rtm/server/field-day.service";
import { employeeLastActivity, employeeTracking, outletTracking } from "@/features/rtm/server/field.service";
import { markNoOrder } from "@/features/rtm/server/retail-order.service";
import type { Actor } from "@/lib/auth/actor";
import { adminActor, businessUnitInput, companyInput, officeInput } from "./helpers/fixtures";
import { resetTestDb, startTestDb, stopTestDb, testPrisma } from "./helpers/test-db";

let businessUnitId: string;
let sr: { id: string; actor: Actor };
let tsmId: string;
const node: Record<string, string> = {};
const outlet: Record<string, string> = {};

// Karim Store sits at this point; a check-in 100 m away is "near" it.
const KARIM = { latitude: 23.8103, longitude: 90.4125 };
const NEAR_KARIM = { latitude: 23.8112, longitude: 90.4125 };
const FAR = { latitude: 24.3636, longitude: 88.6241 };

beforeAll(startTestDb);
afterAll(stopTestDb);

beforeEach(async () => {
  await resetTestDb();
  const db = testPrisma();
  const companyId = (await db.company.create({ data: companyInput })).id;
  businessUnitId = (await db.businessUnit.create({ data: { ...businessUnitInput, companyId } })).id;
  const officeId = (await db.office.create({ data: { ...officeInput, businessUnitId } })).id;
  const distributorId = (await db.customer.create({ data: { businessUnitId, code: "D-001", name: "Rahman Distribution", customerType: "DISTRIBUTOR" } })).id;
  // Territory › Base Point › Market
  const layers: string[] = [];
  for (const [i, name] of ["Territory", "Base Point", "Market"].entries()) layers.push((await db.salesTerritoryLayer.create({ data: { businessUnitId, level: i + 1, code: name.slice(0, 3).toUpperCase(), name } })).id);
  let parentId: string | null = null;
  for (const [i, code] of ["Savar", "Hemayetpur", "Bazar"].entries()) node[code] = parentId = (await db.salesTerritoryNode.create({ data: { businessUnitId, layerId: layers[i], parentId, code, name: code } })).id;
  node.Tongi = (await db.salesTerritoryNode.create({ data: { businessUnitId, layerId: layers[2], parentId: node.Savar, code: "Tongi", name: "Tongi" } })).id;
  const shop = async (code: string, name: string, market: string, at?: { latitude: number; longitude: number }) => {
    const o = await db.rtmOutlet.create({ data: { businessUnitId, distributorId, code, name, approvalStatus: "APPROVED", createdBy: "test", ...(at ?? {}) } });
    await db.rtmOutletArea.create({ data: { outletId: o.id, nodeId: node[market], lineNo: 1 } });
    return (outlet[code] = o.id);
  };
  await shop("OUT-1", "Karim Store", "Bazar", KARIM);
  await shop("OUT-3", "Rahim Traders", "Bazar");
  await shop("OUT-4", "Selim Store", "Bazar");
  // Not approved yet: not an outlet to cover.
  await db.rtmOutlet.update({ where: { id: await shop("OUT-5", "New Shop", "Bazar") }, data: { approvalStatus: "PENDING" } });
  await shop("OUT-2", "Tongi Store", "Tongi");

  const user = await db.user.create({ data: { name: "Rahim", phone: "01700000091", passwordHash: "x", erpAccess: true } });
  const srId = (await db.employee.create({ data: { officeId, employeeCode: "SR-1", name: "Rahim", designation: "SR", joiningDate: new Date("2024-01-01"), userId: user.id } })).id;
  tsmId = (await db.employee.create({ data: { officeId, employeeCode: "TSM-1", name: "Kamal", designation: "TSM", joiningDate: new Date("2024-01-01") } })).id;
  await db.salesTerritoryEmployee.create({ data: { nodeId: node.Hemayetpur, employeeId: srId } });
  await db.salesTerritoryEmployee.create({ data: { nodeId: node.Savar, employeeId: tsmId } });
  sr = { id: srId, actor: { ...adminActor, id: user.id, name: "Rahim", via: "session" } };
});

describe("My Field Day", () => {
  it("records Check In, outlet visits in the rep's own area and Check Out, each with the phone's position", async () => {
    const day = await myFieldDay(sr.actor);
    expect(day).toMatchObject({ employee: { code: "SR-1" }, inSalesForce: true, checkIn: null, visits: [] });
    // Only the outlets of the rep's Base Point.
    expect(day.outlets.map((o) => o.code)).toEqual(["OUT-1", "OUT-3", "OUT-4"]);

    await expect(recordMyFieldVisit(sr.actor, { kind: "VISIT", outletId: outlet["OUT-1"], ...KARIM })).rejects.toThrow("Check in first");
    await expect(recordMyFieldVisit(sr.actor, { kind: "CHECK_IN" })).rejects.toThrow("Allow location access");
    await recordMyFieldVisit(sr.actor, { kind: "CHECK_IN", ...NEAR_KARIM });
    await expect(recordMyFieldVisit(sr.actor, { kind: "CHECK_IN", ...NEAR_KARIM })).rejects.toThrow("already checked in");
    await expect(recordMyFieldVisit(sr.actor, { kind: "VISIT", outletId: outlet["OUT-2"], ...KARIM })).rejects.toThrow("not in your area");
    await recordMyFieldVisit(sr.actor, { kind: "VISIT", outletId: outlet["OUT-1"], ...KARIM });
    const closed = await recordMyFieldVisit(sr.actor, { kind: "CHECK_OUT", ...FAR });
    expect(closed).toMatchObject({ checkIn: expect.any(String), checkOut: expect.any(String), visits: [{ outlet: "OUT-1 · Karim Store" }] });
    await expect(recordMyFieldVisit(sr.actor, { kind: "VISIT", outletId: outlet["OUT-1"], ...KARIM })).rejects.toThrow("already checked out");
  });

  it("is empty for a login with no employee, and an office user's No Order is not a visit", async () => {
    expect(await myFieldDay(adminActor)).toMatchObject({ employee: null, inSalesForce: false });
    const today = new Date().toISOString().slice(0, 10);
    await markNoOrder(adminActor, { outletId: outlet["OUT-1"], orderDate: today, srId: sr.id, ...KARIM });
    expect(await testPrisma().rtmVisit.count()).toBe(0);
  });

  it("logs the rep's own No Order from the field as a visit at that outlet", async () => {
    const today = new Date().toISOString().slice(0, 10);
    await markNoOrder(sr.actor, { outletId: outlet["OUT-1"], orderDate: today, srId: sr.id, reason: "Shop closed", ...KARIM });
    expect(await testPrisma().rtmVisit.findMany({ select: { kind: true, outletId: true, remarks: true } })).toEqual([{ kind: "VISIT", outletId: outlet["OUT-1"], remarks: "No Order: Shop closed" }]);
  });
});

describe("Employee Tracking", () => {
  it("lists each person's area, layer, supervisor and latest place (the outlet, or the outlet nearby)", async () => {
    await recordMyFieldVisit(sr.actor, { kind: "CHECK_IN", ...NEAR_KARIM });
    const rows = await employeeLastActivity(adminActor);
    const rahim = rows.find((r) => r.code === "SR-1")!;
    expect(rahim).toMatchObject({ area: "Hemayetpur", layer: "Base Point", supervisor: "Kamal", activeToday: true, lastActivity: "CHECK_IN", location: { place: "Near OUT-1 · Karim Store" } });
    expect(rows.find((r) => r.code === "TSM-1")).toMatchObject({ area: "Savar", layer: "Territory", supervisor: null, activeToday: false, lastActivityAt: null, location: null });

    await recordMyFieldVisit(sr.actor, { kind: "VISIT", outletId: outlet["OUT-1"], ...FAR });
    expect((await employeeLastActivity(adminActor, { srId: sr.id }))[0].location).toMatchObject({ place: "OUT-1 · Karim Store" });
    // The area filter keeps who covers it: a market lists its rep, a territory everyone in it.
    expect((await employeeLastActivity(adminActor, { nodeId: node.Bazar })).map((r) => r.code)).toEqual(["SR-1"]);
    expect((await employeeLastActivity(adminActor, { nodeId: node.Savar })).map((r) => r.code).sort()).toEqual(["SR-1", "TSM-1"]);
    expect(await employeeLastActivity(adminActor, { nodeId: node.Tongi })).toEqual([]);
  });

  it("shows the day's times on the Dhaka clock", async () => {
    await testPrisma().rtmVisit.create({ data: { businessUnitId, employeeId: sr.id, kind: "CHECK_IN", visitedAt: new Date("2026-12-02T20:30:00Z"), createdBy: "test" } });
    // 02:30 on 3 December in Dhaka (still 2 December in UTC).
    expect((await employeeTracking(adminActor, "2026-12-03")).summary[0]).toMatchObject({ checkIn: "02:30" });
    expect((await employeeTracking(adminActor, "2026-12-02")).summary).toHaveLength(0);
  });
});

describe("Outlet Tracking", () => {
  it("marks each outlet of the rep's area Order, No Order or Pending, and draws the GPS route", async () => {
    const db = testPrisma();
    const today = new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);
    await recordMyFieldVisit(sr.actor, { kind: "CHECK_IN", ...NEAR_KARIM });
    await recordMyFieldVisit(sr.actor, { kind: "VISIT", outletId: outlet["OUT-1"], ...KARIM });
    // An order taken in the office for the rep still counts; a No Order from the sheet too.
    const distributorId = (await db.customer.findFirstOrThrow({ where: { code: "D-001" } })).id;
    await db.rtmOrder.create({ data: { businessUnitId, number: "ORD-1", orderDate: new Date(`${today}T00:00:00Z`), outletId: outlet["OUT-3"], distributorId, srId: sr.id, subtotal: 1500, total: 1500, createdBy: "office" } });
    await markNoOrder(adminActor, { outletId: outlet["OUT-4"], orderDate: today, srId: sr.id, reason: "Shop closed" });

    const day = await outletTracking(adminActor, { date: today, srId: sr.id });
    const status = Object.fromEntries(day.outlets.map((o) => [o.code, o.status]));
    expect(status).toEqual({ "OUT-1": "NO_ORDER", "OUT-3": "ORDER", "OUT-4": "NO_ORDER" });
    expect(day.outlets.find((o) => o.code === "OUT-4")).toMatchObject({ noOrderReason: "Shop closed" });
    expect(day.outlets.find((o) => o.code === "OUT-3")).toMatchObject({ orderValue: 1500 });
    expect(day.counts).toEqual({ visited: 3, order: 1, noOrder: 2, pending: 0, total: 3 });
    expect(day.path).toHaveLength(2);
    expect(day.totalKm).toBeGreaterThan(0.05);
    expect(day.start).toMatchObject({ label: "Check-in" });
  });
});
