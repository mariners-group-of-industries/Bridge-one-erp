import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: () => testPrisma() };
});

import ExcelJS from "exceljs";
import { openingStockTemplate, readOpeningStockSheet, saveOpeningStock } from "@/features/rtm/server/opening-stock.service";
import { openingStockItems } from "@/features/rtm/server/opening-stock-items";
import { listAdjustments, reviewAdjustment } from "@/features/rtm/server/stock.service";
import { distributorStock } from "@/features/rtm/server/common";
import { adminActor, businessUnitInput, companyInput } from "./helpers/fixtures";
import { resetTestDb, startTestDb, stopTestDb, testPrisma } from "./helpers/test-db";

const day = (v: string) => new Date(`${v}T00:00:00.000Z`);
let bu: string;
let d1: string;
let d2: string;
let atta: string;
let trink: string;

beforeAll(startTestDb);
afterAll(stopTestDb);

beforeEach(async () => {
  await resetTestDb();
  const db = testPrisma();
  const companyId = (await db.company.create({ data: companyInput })).id;
  bu = (await db.businessUnit.create({ data: { ...businessUnitInput, companyId } })).id;
  d1 = (await db.customer.create({ data: { businessUnitId: bu, code: "D-001", name: "Rahman Distribution", customerType: "DISTRIBUTOR" } })).id;
  d2 = (await db.customer.create({ data: { businessUnitId: bu, code: "D-002", name: "Karim Traders", customerType: "DISTRIBUTOR" } })).id;
  atta = (await db.item.create({ data: { businessUnitId: bu, code: "ATTA", name: "Atta 2 kg", uom: "PCS", salesRate: 1 } })).id;
  trink = (await db.item.create({ data: { businessUnitId: bu, code: "TRINK", name: "Trink 250 ml", uom: "PCS", salesRate: 1 } })).id;
  await db.standardPrice.create({ data: { businessUnitId: bu, itemId: atta, effectiveFrom: day("2026-01-01"), tradingPrice: 50, dealerPrice: 48, mrp: 65 } });
  await db.standardPrice.create({ data: { businessUnitId: bu, itemId: trink, effectiveFrom: day("2026-01-01"), tradingPrice: 4, dealerPrice: 3.5, mrp: 5 } });
});

async function sheetOf(rows: (string | number | null)[][], headers = ["Distributor Code", "Distributor", "Item Code", "Item", "UoM", "Quantity", "Rate (BDT)"]) {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Opening stock");
  sheet.addRow(headers);
  for (const r of rows) sheet.addRow(r);
  return new Uint8Array(await book.xlsx.writeBuffer());
}

