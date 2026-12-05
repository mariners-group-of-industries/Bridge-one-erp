/**
 * import-distributor-ledgers.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Imports Managerium "General Ledger Of (Customer)" Excel exports (one file per
 * distributor) as posted journal vouchers, so Sales › Sales Analytics ›
 * Customer Sales (Details) shows each customer's opening, sales, returns,
 * collections, adjustments and closing balance with the ledger drill-down.
 *
 * DRY RUN by default: reads the files and the database and prints the plan.
 * Pass --apply to write. Safe to run again: vouchers whose number already
 * exists are skipped.
 *
 * USAGE (from frontend/):
 *   npx esbuild scripts/import-distributor-ledgers.ts --bundle --platform=node --format=cjs \
 *     --packages=external --define:import.meta.url=__u \
 *     --banner:js="const __u = require('url').pathToFileURL(__filename).href;" \
 *     --outfile=node_modules/.cache/import-distributor-ledgers.cjs
 *   node --env-file=.env node_modules/.cache/import-distributor-ledgers.cjs "<folder>" [--apply]
 *
 * Per ledger row (one voucher, keeping Managerium's voucher number):
 *   Dr/Cr  Accounts Receivable (1200), partner = the customer
 *   Cr/Dr  the contra account named in "Description" (created when missing)
 * JournalVoucher.sourceType = "CUSTOMER_LEDGER_IMPORT"; transType says which
 * report column the row belongs to (CUSTOMER_OPENING / _SALES / _SALES_RETURN /
 * _COLLECTION / _VAT_AIT / _ADJUSTMENT).
 * Customers missing from the database are created in Mariners Group, taking the
 * office, group and (when the district is unambiguous) territory of the other
 * distributors.
 * ─────────────────────────────────────────────────────────────────────────────
 */
import "dotenv/config";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { formatNumber, nextNumber } from "../src/features/sales/lib/sequence";
import { fiscalYearOf } from "../src/lib/accounting/posting-rules";
import { db } from "../src/lib/prisma/client";

const SOURCE = "CUSTOMER_LEDGER_IMPORT";
const UNIT = "Mariners Group";
const AR_CODE = "1200";
const BY = "Ledger import (Managerium)";
const apply = process.argv.includes("--apply");
const dir = process.argv.slice(2).find((arg) => !arg.startsWith("--"));

interface Row {
  date: string;
  office: string;
  code: string;
  desc: string;
  narration: string;
  debit: number;
  credit: number;
}

/** Contra accounts by the ledger's Description: existing code, or a new account under `parent`. */
interface AccountSpec {
  code?: string;
  name: string;
  parent?: string;
}
const BANK = (name: string): AccountSpec => ({ name, parent: "10102" });
const CONTRA: Record<string, AccountSpec> = {
  "Partner Old Balance": { code: "2290", name: "Partner Old Balance" },
  "Trade Offer (s)": { name: "Trade Offer (s)", parent: "42201" },
  "Trade mark": { name: "Trade mark", parent: "42201" },
  Damage: { name: "Damage", parent: "42201" },
  "Transport Cost": { name: "Transport Cost", parent: "42201" },
  "Salary & Allowances-S/R (S)": { name: "Salary & Allowances-S/R (S)", parent: "42201" },
  "Salary & Allowances-S/R (S) payable(L for Exp.)": { name: "Salary & Allowances-S/R (S) payable(L for Exp.)", parent: "21301" },
  "Sales Return": { name: "Sales Return", parent: "31102" },
  "VAT Return": { name: "VAT Return", parent: "31102" },
  "Adjustment Entry (Debtors party )": { name: "Adjustment Entry (Debtors party)", parent: "30202" },
  "": { name: "Adjustment Entry (Debtors party)", parent: "30202" },
  "MG-156 Md Mostafizur Rhaman Saddam": { code: "10501009", name: "Advance To Employee" },
  "MBBL IBBL: 20503320100198701": { code: "10102001", name: "MBBL IBBL: 20503320100198701" },
};
const SALES_REVENUE: AccountSpec = { code: "4000", name: "Sales Revenue" };

