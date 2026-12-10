/**
 * renumber-old-documents.ts
 * Gives documents still carrying an old number ("CR-MG260000021", "OS-2026-00001",
 * "PAY-2026-00001") the office-coded number `<PREFIX>-<OFFICE_CODE><YY><MM><00001>`,
 * drawing from the same counters as new documents (officeDocumentNumber), oldest first.
 * Every text column in the database that mentions an old number gets the new one too
 * (voucher references, narrations, ...). DRY RUN unless --apply; one transaction.
 *
 * USAGE (from frontend/):  npx tsx scripts/renumber-old-documents.ts [--apply]
 */
import { existsSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const envPath = resolve(import.meta.dirname, "../.env");
if (existsSync(envPath)) process.loadEnvFile(envPath);

import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "../src/generated/prisma/client";
import { monthlyPeriodNumber, monthlySerialStem, resolveOfficeSerialCode } from "../src/lib/doc-serial";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is not set.");
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
const apply = process.argv.includes("--apply");
const OLD = `^[A-Z]{2,4}-([A-Z]{1,3}\\d{9}|\\d{4}-\\d{5})$`;

/** Documents numbered by officeDocumentNumber: table, number column, date expression, docType. */
const KINDS: { table: string; column: string; date: string; docType: (prefix: string) => string }[] = [
  { table: "sales_collections", column: "number", date: `"collectionDate"::text`, docType: () => "SALES_COLLECTION" },
  { table: "sales_quotations", column: "number", date: `"quotationDate"::text`, docType: () => "SALES_QUOTATION" },
  { table: "sales_deliveries", column: "number", date: `"deliveryDate"::text`, docType: () => "SALES_DELIVERY" },
  { table: "sales_deliveries", column: "challanNo", date: `"deliveryDate"::text`, docType: () => "DELIVERY_CHALLAN" },
  { table: "sales_returns", column: "number", date: `"returnDate"::text`, docType: (p) => `SALES_RETURN_${p}` },
  { table: "sales_bills", column: "number", date: `"billDate"::text`, docType: () => "SALES_BILL" },
  { table: "sales_target_plans", column: "number", date: `"createDate"::text`, docType: () => "SALES_TARGET_PLAN" },
  { table: "opening_stock_receipts", column: "number", date: `"receiptDate"::text`, docType: () => "OPENING_STOCK" },
  { table: "payroll_batches", column: "reference", date: `(month || '-01')`, docType: () => "PAYROLL_BATCH" },
  { table: "production_orders", column: "number", date: `"orderDate"::text`, docType: () => "PRODUCTION_ORDER" },
  { table: "production_entries", column: "number", date: `"productionDate"::text`, docType: () => "PRODUCTION_ENTRY" },
];

async function main() {
  const existingTables = new Set((await db.$queryRawUnsafe<{ t: string }[]>(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public'`)).map((r) => r.t));
  const found: { table: string; column: string; id: string; old: string; date: string; officeId: string | null; businessUnitId: string; docType: string; prefix: string; createdAt: Date }[] = [];
  for (const k of KINDS) {
    if (!existingTables.has(k.table)) continue;
    const rows = await db.$queryRawUnsafe<{ id: string; old: string; date: string; officeId: string | null; businessUnitId: string; createdAt: Date }[]>(
      `SELECT id::text, "${k.column}" AS old, left(${k.date}, 10) AS date, "officeId"::text AS "officeId", "businessUnitId"::text AS "businessUnitId", "createdAt"
         FROM "${k.table}" WHERE "${k.column}" ~ $1`,
      OLD,
    );
    for (const r of rows) {
      const prefix = r.old.split("-")[0];
      found.push({ ...r, table: k.table, column: k.column, docType: k.docType(prefix), prefix });
    }
  }
  found.sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.getTime() - b.createdAt.getTime());
  if (!found.length) return console.log("No documents with an old number.");

  const offices = new Map((await db.office.findMany({ select: { id: true, code: true, name: true } })).map((o) => [o.id, o]));
  // Text columns that mention any old number: one query per table, before the transaction.
  const allText = await db.$queryRawUnsafe<{ table_name: string; column_name: string }[]>(
    `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND data_type IN ('character varying','text') ORDER BY table_name`,
  );
  const patterns = found.map((d) => `%${d.old}%`);
  const byTable = new Map<string, string[]>();
  for (const c of allText) byTable.set(c.table_name, [...(byTable.get(c.table_name) ?? []), c.column_name]);
  const textCols: { table_name: string; column_name: string }[] = [];
  for (const [table, columns] of byTable) {
    const sel = columns.map((c, i) => `count(*) FILTER (WHERE "${c}" LIKE ANY($1::text[]))::int AS c${i}`).join(", ");
    const [hit] = await db.$queryRawUnsafe<Record<string, number>[]>(`SELECT ${sel} FROM "${table}"`, patterns);
    columns.forEach((c, i) => {
      if (hit[`c${i}`]) textCols.push({ table_name: table, column_name: c });
    });
  }

  const run = async (tx: Prisma.TransactionClient) => {
    const plan: { table: string; old: string; next: string; mentions: string[] }[] = [];
    for (const d of found) {
      const office = d.officeId ? offices.get(d.officeId) : undefined;
      const code = resolveOfficeSerialCode(office?.code?.trim() || office?.name);
      const seq = await tx.documentSequence.upsert({
        where: { businessUnitId_docType_year: { businessUnitId: d.businessUnitId, docType: `${d.docType}_${code}`, year: monthlyPeriodNumber(d.date) } },
        create: { businessUnitId: d.businessUnitId, docType: `${d.docType}_${code}`, year: monthlyPeriodNumber(d.date), lastNumber: 1 },
        update: { lastNumber: { increment: 1 } },
        select: { lastNumber: true },
      });
      const next = `${monthlySerialStem(d.prefix, code, d.date)}${String(seq.lastNumber).padStart(5, "0")}`;
      const mentions: string[] = [];
      for (const c of textCols) {
        const [{ n }] = await tx.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM "${c.table_name}" WHERE "${c.column_name}" LIKE $1`, `%${d.old}%`);
        if (!n) continue;
        mentions.push(`${c.table_name}.${c.column_name} ×${n}`);
        await tx.$executeRawUnsafe(`UPDATE "${c.table_name}" SET "${c.column_name}" = replace("${c.column_name}", $1, $2) WHERE "${c.column_name}" LIKE $3`, d.old, next, `%${d.old}%`);
      }
      plan.push({ table: d.table, old: d.old, next, mentions });
    }
    return plan;
  };

  // Dry run: same steps in a transaction that is rolled back.
  const ROLLBACK = new Error("rollback");
  let plan: Awaited<ReturnType<typeof run>> = [];
  try {
    await db.$transaction(async (tx) => {
      plan = await run(tx);
      if (!apply) throw ROLLBACK;
    }, { timeout: 300_000 });
  } catch (e) {
    if (e !== ROLLBACK) throw e;
  }
  for (const p of plan) console.log(`${p.table}: ${p.old} → ${p.next}   (replaced in: ${p.mentions.join(", ")})`);
  if (apply) {
    const file = resolve(import.meta.dirname, `../../renumbered-documents-${Date.now()}.json`);
    writeFileSync(file, JSON.stringify(plan, null, 2));
    console.log(`\nApplied. Old → new list saved to ${file}`);
  } else console.log("\nDRY RUN — rolled back, nothing changed. Run again with --apply.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
