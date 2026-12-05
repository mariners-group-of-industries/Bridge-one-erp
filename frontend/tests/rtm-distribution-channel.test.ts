import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: () => testPrisma() };
});

import { channelOptions, getChannel, listChannels, saveChannel } from "@/features/rtm/server/masters.service";
import { adminActor, businessUnitInput, companyInput } from "./helpers/fixtures";
import { resetTestDb, startTestDb, stopTestDb, testPrisma } from "./helpers/test-db";

let businessUnitId: string;
const item: Record<string, string> = {};

beforeAll(startTestDb);
afterAll(stopTestDb);

beforeEach(async () => {
  await resetTestDb();
  const db = testPrisma();
  const companyId = (await db.company.create({ data: companyInput })).id;
  businessUnitId = (await db.businessUnit.create({ data: { ...businessUnitInput, companyId } })).id;
  // BISCUIT & COOKIES › Cookies › (none); NOODLES › Noodles
  const biscuit = await db.itemCategory.create({ data: { businessUnitId, level: 1, name: "BISCUIT & COOKIES" } });
  const cookies = await db.itemCategory.create({ data: { businessUnitId, level: 2, name: "Cookies", parentId: biscuit.id } });
  const noodles = await db.itemCategory.create({ data: { businessUnitId, level: 1, name: "NOODLES" } });
  const add = async (code: string, name: string, categoryId: string) => (item[code] = (await db.item.create({ data: { businessUnitId, code, name, uom: "PCS", itemType: "Finished/Trading Goods", categoryId } })).id);
  await add("FGBIS1", "Marine Milk Cookies 750gx6", cookies.id);
  await add("FGBIS2", "Marine Butter Cookies 500gx8", cookies.id);
  await add("FGND1", "Marine Noodles 150 gm", noodles.id);
});

describe("Distribution Channel", () => {
  it("saves a channel with its items, an automatic code and who saved it", async () => {
    const { id } = await saveChannel(adminActor, { name: "SKU-1", itemIds: [item.FGBIS1, item.FGND1] });
    const [row] = await listChannels(adminActor);
    expect(row).toMatchObject({ id, name: "SKU-1", code: "CH-001", items: 2, actionBy: adminActor.id });
    const detail = await getChannel(adminActor, id);
    expect(detail.items.map((i) => [i.code, i.category, i.subCategory])).toEqual([
      ["FGBIS1", "BISCUIT & COOKIES", "Cookies"],
      ["FGND1", "NOODLES", null],
    ]);
  });

  it("replaces the items on edit, and refuses no items or a duplicate name", async () => {
    const { id } = await saveChannel(adminActor, { name: "SKU-1", itemIds: [item.FGBIS1] });
    await saveChannel(adminActor, { name: "SKU-1", itemIds: [item.FGBIS2, item.FGND1] }, id);
    expect((await getChannel(adminActor, id)).items.map((i) => i.code)).toEqual(["FGBIS2", "FGND1"]);
    await expect(saveChannel(adminActor, { name: "SKU-2", itemIds: [] })).rejects.toThrow(/at least one item/);
    await expect(saveChannel(adminActor, { name: "sku-1", itemIds: [item.FGND1] })).rejects.toThrow(/already exists/);
  });

  it("lists the category tree and each item's categories for filtering", async () => {
    const o = await channelOptions(adminActor);
    expect(o.categories.map((c) => c.name).sort()).toEqual(["BISCUIT & COOKIES", "Cookies", "NOODLES"]);
    const cookie = o.items.find((i) => i.code === "FGBIS1")!;
    expect(cookie.categoryIds).toHaveLength(2);
  });
});