describe("RTM › Opening Stock Bulk Upload", () => {
  it("offers Finished Goods and priced items, not packaging material", async () => {
    await testPrisma().item.create({ data: { businessUnitId: bu, code: "FG-9", name: "Biscuit", uom: "PCS", itemType: "Finished Goods", dealerPrice: 12 } });
    await testPrisma().item.create({ data: { businessUnitId: bu, code: "PM-1", name: "Bottle Cap", uom: "PCS", itemType: "Packaging Material" } });
    const { items } = await openingStockItems(adminActor);
    expect(items.map((i) => [i.code, i.dealerPrice])).toEqual([
      ["ATTA", 48],
      ["FG-9", 12],
      ["TRINK", 3.5],
    ]);
  });

  it("downloads one row per distributor and item with the dealer price as rate", async () => {
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(Buffer.from(await openingStockTemplate(adminActor, {})) as unknown as ArrayBuffer);
    const values = book.worksheets[0].getSheetValues().slice(2).map((r) => (r as unknown[]).slice(1));
    expect(values).toHaveLength(4);
    expect(values).toContainEqual(["D-002", "Karim Traders", "ATTA", "Atta 2 kg", "PCS", undefined, 48]);

    const one = new ExcelJS.Workbook();
    await one.xlsx.load(Buffer.from(await openingStockTemplate(adminActor, { distributorIds: [d1], itemId: trink })) as unknown as ArrayBuffer);
    expect(one.worksheets[0].rowCount).toBe(2);
  });

  it("reads a filled sheet into rows, skipping rows without a quantity", async () => {
    const rows = await readOpeningStockSheet(adminActor, await sheetOf([["D-001", "", "ATTA", "", "", 10, 45], ["d-002", "", "trink", "", "", 24, null], ["D-002", "", "ATTA", "", "", null, 48]]));
    expect(rows).toEqual([
      expect.objectContaining({ distributorId: d1, itemId: atta, qty: 10, rate: 45 }),
      expect.objectContaining({ distributorId: d2, itemId: trink, qty: 24, rate: null, distributorName: "Karim Traders", itemName: "Trink 250 ml" }),
    ]);
    expect(await testPrisma().rtmStockAdjustment.count()).toBe(0);
  });

  it("reports every wrong row of a sheet", async () => {
    await expect(readOpeningStockSheet(adminActor, await sheetOf([["D-009", "", "ATTA", "", "", 5, null]]))).rejects.toThrow(/no distributor with code D-009/);
    await expect(readOpeningStockSheet(adminActor, await sheetOf([["D-001", "", "NOPE", "", "", 5, null]]))).rejects.toThrow(/no item NOPE/);
    await expect(readOpeningStockSheet(adminActor, await sheetOf([["D-001", "", "ATTA", "", "", -2, null]]))).rejects.toThrow(/greater than 0/);
    await expect(readOpeningStockSheet(adminActor, await sheetOf([["D-001", "", "ATTA", "", "", 2, null], ["D-001", "", "ATTA", "", "", 3, null]]))).rejects.toThrow(/appears twice/);
    await expect(readOpeningStockSheet(adminActor, await sheetOf([["D-001", "ATTA", 2]], ["Code", "Item", "Qty"]))).rejects.toThrow(/first row/);
    await expect(readOpeningStockSheet(adminActor, await sheetOf([["D-001", "", "ATTA", "", "", null, null]]))).rejects.toThrow(/No row has a Quantity/);
  });

  it("saves one pending Opening stock adjustment per distributor, posted as OPENING once approved", async () => {
    const result = await saveOpeningStock(adminActor, {
      lines: [
        { distributorId: d1, itemId: atta, qty: 10, rate: 45 },
        { distributorId: d1, itemId: trink, qty: 24 },
        { distributorId: d2, itemId: atta, qty: 5 },
      ],
    });
    expect(result).toMatchObject({ created: 2, distributors: 2, lines: 3 });
    const list = await listAdjustments(adminActor);
    const mine = list.find((a) => a.distributorId === d1)!;
    expect(mine).toMatchObject({ reason: "Opening stock", status: "PENDING" });
    expect(mine.lines.map((l) => [l.itemCode, l.qty, l.rate])).toEqual([
      ["ATTA", 10, 45],
      ["TRINK", 24, 3.5],
    ]);
    expect((await distributorStock(testPrisma(), d1)).get(atta) ?? 0).toBe(0);

    await reviewAdjustment(adminActor, mine.id, "approve");
    const stock = await distributorStock(testPrisma(), d1);
    expect(stock.get(atta)).toBe(10);
    expect(stock.get(trink)).toBe(24);
    expect(await testPrisma().rtmStockEntry.count({ where: { distributorId: d1, source: "OPENING" } })).toBe(2);
  });

  it("rejects duplicates, zero quantities and unknown distributors", async () => {
    await expect(saveOpeningStock(adminActor, { lines: [] })).rejects.toThrow();
    await expect(saveOpeningStock(adminActor, { lines: [{ distributorId: d1, itemId: atta, qty: 0 }] })).rejects.toThrow();
    await expect(saveOpeningStock(adminActor, { lines: [{ distributorId: d1, itemId: atta, qty: 1 }, { distributorId: d1, itemId: atta, qty: 2 }] })).rejects.toThrow(/twice/);
    await expect(saveOpeningStock(adminActor, { lines: [{ distributorId: atta, itemId: atta, qty: 1 }] })).rejects.toThrow(/access/);
    expect(await testPrisma().rtmStockAdjustment.count()).toBe(0);
  });
});
