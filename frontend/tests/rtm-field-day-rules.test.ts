import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const stored = new Map<string, Uint8Array>();

vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: () => testPrisma() };
});
vi.mock("@/lib/storage/r2", () => ({ r2ConfigFromEnv: () => null, R2Storage: class {} }));
vi.mock("@/lib/storage", () => ({
  getStorage: () => ({
    put: async (key: string, data: Uint8Array) => void stored.set(key, data),
    get: async (key: string) => stored.get(key) ?? null,
    delete: async (key: string) => void stored.delete(key),
  }),
}));

import { createAttendanceConfig } from "@/features/rtm/server/attendance-config.service";
import { myFieldDay, recordMyFieldVisit, visitPhoto } from "@/features/rtm/server/field-day.service";
import type { Actor } from "@/lib/auth/actor";
import { adminActor, businessUnitInput, companyInput, officeInput } from "./helpers/fixtures";
import { resetTestDb, startTestDb, stopTestDb, testPrisma } from "./helpers/test-db";

let bu: string;
let sr: Actor;
let outletId: string;

// The outlet sits here; ~100 m north is near it, Rajshahi is far.
const SHOP = { latitude: 23.8103, longitude: 90.4125 };
const NEAR = { latitude: 23.8112, longitude: 90.4125 };
const FAR = { latitude: 24.3636, longitude: 88.6241 };
const JPEG = { type: "image/jpeg", size: 4, bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]) };

beforeAll(startTestDb);
afterAll(stopTestDb);

beforeEach(async () => {
  await resetTestDb();
  stored.clear();
  const db = testPrisma();
  const companyId = (await db.company.create({ data: companyInput })).id;
  bu = (await db.businessUnit.create({ data: { ...businessUnitInput, companyId } })).id;
  const officeId = (await db.office.create({ data: { ...officeInput, businessUnitId: bu } })).id;
  const distributorId = (await db.customer.create({ data: { businessUnitId: bu, code: "D-001", name: "Rahman Distribution", customerType: "DISTRIBUTOR" } })).id;
  const layerId = (await db.salesTerritoryLayer.create({ data: { businessUnitId: bu, level: 1, code: "MKT", name: "Market" } })).id;
  const nodeId = (await db.salesTerritoryNode.create({ data: { businessUnitId: bu, layerId, code: "Bazar", name: "Bazar" } })).id;
  outletId = (await db.rtmOutlet.create({ data: { businessUnitId: bu, distributorId, code: "OUT-1", name: "Karim Store", approvalStatus: "APPROVED", createdBy: "test", ...SHOP } })).id;
  await db.rtmOutletArea.create({ data: { outletId, nodeId, lineNo: 1 } });
  const user = await db.user.create({ data: { name: "Rahim", phone: "01700000092", passwordHash: "x", erpAccess: true } });
  const employeeId = (await db.employee.create({ data: { officeId, employeeCode: "SR-1", name: "Rahim", designation: "SR", joiningDate: new Date("2024-01-01"), userId: user.id } })).id;
  await db.salesTerritoryEmployee.create({ data: { nodeId, employeeId } });
  sr = { ...adminActor, id: user.id, name: "Rahim", via: "session" };
});

const config = (extra: Record<string, unknown>) => createAttendanceConfig(adminActor, { businessUnitId: bu, inTime: "09:00", outTime: "18:00", ...extra });
const visits = () => testPrisma().rtmVisit.findMany({ orderBy: { visitedAt: "asc" }, select: { kind: true, accuracyM: true, distanceM: true, outOfArea: true, photoKey: true } });

