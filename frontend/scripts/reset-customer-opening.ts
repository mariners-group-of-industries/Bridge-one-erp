/**
 * reset-customer-opening.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Replaces the customer ledgers imported from Managerium (JournalVoucher.sourceType
 * "CUSTOMER_LEDGER_IMPORT") with one Opening voucher per customer, taking the
 * "Closing Balance" column of a Managerium customer list (the same file as
 * sync-customers-from-excel.ts), or of a folder of per-customer "General Ledger Of
 * (Customer)" exports (last row's balance; customer matched on the name). In
 * Accounts › Financial Report the customers then show that balance as Opening,
 * with no Debit / Credit.
 *
 *  1. Writes every imported voucher with its lines to the --backup JSON file.
 *  2. Deletes the imported vouchers and takes their effect off Account.currentBalance.
 *  3. Per customer of the file with a closing balance: one posted voucher on --date
 *       Dr/Cr  Accounts Receivable (1200), partner = the customer
 *       Cr/Dr  Partner Old Balance (2290)
 *     transType CUSTOMER_OPENING, in the --office office (default: HO-Sales and Marketing).
 * DRY RUN unless --apply.
 *
 * USAGE (from frontend/):
 *   npx esbuild scripts/reset-customer-opening.ts --bundle --platform=node --format=cjs --packages=external \
 *     --define:import.meta.url=__u --banner:js="const __u = require('url').pathToFileURL(__filename).href;" \
 *     --outfile=node_modules/.cache/reset-customer-opening.cjs
 *   node --env-file=.env node_modules/.cache/reset-customer-opening.cjs "<file.xlsx | ledger folder>" --date=2025-12-31 --backup="<backup.json>" [--office="HO-Sales and Marketing"] [--apply]
 * ─────────────────────────────────────────────────────────────────────────────
 */
