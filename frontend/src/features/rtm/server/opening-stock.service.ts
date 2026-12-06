import ExcelJS from "exceljs";
import { z } from "zod";
import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { loadWorkbook } from "@/lib/excel/load-workbook";
import { db } from "@/lib/prisma/client";
import {
  DISTRIBUTOR,
  distributorStock,
  inOffice,
  r2,
  r3,
  today,
  unitIds,
} from "./common";
import { openingStockItems } from "./opening-stock-items";
import { saveAdjustment } from "./stock.service";

/**
 * RTM › Distributor Stock Adjustment › Opening Stock Bulk Upload (Managerium):
 * a distributor's opening stock, item by item, entered on screen or from an Excel sheet.
 * Saving raises one "Opening stock" adjustment per distributor (Pending approval);
 * approving it posts the quantity to the distributor's stock as OPENING.
 */

export const OPENING_REASON = "Opening stock";
const HEADERS = [
  "Distributor Code",
  "Distributor",
  "Item Code",
  "Item",
  "UoM",
  "Quantity",
  "Rate (BDT)",
] as const;
const MAX_ROWS = 20_000;

export interface OpeningStockRow {
  distributorId: string;
  distributorCode: string;
  distributorName: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  uom: string;
  qty: number;
  rate: number | null;
}

const optUuid = z.preprocess(
  (v) => (v === "" || v === null ? undefined : v),
  z.guid().optional(),
);

const templateSchema = z.object({
  /** The distributors picked on screen; none = every distributor. */
  distributorIds: z.array(z.guid()).max(5000).default([]),
  /** Category or sub category. */
  categoryId: optUuid,
  /** One item (Select Item); none = every sales item of the category. */
  itemId: optUuid,
});

/** Distributors of the actor's units (and the Office filter), optionally only the given ones. */
async function distributorsOf(actor: Actor, ids?: string[]) {
  const units = await unitIds(actor);
  return db().customer.findMany({
    where: {
      businessUnitId: { in: units },
      AND: [DISTRIBUTOR],
      isActive: true,
      ...inOffice(),
      ...(ids?.length ? { id: { in: ids } } : {}),
    },
    select: { id: true, code: true, name: true, businessUnitId: true },
    orderBy: { name: "asc" },
  });
}

/** The Download sheet: one row per distributor and sales item of the filters, Rate filled with the dealer price; fill Quantity and upload it back. */
export async function openingStockTemplate(actor: Actor, raw: unknown = {}) {
  const f = templateSchema.parse(raw ?? {});
  const distributors = await distributorsOf(actor, f.distributorIds);
  if (!distributors.length)
    throw badRequest("No distributor matches these filters.");
  const { items } = await openingStockItems(actor);
  const picked = items.filter(
    (i) =>
      (!f.itemId || i.id === f.itemId) &&
      (!f.categoryId || i.categoryPath.includes(f.categoryId)),
  );
  if (!picked.length) throw badRequest("No sales item matches these filters.");
  if (distributors.length * picked.length > 50_000)
    throw badRequest(
      `That is ${distributors.length * picked.length} rows; narrow the filters (at most 50,000).`,
    );
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Opening stock");
  sheet.addRow([...HEADERS]).eachCell((c) => {
    c.font = { bold: true };
    c.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFDBEAFE" },
    };
  });
  for (const d of distributors)
    for (const i of picked)
      sheet.addRow([
        d.code,
        d.name,
        i.code,
        i.name,
        i.uom,
        null,
        i.dealerPrice ?? null,
      ]);
  sheet.columns = [
    { width: 18 },
    { width: 34 },
    { width: 16 },
    { width: 40 },
    { width: 8 },
    { width: 12 },
    { width: 12 },
  ];
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  return new Uint8Array(await book.xlsx.writeBuffer());
}

const cellValue = (row: ExcelJS.Row, c: number) => {
  if (!c) return null;
  const v = row.getCell(c).value;
  return v && typeof v === "object" && "result" in v ? v.result : v;
};
const blank = (v: unknown) =>
  v === null || v === undefined || String(v).trim() === "";

/**
 * Reads a filled sheet into rows for the screen (nothing is saved). Rows without a
 * Quantity are skipped; every other row is checked and any mistake is reported by row.
 */
