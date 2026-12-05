import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: () => testPrisma() };
});

import { addStockCheckItems, listStockCheckItems, removeStockCheckItem, stockCheckOptions } from "@/features/rtm/server/stock-check.service";
import { adminActor, businessUnitInput, companyInput } from "./helpers/fixtures";
import { resetTestDb, startTestDb, stopTestDb, testPrisma } from "./helpers/test-db";

let bu: string;
let otherBu: string;
const item: Record<string, string> = {};

beforeAll(startTestDb);
afterAll(stopTestDb);

beforeEach(async () => {
  await resetTestDb();
  const db = testPrisma();
  const companyId = (await db.company.create({ data: companyInput })).id;
  bu = (await db.businessUnit.create({ data: { ...businessUnitInput, companyId } })).id;
  otherBu = (await db.businessUnit.create({ data: { ...businessUnitInput, name: "Other Unit", companyId } })).id;
  const food = (await db.itemCategory.create({ data: { businessUnitId: bu, name: "Food", level: 1 } })).id;
  const noodles = (await db.itemCategory.create({ data: { businessUnitId: bu, name: "Noodles", level: 2, parentId: food } })).id;
  const add = async (code: string, categoryId: string | null, unit = bu) => (item[code] = (await db.item.create({ data: { businessUnitId: unit, code, name: code, uom: "PCS", categoryId } })).id);
  await add("NOODLE-M", noodles);
  await add("NOODLE-C", noodles);
  await add("SOAP", null);
  await add("ELSEWHERE", null, otherBu);
});

describe("RTM Stock Check Configuration", () => {
  it("adds items once, lists them with their categories, and removes them", async () => {
    const options = await stockCheckOptions(adminActor, bu);
    expect(options.items.map((i) => i.code).sort()).toEqual(["NOODLE-C", "NOODLE-M", "SOAP"]);
    expect(options.categories.map((c) => c.name)).toEqual(["Food", "Noodles"]);

    expect(await addStockCheckItems(adminActor, { businessUnitId: bu, itemIds: [item["NOODLE-M"], item["NOODLE-C"]] })).toEqual({ added: 2 });
    // Already on the list: skipped, not doubled.
    expect(await addStockCheckItems(adminActor, { businessUnitId: bu, itemIds: [item["NOODLE-M"], item.SOAP] })).toEqual({ added: 1 });
    // Another unit's item is refused.
    await expect(addStockCheckItems(adminActor, { businessUnitId: bu, itemIds: [item.ELSEWHERE] })).rejects.toThrow(/not in this business unit/);
    await expect(addStockCheckItems(adminActor, { businessUnitId: bu, itemIds: [] })).rejects.toThrow();

    let list = await listStockCheckItems(adminActor, bu);
    expect(list.items.map((i) => i.code)).toEqual(["NOODLE-C", "NOODLE-M", "SOAP"]);
    expect(list.items[0]).toMatchObject({ category: "Food", subCategory: "Noodles", minorCategory: null });

    await removeStockCheckItem(adminActor, list.items[2].rowId);
    list = await listStockCheckItems(adminActor, bu);
    expect(list.items.map((i) => i.code)).toEqual(["NOODLE-C", "NOODLE-M"]);
    expect((await listStockCheckItems(adminActor, otherBu)).items).toEqual([]);
  });
});
