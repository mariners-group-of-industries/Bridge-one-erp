import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEMO_LOGINS } from "@/lib/demo";
import { withDemoGuard } from "@/lib/prisma/demo-guard";
import { resetTestDb, startTestDb, stopTestDb, testPrisma } from "./helpers/test-db";

const DEMO_PHONE = DEMO_LOGINS[0].phone;
let demoId: string;
let otherId: string;

beforeAll(async () => {
  await startTestDb();
});
afterAll(async () => {
  await stopTestDb();
});
beforeEach(async () => {
  await resetTestDb();
  demoId = (await testPrisma().user.create({ data: { name: "Demo", phone: DEMO_PHONE, passwordHash: "hash-0", erpAccess: true, isMaster: true } })).id;
  otherId = (await testPrisma().user.create({ data: { name: "Visitor-made", phone: "01800000000", passwordHash: "hash-0", erpAccess: true } })).id;
});

describe("demo site guard on the shared demo login", () => {
  const forbidden = { status: 403, code: "FORBIDDEN" };

  it("refuses password, phone, access and status changes", async () => {
    const db = withDemoGuard(testPrisma());
    await expect(db.user.update({ where: { id: demoId }, data: { passwordHash: "hash-1" } })).rejects.toMatchObject(forbidden);
    await expect(db.user.update({ where: { id: demoId }, data: { phone: "01999999999" } })).rejects.toMatchObject(forbidden);
    await expect(db.user.update({ where: { id: demoId }, data: { isActive: false, erpAccess: false, status: "INACTIVE" } })).rejects.toMatchObject(forbidden);
    await expect(db.user.updateMany({ where: { phone: DEMO_PHONE }, data: { isMaster: false } })).rejects.toMatchObject(forbidden);
    await expect(db.$transaction((tx) => tx.user.update({ where: { id: demoId }, data: { passwordHash: { set: "hash-2" } } }))).rejects.toMatchObject(forbidden);
    expect(await testPrisma().user.findUnique({ where: { id: demoId }, select: { phone: true, passwordHash: true, isActive: true, isMaster: true } }))
      .toEqual({ phone: DEMO_PHONE, passwordHash: "hash-0", isActive: true, isMaster: true });
  });

  it("refuses deleting it", async () => {
    const db = withDemoGuard(testPrisma());
    await expect(db.user.delete({ where: { id: demoId } })).rejects.toMatchObject(forbidden);
    await expect(db.user.deleteMany({})).rejects.toMatchObject(forbidden);
    expect(await testPrisma().user.count()).toBe(2);
  });

  it("allows harmless edits: name, last login, and an unchanged phone sent back by the profile form", async () => {
    const db = withDemoGuard(testPrisma());
    await db.user.update({ where: { id: demoId }, data: { name: "Renamed", phone: DEMO_PHONE, lastLoginAt: new Date() } });
    expect((await testPrisma().user.findUnique({ where: { id: demoId } }))?.name).toBe("Renamed");
  });

  it("leaves other users fully editable", async () => {
    const db = withDemoGuard(testPrisma());
    await db.user.update({ where: { id: otherId }, data: { passwordHash: "hash-9", isActive: false } });
    await db.user.delete({ where: { id: otherId } });
    expect(await testPrisma().user.count()).toBe(1);
  });
});