function classify(row: Row): { transType: string; journalType: string; contra: AccountSpec } {
  if (row.code.startsWith("BR-")) return { transType: "CUSTOMER_COLLECTION", journalType: "RECEIPT", contra: CONTRA[row.desc] ?? BANK(row.desc) };
  if (/^Sales (Confirm )?to /i.test(row.narration)) return { transType: "CUSTOMER_SALES", journalType: "GENERAL", contra: SALES_REVENUE };
  if (/^Sales Return to /i.test(row.narration)) return { transType: "CUSTOMER_SALES_RETURN", journalType: "GENERAL", contra: SALES_REVENUE };
  const contra = CONTRA[row.desc];
  if (!contra) throw new Error(`No account mapping for "${row.desc}" (${row.code})`);
  const transType =
    row.desc === "Partner Old Balance"
      ? "CUSTOMER_OPENING"
      : row.desc === "Sales Return"
        ? "CUSTOMER_SALES_RETURN"
        : row.desc === "VAT Return"
          ? "CUSTOMER_VAT_AIT"
          : "CUSTOMER_ADJUSTMENT";
  return { transType, journalType: "ADJUSTMENT", contra };
}

const cell = (value: unknown) => (value && typeof value === "object" && "result" in value ? (value as { result: unknown }).result : value);
const norm = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
const round2 = (value: number) => Math.round(value * 100) / 100;

async function readLedgers(folder: string) {
  const ledgers: { file: string; customer: string; rows: Row[] }[] = [];
  for (const file of readdirSync(folder).filter((name) => name.toLowerCase().endsWith(".xlsx")).sort()) {
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(join(folder, file));
    const sheet = book.worksheets[0];
    const customer = String(cell(sheet.getRow(2).getCell(1).value) ?? "").split("\n").slice(1).join(" ").replace(/\s+/g, " ").trim();
    if (String(cell(sheet.getRow(5).getCell(1).value)) !== "Date" || !customer) throw new Error(`${file}: not a "General Ledger Of (Customer)" export`);
    const rows: Row[] = [];
    let balance = 0;
    sheet.eachRow((row, index) => {
      if (index < 6) return;
      const v = (row.values as unknown[]).slice(1).map(cell);
      if (!v[0]) return;
      const entry: Row = {
        date: String(v[0]).slice(0, 10),
        office: String(v[1] ?? "").trim(),
        code: String(v[2] ?? "").trim(),
        desc: String(v[3] ?? "").trim(),
        narration: String(v[4] ?? "").trim(),
        debit: round2(Number(v[6] ?? 0)),
        credit: round2(Number(v[7] ?? 0)),
      };
      if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.date) || !entry.code) throw new Error(`${file} row ${index}: bad date or voucher number`);
      balance = round2(balance + entry.debit - entry.credit);
      if (Math.abs(balance - Number(v[8] ?? 0)) > 0.02) throw new Error(`${file} row ${index}: running balance ${balance} ≠ ${v[8]}`);
      rows.push(entry);
    });
    ledgers.push({ file, customer, rows });
  }
  return ledgers;
}