export async function readOpeningStockSheet(
  actor: Actor,
  bytes: Uint8Array,
): Promise<OpeningStockRow[]> {
  const book = await loadWorkbook(bytes);
  const sheet = book.worksheets[0];
  if (!sheet) throw badRequest("The workbook has no sheet.");
  const head = (sheet.getRow(1).values as unknown[]).slice(1).map((v) =>
    String(v ?? "")
      .trim()
      .toLowerCase(),
  );
  const col = (name: string) => head.indexOf(name.toLowerCase()) + 1;
  const [dCol, iCol, qCol] = [
    col("Distributor Code"),
    col("Item Code"),
    col("Quantity"),
  ];
  const rCol = col("Rate (BDT)") || col("Rate");
  if (!dCol || !iCol || !qCol)
    throw badRequest(
      "The first row must have the columns Distributor Code, Item Code and Quantity.",
    );

  const raws: {
    line: number;
    distributor: string;
    item: string;
    qty: number;
    rate: number | null;
  }[] = [];
  const errors: string[] = [];
  sheet.eachRow((row, n) => {
    if (n === 1) return;
    const qtyRaw = cellValue(row, qCol);
    if (blank(qtyRaw)) return;
    const distributor = String(cellValue(row, dCol) ?? "").trim();
    const item = String(cellValue(row, iCol) ?? "").trim();
    const qty = Number(qtyRaw);
    const rateRaw = cellValue(row, rCol);
    const rate = blank(rateRaw) ? null : Number(rateRaw);
    if (!distributor || !item)
      errors.push(`Row ${n}: Distributor Code and Item Code are required.`);
    else if (!Number.isFinite(qty) || qty <= 0)
      errors.push(`Row ${n}: Quantity must be greater than 0.`);
    else if (rate !== null && (!Number.isFinite(rate) || rate < 0))
      errors.push(`Row ${n}: Rate must be 0 or more.`);
    else raws.push({ line: n, distributor, item, qty, rate });
  });
  if (!raws.length && !errors.length)
    throw badRequest("No row has a Quantity.");
  if (raws.length > MAX_ROWS)
    throw badRequest(
      `Upload at most ${MAX_ROWS.toLocaleString("en-US")} rows at a time.`,
    );

  // Codes match whatever their case, so every distributor and item of the units is read.
  const units = await unitIds(actor);
  const [distributors, items] = await Promise.all([
    db().customer.findMany({
      where: { businessUnitId: { in: units }, AND: [DISTRIBUTOR] },
      select: { id: true, code: true, name: true, businessUnitId: true },
    }),
    db().item.findMany({
      where: { businessUnitId: { in: units } },
      select: {
        id: true,
        code: true,
        name: true,
        uom: true,
        businessUnitId: true,
      },
    }),
  ]);
  const dByCode = new Map(distributors.map((d) => [d.code.toLowerCase(), d]));
  const iByCode = new Map(
    items.map((i) => [`${i.businessUnitId}:${i.code.toLowerCase()}`, i]),
  );
  const rows: OpeningStockRow[] = [];
  const seen = new Set<string>();
  for (const r of raws) {
    const d = dByCode.get(r.distributor.toLowerCase());
    const item = d
      ? iByCode.get(`${d.businessUnitId}:${r.item.toLowerCase()}`)
      : undefined;
    if (!d)
      errors.push(`Row ${r.line}: no distributor with code ${r.distributor}.`);
    else if (!item)
      errors.push(
        `Row ${r.line}: no item ${r.item} in ${r.distributor}'s business unit.`,
      );
    else if (seen.has(`${d.id}:${item.id}`))
      errors.push(`Row ${r.line}: ${r.distributor} / ${r.item} appears twice.`);
    else {
      seen.add(`${d.id}:${item.id}`);
      rows.push({
        distributorId: d.id,
        distributorCode: d.code,
        distributorName: d.name,
        itemId: item.id,
        itemCode: item.code,
        itemName: item.name,
        uom: item.uom,
        qty: r3(r.qty),
        rate: r.rate === null ? null : r2(r.rate),
      });
    }
  }
  if (errors.length)
    throw badRequest(
      `${errors.length} row(s) need fixing: ${errors.slice(0, 8).join(" ")}${errors.length > 8 ? " …" : ""}`,
    );
  return rows;
}

const saveSchema = z.object({
  lines: z
    .array(
      z.object({
        distributorId: z.guid(),
        itemId: z.guid(),
        qty: z.coerce
          .number()
          .finite()
          .positive("Quantities must be greater than 0."),
        rate: z.preprocess(
          (v) => (v === "" || v === null ? undefined : v),
          z.coerce
            .number()
            .finite()
            .min(0, "Rates must be 0 or more.")
            .optional(),
        ),
      }),
    )
    .min(1, "Add at least one item.")
    .max(MAX_ROWS),
});

/** Saves the rows: one "Opening stock" adjustment per distributor (500 items each at most), Pending approval. */
export async function saveOpeningStock(actor: Actor, raw: unknown) {
  const input = saveSchema.parse(raw);
  const keys = new Set(
    input.lines.map((l) => `${l.distributorId}:${l.itemId}`),
  );
  if (keys.size !== input.lines.length)
    throw badRequest("The same distributor and item is added twice.");
  const ids = [...new Set(input.lines.map((l) => l.distributorId))];
  const distributors = await distributorsOf(actor, ids);
  if (distributors.length !== ids.length)
    throw badRequest("A distributor is not one you have access to.");
  const date = today();
  const numbers: string[] = [];
  await db().$transaction(
    async (tx) => {
      for (const d of distributors) {
        const mine = input.lines.filter((l) => l.distributorId === d.id);
        const stock = await distributorStock(
          tx,
          d.id,
          mine.map((l) => l.itemId),
        );
        const lines = mine.map((l) => ({
          itemId: l.itemId,
          qty: r3(l.qty),
          bookQty: stock.get(l.itemId) ?? 0,
          rate: l.rate === undefined ? undefined : r2(l.rate),
        }));
        for (let i = 0; i < lines.length; i += 500) {
          const saved = await saveAdjustment(tx, actor, {
            businessUnitId: d.businessUnitId,
            distributorId: d.id,
            date,
            reason: OPENING_REASON,
            remarks: "Opening Stock Bulk Upload",
            lines: lines.slice(i, i + 500),
          });
          numbers.push(saved.number);
        }
      }
    },
    { timeout: 120_000 },
  );
  return {
    created: numbers.length,
    numbers,
    distributors: distributors.length,
    lines: input.lines.length,
  };
}
