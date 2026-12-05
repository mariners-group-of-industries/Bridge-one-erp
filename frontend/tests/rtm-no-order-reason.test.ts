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

import { createNoOrderReason, deleteNoOrderReason, listNoOrderReasons, updateNoOrderReason } from "@/features/rtm/server/no-order-reason.service";
import { markNoOrder, readNoOrderImage, retailOrderForm, retailOrderSheet } from "@/features/rtm/server/retail-order.service";
import { adminActor, businessUnitInput, companyInput, officeInput } from "./helpers/fixtures";
import { resetTestDb, startTestDb, stopTestDb, testPrisma } from "./helpers/test-db";

const DATE = "2026-12-03";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
const photo = { name: "shop.png", type: "image/png", size: PNG.byteLength, bytes: PNG };

let bu: string;
let outletId: string;
let other: string;
let basePointId: string;

beforeAll(startTestDb);
afterAll(stopTestDb);

beforeEach(async () => {
  await resetTestDb();
  stored.clear();
  const db = testPrisma();
  const companyId = (await db.company.create({ data: companyInput })).id;
  bu = (await db.businessUnit.create({ data: { ...businessUnitInput, companyId } })).id;
  await db.office.create({ data: { ...officeInput, businessUnitId: bu } });
  const distributorId = (await db.customer.create({ data: { businessUnitId: bu, code: "D-1", name: "Rahman Distribution", customerType: "DISTRIBUTOR" } })).id;
  const bpLayer = (await db.salesTerritoryLayer.create({ data: { businessUnitId: bu, level: 1, code: "BP", name: "Base Point" } })).id;
  const layerId = (await db.salesTerritoryLayer.create({ data: { businessUnitId: bu, level: 2, code: "MKT", name: "Market" } })).id;
  basePointId = (await db.salesTerritoryNode.create({ data: { businessUnitId: bu, layerId: bpLayer, code: "BP-1", name: "BP-1" } })).id;
  const nodeId = (await db.salesTerritoryNode.create({ data: { businessUnitId: bu, layerId, parentId: basePointId, code: "M-1", name: "M-1" } })).id;
  const outlet = (code: string) => db.rtmOutlet.create({ data: { businessUnitId: bu, code, name: `Outlet ${code}`, distributorId, createdBy: "t", areas: { create: [{ nodeId, lineNo: 1 }] } } });
  outletId = (await outlet("O-1")).id;
  other = (await outlet("O-2")).id;
});

const reason = (label: string, extra: { isImageRequired?: boolean; isReasonRequired?: boolean } = {}) =>
  createNoOrderReason(adminActor, { businessUnitId: bu, label, remarks: label, ...extra });

describe("RTM Order Configuration: No Order reasons", () => {
  it("creates, lists, edits and refuses a duplicate label", async () => {
    await reason("Product Stock Available", { isImageRequired: true });
    const { id } = await reason("Retailer Busy", { isImageRequired: true });
    await expect(reason("retailer busy")).rejects.toThrow(/already a No Order reason/);
    await expect(createNoOrderReason(adminActor, { businessUnitId: bu, label: "X", remarks: "" })).rejects.toThrow();

    await updateNoOrderReason(adminActor, id, { label: "Retailer Busy", remarks: "Owner busy with customers", isImageRequired: false, isReasonRequired: true, isActive: true });
    const list = await listNoOrderReasons(adminActor, bu);
    expect(list.businessUnitId).toBe(bu);
    expect(list.reasons).toMatchObject([
      { label: "Product Stock Available", isImageRequired: true, isReasonRequired: false, used: 0 },
      { label: "Retailer Busy", remarks: "Owner busy with customers", isImageRequired: false, isReasonRequired: true },
    ]);
  });

  it("free-text No Order still works while the unit has no reasons", async () => {
    expect((await retailOrderForm(adminActor, { outletId, date: DATE })).noOrderReasons).toEqual([]);
    await markNoOrder(adminActor, { outletId, orderDate: DATE, reason: "Shop closed" });
    const sheet = await retailOrderSheet(adminActor, { date: DATE, basePointId });
    expect(sheet.find((o) => o.outletId === outletId)?.noOrderReason).toBe("Shop closed");
  });

  it("No Order asks for what the picked reason requires: a reason, a written reason, a photo", async () => {
    const busy = await reason("Retailer Busy", { isReasonRequired: true });
    const stock = await reason("Product Stock Available", { isImageRequired: true });
    const form = await retailOrderForm(adminActor, { outletId, date: DATE });
    expect(form.noOrderReasons.map((r) => r.label)).toEqual(["Retailer Busy", "Product Stock Available"]);

    await expect(markNoOrder(adminActor, { outletId, orderDate: DATE, reason: "Closed" })).rejects.toThrow(/Pick the No Order reason/);
    await expect(markNoOrder(adminActor, { outletId, orderDate: DATE, reasonId: busy.id })).rejects.toThrow(/needs a written reason/);
    await expect(markNoOrder(adminActor, { outletId, orderDate: DATE, reasonId: stock.id })).rejects.toThrow(/needs a photo/);

    await markNoOrder(adminActor, { outletId, orderDate: DATE, reasonId: busy.id, reason: "Owner at the mosque" });
    await markNoOrder(adminActor, { outletId: other, orderDate: DATE, reasonId: stock.id }, photo);

    const sheet = await retailOrderSheet(adminActor, { date: DATE, basePointId });
    const row = (id: string) => sheet.find((o) => o.outletId === id);
    expect(row(outletId)?.noOrderReason).toBe("Retailer Busy: Owner at the mosque");
    expect(row(other)?.noOrderReason).toBe("Product Stock Available");

    const marked = await retailOrderForm(adminActor, { outletId: other, date: DATE });
    expect(marked.noOrder).toMatchObject({ reason: "Product Stock Available", hasImage: true });
    const image = await readNoOrderImage(adminActor, marked.noOrder!.id);
    expect(image.mimeType).toBe("image/png");
    expect([...image.bytes]).toEqual([...PNG]);

    // A used reason cannot be deleted (make it inactive instead); an inactive one is not offered.
    await expect(deleteNoOrderReason(adminActor, busy.id)).rejects.toThrow(/Make it inactive/);
    await updateNoOrderReason(adminActor, busy.id, { label: "Retailer Busy", remarks: "Retailer Busy", isReasonRequired: true, isActive: false });
    expect((await retailOrderForm(adminActor, { outletId, date: DATE })).noOrderReasons.map((r) => r.label)).toEqual(["Product Stock Available"]);
    const unused = await reason("Shop Closed");
    await deleteNoOrderReason(adminActor, unused.id);
    expect((await listNoOrderReasons(adminActor, bu)).reasons.map((r) => r.label)).toEqual(["Retailer Busy", "Product Stock Available"]);
  });
});