async function main() {
  if (!dir) throw new Error("Pass the folder with the ledger .xlsx files.");
  const ledgers = await readLedgers(dir);
  const rows = ledgers.flatMap((ledger) => ledger.rows);
  console.log(`${ledgers.length} files, ${rows.length} ledger rows`);

  const unit = await db().businessUnit.findFirstOrThrow({ where: { name: UNIT }, select: { id: true } });
  const ar = await db().account.findUniqueOrThrow({ where: { code: AR_CODE }, select: { id: true, code: true, name: true, normalBalance: true } });

  // ── Customers ──
  const existing = await db().customer.findMany({
    where: { businessUnitId: unit.id },
    select: { id: true, code: true, name: true, officeId: true, customerGroupId: true, subGroupId: true, territoryId: true, basePointId: true },
  });
  const byName = new Map<string, typeof existing>();
  for (const customer of existing) byName.set(norm(customer.name), [...(byName.get(norm(customer.name)) ?? []), customer]);
  const district = (name: string) => norm(name.split("-").slice(1).join("-"));
  const mostCommon = <T,>(values: T[]) => [...values.reduce((m, v) => m.set(v, (m.get(v) ?? 0) + 1), new Map<T, number>())].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const matched = ledgers.flatMap((ledger) => byName.get(norm(ledger.customer)) ?? []);
  const defaults = {
    officeId: mostCommon(matched.map((c) => c.officeId).filter(Boolean)),
    customerGroupId: mostCommon(matched.map((c) => c.customerGroupId).filter(Boolean)),
    subGroupId: mostCommon(matched.map((c) => c.subGroupId).filter(Boolean)),
  };
  const customerOf = new Map<string, { id: string; name: string }>();
  const toCreate: { name: string; territoryId: string | null; basePointId: string | null }[] = [];
  for (const ledger of ledgers) {
    const hits = byName.get(norm(ledger.customer)) ?? [];
    // Prefer the distributor-style code (1101…) when a name is in the database twice.
    const hit = hits.find((c) => c.code.startsWith("1101")) ?? hits[0];
    if (hit) {
      customerOf.set(ledger.file, hit);
      continue;
    }
    const sameDistrict = existing.filter((c) => district(c.name) && district(c.name) === district(ledger.customer) && c.territoryId);
    const places = [...new Set(sameDistrict.map((c) => `${c.territoryId}|${c.basePointId ?? ""}`))];
    const [territoryId, basePointId] = places.length === 1 ? places[0].split("|") : [null, null];
    toCreate.push({ name: ledger.customer, territoryId: territoryId || null, basePointId: basePointId || null });
  }
  console.log(`customers: ${ledgers.length - toCreate.length} matched, ${toCreate.length} to create`);
  for (const c of toCreate) console.log(`  + ${c.name}${c.territoryId ? " (territory from same district)" : " (no territory)"}`);

  // ── Accounts ──
  const specs = new Map<string, AccountSpec>();
  for (const row of rows) {
    const { contra } = classify(row);
    specs.set(contra.code ?? `new:${contra.name}`, contra);
  }
  const accounts = await db().account.findMany({ select: { id: true, code: true, name: true, parentCode: true, normalBalance: true } });
  const accountFor = new Map<string, { id: string; code: string; name: string; normalBalance: string }>();
  const newAccounts: AccountSpec[] = [];
  for (const [key, spec] of specs) {
    const found = spec.code ? accounts.find((a) => a.code === spec.code) : accounts.find((a) => a.name.trim().toLowerCase() === spec.name.toLowerCase() && a.parentCode === spec.parent);
    if (found) accountFor.set(key, found);
    else if (spec.code) throw new Error(`Account ${spec.code} (${spec.name}) is missing`);
    else newAccounts.push(spec);
  }
  console.log(`contra accounts: ${accountFor.size} existing, ${newAccounts.length} to create`);
  for (const spec of newAccounts) console.log(`  + ${spec.name} under ${spec.parent}`);

  // ── Vouchers ──
  const numbers = rows.map((row) => row.code);
  const taken = new Set((await db().journalVoucher.findMany({ where: { voucherNumber: { in: numbers } }, select: { voucherNumber: true } })).map((v) => v.voucherNumber));
  const pending = ledgers.flatMap((ledger) => ledger.rows.filter((row) => !taken.has(row.code)).map((row) => ({ ledger, row })));
  const byType = new Map<string, { n: number; dr: number; cr: number }>();
  for (const { row } of pending) {
    const t = classify(row).transType;
    const s = byType.get(t) ?? { n: 0, dr: 0, cr: 0 };
    s.n++;
    s.dr = round2(s.dr + row.debit);
    s.cr = round2(s.cr + row.credit);
    byType.set(t, s);
  }
  console.log(`vouchers: ${pending.length} to post, ${taken.size} already in database`);
  console.table(Object.fromEntries(byType));
  if (!apply) {
    console.log("\nDRY RUN — nothing written. Run again with --apply to import.");
    return;
  }

  // Create accounts.
  for (const spec of newAccounts) {
    const parent = accounts.find((a) => a.code === spec.parent);
    if (!parent) throw new Error(`Parent account ${spec.parent} missing`);
    const full = await db().account.findUniqueOrThrow({ where: { code: parent.code }, select: { accountType: true, accountSubtype: true, normalBalance: true, name: true } });
    const siblings = (await db().account.findMany({ where: { code: { startsWith: parent.code } }, select: { code: true } })).map((a) => a.code);
    let serial = 1;
    while (siblings.includes(`${parent.code}${String(serial).padStart(3, "0")}`)) serial++;
    const created = await db().account.create({
      data: {
        code: `${parent.code}${String(serial).padStart(3, "0")}`,
        name: spec.name,
        parentCode: parent.code,
        accountType: full.accountType,
        accountSubtype: full.name,
        tierLevel: "ACCOUNT",
        normalBalance: full.normalBalance,
        description: "Created by the Managerium customer ledger import",
      },
      select: { id: true, code: true, name: true, normalBalance: true },
    });
    accountFor.set(`new:${spec.name}`, created);
    accounts.push({ ...created, parentCode: parent.code });
    console.log(`  account ${created.code} ${created.name}`);
  }

  // Create customers.
  for (const c of toCreate) {
    const created = await db().$transaction(async (tx) => {
      let code: string;
      for (;;) {
        code = formatNumber("CUST", 0, await nextNumber(tx, unit.id, "CUSTOMER", 0));
        if (!(await tx.customer.findUnique({ where: { businessUnitId_code: { businessUnitId: unit.id, code } } }))) break;
      }
      return tx.customer.create({
        data: {
          businessUnitId: unit.id,
          code,
          name: c.name,
          billingName: c.name,
          officeId: defaults.officeId,
          customerGroupId: defaults.customerGroupId,
          subGroupId: defaults.subGroupId,
          territoryId: c.territoryId,
          basePointId: c.basePointId,
          remarks: "Created by the Managerium customer ledger import",
        },
        select: { id: true, name: true, code: true },
      });
    });
    console.log(`  customer ${created.code} ${created.name}`);
    for (const ledger of ledgers) if (norm(ledger.customer) === norm(c.name)) customerOf.set(ledger.file, created);
  }

  // Post vouchers, then move account balances once per account.
  const balanceChange = new Map<string, number>();
  const move = (account: { id: string; normalBalance: string }, debit: number, credit: number) =>
    balanceChange.set(account.id, round2((balanceChange.get(account.id) ?? 0) + (account.normalBalance === "DEBIT" ? debit - credit : credit - debit)));
  let done = 0;
  for (const { ledger, row } of pending) {
    const customer = customerOf.get(ledger.file)!;
    const { transType, journalType, contra } = classify(row);
    const account = accountFor.get(contra.code ?? `new:${contra.name}`)!;
    const amount = round2(row.debit + row.credit);
    const date = new Date(`${row.date}T00:00:00Z`);
    await db().journalVoucher.create({
      data: {
        voucherNumber: row.code,
        transactionDate: date,
        officeName: row.office || null,
        fiscalYear: fiscalYearOf(date),
        journalType,
        transType,
        narration: row.narration.slice(0, 1000),
        referenceNumber: row.desc ? row.desc.slice(0, 100) : null,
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
            { lineNo: 1, accountId: ar.id, accountCode: ar.code, accountName: ar.name, debit: row.debit, credit: row.credit, partnerType: "CUSTOMER", partnerId: customer.id, partnerName: customer.name },
            { lineNo: 2, accountId: account.id, accountCode: account.code, accountName: account.name, debit: row.credit, credit: row.debit, narration: row.desc && row.desc !== account.name ? row.desc.slice(0, 500) : null },
          ],
        },
      },
    });
    move(ar, row.debit, row.credit);
    move(account, row.credit, row.debit);
    if (++done % 200 === 0) console.log(`  ${done}/${pending.length} vouchers`);
  }
  for (const [id, change] of balanceChange) if (change) await db().account.update({ where: { id }, data: { currentBalance: { increment: change } } });
  console.log(`\nImported ${done} vouchers.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => setTimeout(() => process.exit(), 100));