import "dotenv/config";
import { readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { fiscalYearOf } from "../src/lib/accounting/posting-rules";
import { db } from "../src/lib/prisma/client";

const SOURCE = "CUSTOMER_LEDGER_IMPORT";
const UNIT = "Mariners Group";
const BY = "Opening balance (Managerium)";
const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const file = process.argv.slice(2).find((a) => !a.startsWith("--"));
const date = arg("date");
const officeName = arg("office") ?? "HO-Sales and Marketing";
const backup = arg("backup");
const apply = process.argv.includes("--apply");

const cell = (v: unknown): unknown => (v && typeof v === "object" && "result" in v ? (v as { result: unknown }).result : v && typeof v === "object" && "text" in v ? (v as { text: unknown }).text : v);
const clean = (v: unknown) => String(cell(v) ?? "").replace(/\s+/g, " ").trim();
const round2 = (n: number) => Math.round(n * 100) / 100;

type Row = { code: string; name: string; closing: number };
const norm = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/** A Managerium customer list: "Customer Code" + "Customer Name" + "Closing Balance" columns. */
async function readCustomerList(path: string): Promise<Row[]> {
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(path);
  const sheet = book.worksheets[0];
  let headerRow = 0;
  sheet.eachRow((row, n) => {
    if (!headerRow && (row.values as unknown[]).some((v) => clean(v).toLowerCase() === "customer name")) headerRow = n;
  });
  if (!headerRow) throw new Error('No header row with "Customer Name".');
  const header = Array.from(sheet.getRow(headerRow).values as unknown[], (v) => clean(v).toLowerCase());
  const codeCols = header.flatMap((h, i) => (h === "customer code" ? [i] : []));
  const cCode = codeCols[codeCols.length - 1]; // the long Partner Code
  const [cName, cClose] = [header.indexOf("customer name"), header.indexOf("closing balance")];
  if (cClose < 0) throw new Error('No "Closing Balance" column.');
  const rows: Row[] = [];
  sheet.eachRow((row, n) => {
    if (n <= headerRow) return;
    const name = clean(row.getCell(cName).value);
    const closing = Number(cell(row.getCell(cClose).value) ?? 0);
    if (!name) return;
    if (!Number.isFinite(closing)) throw new Error(`Closing Balance of ${name} is not a number.`);
    rows.push({ code: clean(row.getCell(cCode).value), name, closing: round2(closing) });
  });
  return rows;
}

/**
 * A folder of Managerium "General Ledger Of (Customer)" exports, one file per customer:
 * the customer name is the title's last line, the balance the last row's "Closing Balance"
 * (checked against Debit − Credit). A file with no rows has a balance of 0. The customer
 * code comes from the database, matched on the name.
 */
async function readLedgerFolder(folder: string, unitId: string): Promise<Row[]> {
  const ledgers: { name: string; closing: number }[] = [];
  for (const f of readdirSync(folder).filter((x) => x.toLowerCase().endsWith(".xlsx")).sort()) {
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(join(folder, f));
    const sheet = book.worksheets[0];
    let name = "";
    let header = 0;
    let debit = 0;
    let credit = 0;
    let closing = 0;
    sheet.eachRow((row, n) => {
      const v = Array.from({ length: 9 }, (_, i) => cell(row.getCell(i + 1).value));
      if (!name && String(v[0] ?? "").includes("General Ledger Of")) name = clean(String(v[0]).split("\n").pop());
      if (!header && clean(v[0]) === "Date" && clean(v[8]) === "Closing Balance") return void (header = n);
      if (!header || !clean(v[0])) return;
      debit += Number(v[6]) || 0;
      credit += Number(v[7]) || 0;
      closing = Number(v[8]);
      if (!Number.isFinite(closing)) throw new Error(`${f}: Closing Balance on row ${n} is not a number.`);
    });
    if (!name || !header) throw new Error(`${f}: not a "General Ledger Of (Customer)" export.`);
    if (Math.abs(round2(debit - credit) - round2(closing)) >= 0.01) throw new Error(`${f}: Closing Balance ${closing} ≠ Debit − Credit ${round2(debit - credit)}.`);
    ledgers.push({ name, closing: round2(closing) });
  }
  const customers = await db().customer.findMany({ where: { businessUnitId: unitId }, select: { code: true, name: true } });
  const problems: string[] = [];
  const rows = ledgers.flatMap((l) => {
    const hits = customers.filter((c) => norm(c.name) === norm(l.name));
    if (hits.length !== 1) problems.push(`${l.name} (${hits.length ? `${hits.length} customers have this name` : "not in the database"})`);
    return hits.length === 1 ? [{ code: hits[0].code, name: l.name, closing: l.closing }] : [];
  });
  if (problems.length) throw new Error(`Cannot match: ${problems.join(", ")}`);
  return rows;
}

async function main() {
  if (!file || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !backup) throw new Error('Pass the .xlsx path (or ledger folder), --date=YYYY-MM-DD and --backup="<file.json>".');
  const unit = await db().businessUnit.findFirstOrThrow({ where: { name: UNIT }, select: { id: true } });
  const rows = statSync(file).isDirectory() ? await readLedgerFolder(file, unit.id) : await readCustomerList(file);

  const customers = await db().customer.findMany({ where: { businessUnitId: unit.id, code: { in: rows.map((r) => r.code) } }, select: { id: true, code: true, name: true } });
  const byCode = new Map(customers.map((c) => [c.code, c]));
  const missing = rows.filter((r) => !byCode.has(r.code));
  if (missing.length) throw new Error(`Not in the database: ${missing.map((r) => `${r.code} ${r.name}`).join(", ")}`);
  const taken = await db().journalVoucher.findMany({ where: { voucherNumber: { in: rows.map((r) => `OB-${date.replace(/-/g, "")}-${r.code}`) } }, select: { voucherNumber: true } });
  if (taken.length) throw new Error(`Opening vouchers already exist: ${taken.map((v) => v.voucherNumber).join(", ")}`);
  const office = await db().office.findFirstOrThrow({ where: { businessUnitId: unit.id, name: officeName }, select: { id: true, name: true } });
  const [ar, oldBalance] = await Promise.all([
    db().account.findUniqueOrThrow({ where: { code: "1200" } }),
    db().account.findUniqueOrThrow({ where: { code: "2290" } }),
  ]);

  const imported = await db().journalVoucher.findMany({ where: { sourceType: SOURCE }, include: { lines: true }, orderBy: [{ transactionDate: "asc" }, { voucherNumber: "asc" }] });
  // Effect of the imported vouchers on Account.currentBalance, to take off.
  const accounts = new Map((await db().account.findMany({ select: { id: true, normalBalance: true } })).map((a) => [a.id, a.normalBalance]));
  const change = new Map<string, number>();
  const move = (id: string | null, debit: number, credit: number) => {
    if (!id || !accounts.has(id)) return;
    change.set(id, round2((change.get(id) ?? 0) + (accounts.get(id) === "DEBIT" ? debit - credit : credit - debit)));
  };
  for (const v of imported) for (const l of v.lines) move(l.accountId, -Number(l.debit), -Number(l.credit));

  const openings = rows.filter((r) => Math.abs(r.closing) >= 0.005);
  for (const r of openings) {
    move(ar.id, Math.max(r.closing, 0), Math.max(-r.closing, 0));
    move(oldBalance.id, Math.max(-r.closing, 0), Math.max(r.closing, 0));
  }

  const total = round2(openings.reduce((s, r) => s + r.closing, 0));
  console.log(`${imported.length} imported vouchers (${imported.reduce((s, v) => s + v.lines.length, 0)} lines) → deleted, after a backup to ${backup}.`);
  console.log(`${openings.length} Opening vouchers on ${date} in ${office.name} (customers in the file: ${rows.length}; closing 0: ${rows.length - openings.length}). Accounts Receivable opening: ${total.toLocaleString("en-IN")}.`);
  for (const r of openings) {
    const c = byCode.get(r.code)!;
    console.log(`  ${r.code}  ${c.name.padEnd(44)} ${r.closing.toLocaleString("en-IN").padStart(14)}`);
  }
  if (!apply) return console.log("\nDRY RUN — nothing written. Run again with --apply.");

  writeFileSync(backup, JSON.stringify({ takenAt: new Date().toISOString(), source: SOURCE, vouchers: imported }, null, 1));
  console.log(`\nBackup written: ${backup}`);

  const day = new Date(`${date}T00:00:00Z`);
  await db().$transaction(
    async (tx) => {
      await tx.journalVoucher.deleteMany({ where: { id: { in: imported.map((v) => v.id) } } });
      for (const r of openings) {
        const c = byCode.get(r.code)!;
        const amount = Math.abs(r.closing);
        const [debit, credit] = r.closing > 0 ? [amount, 0] : [0, amount];
        await tx.journalVoucher.create({
          data: {
            voucherNumber: `OB-${date.replace(/-/g, "")}-${r.code}`,
            transactionDate: day,
            officeId: office.id,
            officeName: office.name,
            fiscalYear: fiscalYearOf(day),
            journalType: "ADJUSTMENT",
            transType: "CUSTOMER_OPENING",
            narration: "Partner Opening Balance: closing balance in Managerium",
            totalDebit: amount,
            totalCredit: amount,
            amount,
            status: "POSTED",
            sourceType: SOURCE,
            createdBy: BY,
            preparedBy: BY,
            approvedBy: BY,
            postedAt: new Date(),
            lines: {
              create: [
                { lineNo: 1, accountId: ar.id, accountCode: ar.code, accountName: ar.name, debit, credit, partnerType: "CUSTOMER", partnerId: c.id, partnerName: c.name },
                { lineNo: 2, accountId: oldBalance.id, accountCode: oldBalance.code, accountName: oldBalance.name, debit: credit, credit: debit },
              ],
            },
          },
        });
      }
      for (const [id, n] of change) if (n) await tx.account.update({ where: { id }, data: { currentBalance: { increment: n } } });
    },
    { timeout: 300_000 },
  );
  console.log(`Done: ${imported.length} vouchers deleted, ${openings.length} Opening vouchers posted on ${date}.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => setTimeout(() => process.exit(), 100));