describe("My Field Day › SR Attendance Config rules", () => {
  it("works as before with no config, and keeps the accuracy sent", async () => {
    expect((await myFieldDay(sr)).rules).toBeNull();
    await recordMyFieldVisit(sr, { kind: "CHECK_IN", ...FAR, accuracy: "250.4" });
    expect(await visits()).toEqual([{ kind: "CHECK_IN", accuracyM: 250, distanceM: null, outOfArea: false, photoKey: null }]);
  });

  it("refuses a check-in / check-out whose GPS is not accurate enough", async () => {
    await config({ maxAccuracyM: "50" });
    expect((await myFieldDay(sr)).rules).toMatchObject({ maxAccuracyM: 50, checkInPlace: "ANYWHERE" });
    await expect(recordMyFieldVisit(sr, { kind: "CHECK_IN", ...NEAR })).rejects.toThrow(/did not report how accurate/);
    await expect(recordMyFieldVisit(sr, { kind: "CHECK_IN", ...NEAR, accuracy: 120 })).rejects.toThrow(/about 120 m; at most 50 m/);
    await recordMyFieldVisit(sr, { kind: "CHECK_IN", ...NEAR, accuracy: 20 });
    // A visit is not held to the limit.
    await recordMyFieldVisit(sr, { kind: "VISIT", outletId, ...SHOP, accuracy: 500 });
    await expect(recordMyFieldVisit(sr, { kind: "CHECK_OUT", ...NEAR, accuracy: 80 })).rejects.toThrow(/at most 50 m/);
  });

  it("blocks a check-in outside the radius of the nearest outlet", async () => {
    await config({ checkInPlace: "NEAR_OUTLET", radiusM: "200", outsideAction: "BLOCK" });
    await expect(recordMyFieldVisit(sr, { kind: "CHECK_IN", ...FAR })).rejects.toThrow(/m from the nearest outlet of your area; check in within 200 m/);
    await recordMyFieldVisit(sr, { kind: "CHECK_IN", ...NEAR });
    // Check-out keeps its distance but is never blocked.
    await recordMyFieldVisit(sr, { kind: "CHECK_OUT", ...FAR });
    const [checkIn, checkOut] = await visits();
    expect(checkIn).toMatchObject({ outOfArea: false, distanceM: expect.any(Number) });
    expect(checkIn.distanceM).toBeLessThan(200);
    expect(checkOut.distanceM).toBeGreaterThan(100_000);
    expect(checkOut.outOfArea).toBe(false);
  });

  it("marks a check-in outside a fixed point instead when the config only flags it", async () => {
    await config({ checkInPlace: "FIXED_POINT", latitude: String(SHOP.latitude), longitude: String(SHOP.longitude), radiusM: "200", outsideAction: "FLAG" });
    const day = await recordMyFieldVisit(sr, { kind: "CHECK_IN", ...FAR });
    expect(day.checkInProof).toMatchObject({ outOfArea: true, distanceM: expect.any(Number) });
    expect(day.checkInProof!.distanceM).toBeGreaterThan(100_000);
  });

  it("blocks a near-outlet check-in when no outlet of the area has a location", async () => {
    await testPrisma().rtmOutlet.update({ where: { id: outletId }, data: { latitude: null, longitude: null } });
    await config({ checkInPlace: "NEAR_OUTLET", radiusM: "200", outsideAction: "BLOCK" });
    await expect(recordMyFieldVisit(sr, { kind: "CHECK_IN", ...NEAR })).rejects.toThrow(/No outlet of your area has a location/);
  });

  it("asks for a selfie, checks it is a picture, and keeps it for Employee Tracking", async () => {
    await config({ selfieOnCheckIn: true });
    await expect(recordMyFieldVisit(sr, { kind: "CHECK_IN", ...NEAR })).rejects.toThrow(/Take a selfie to check in/);
    await expect(recordMyFieldVisit(sr, { kind: "CHECK_IN", ...NEAR }, { type: "image/jpeg", size: 3, bytes: new Uint8Array([1, 2, 3]) })).rejects.toThrow(/JPEG, PNG or WebP/);
    expect(stored.size).toBe(0);
    await recordMyFieldVisit(sr, { kind: "CHECK_IN", ...NEAR }, JPEG);
    // No selfie asked at check-out.
    await recordMyFieldVisit(sr, { kind: "CHECK_OUT", ...NEAR });
    const [checkIn, checkOut] = await testPrisma().rtmVisit.findMany({ orderBy: { visitedAt: "asc" }, select: { id: true, photoKey: true } });
    expect(checkIn.photoKey).toMatch(/^rtm-visits\//);
    expect(checkOut.photoKey).toBeNull();
    expect(await visitPhoto(checkIn.id, [bu])).toMatchObject({ mimeType: "image/jpeg" });
    // Not for someone outside the unit.
    expect(await visitPhoto(checkIn.id, [])).toBeNull();
  });
});
