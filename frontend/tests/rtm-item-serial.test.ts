import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: () => testPrisma() };
});

import { listItemSerials, saveItemSerials } from "@/features/rtm/server/item-serial.service";
import { lookups } from "@/features/rtm/server/masters.service";
import { adminActor, businessUnitInput, companyInput } from "./helpers/fixtures";
import { resetTestDb, startTestDb, stopTestDb, testPrisma } from "./helpers/test-db";

let bu: string;
let other: string;
const item: Record<string, string> = {};

beforeAll(startTestDb);
afterAll(stopTestDb);

beforeEach(async () => {
  await resetTestDb();
  const db = testPrisma();
  const companyId = (await db.company.create({ data: companyInput })).id;
  bu = (await db.businessUnit.create({ data: { ...businessUnitInput, companyId } })).id;
  other = (await db.businessUnit.create({ data: { ...businessUnitInput, name: "Other Unit", companyId } })).id;
  for (const [code, name] of [["I-1", "Apple Juice"], ["I-2", "Banana Chips"], ["I-3", "Cola"]]) item[code] = (await db.item.create({ data: { businessUnitId: bu, code, name, itemType: "Finished Goods" } })).id;
  item.X = (await db.item.create({ data: { businessUnitId: other, code: "X-1", name: "Elsewhere" } })).id;
});

const codes = async () => (await listItemSerials(adminActor, bu)).items.map((i) => `${i.code}:${i.serial ?? "-"}`);

describe("RTM Configuration › Item Serial Maintain", () => {
  it("lists items by name until a serial is saved, then by serial everywhere in RTM", async () => {
    expect(await codes()).toEqual(["I-1:-", "I-2:-", "I-3:-"]);
    expect(await saveItemSerials(adminActor, { businessUnitId: bu, itemIds: [item["I-3"], item["I-1"], item["I-2"]] })).toEqual({ saved: 3 });
    expect(await codes()).toEqual(["I-3:1", "I-1:2", "I-2:3"]);
    expect((await lookups(adminActor)).items.filter((i) => i.businessUnitId === bu).map((i) => i.code)).toEqual(["I-3", "I-1", "I-2"]);

    // A new item has no serial yet: it comes after, by name.
    await testPrisma().item.create({ data: { businessUnitId: bu, code: "I-0", name: "Aardvark Snack" } });
    expect(await codes()).toEqual(["I-3:1", "I-1:2", "I-2:3", "I-0:-"]);
  });

  it("refuses an item of another unit or listed twice", async () => {
    await expect(saveItemSerials(adminActor, { businessUnitId: bu, itemIds: [item["I-1"], item.X] })).rejects.toThrow(/not in this business unit/);
    await expect(saveItemSerials(adminActor, { businessUnitId: bu, itemIds: [item["I-1"], item["I-1"]] })).rejects.toThrow(/listed twice/);
  });
});
