/**
 * import-customers-from-ledgers.ts
 * Creates customers and their full ledgers from Managerium "General Ledger Of (Customer)"
 * Excel exports (one file per customer) — using ONLY what the files hold:
 *   - customer: name (= billing name) from the file title; code from the app's own
 *     CUST-xxxxx sequence (as Customer Profile does when no code is typed). Nothing
 *     else is filled: no group, base or phone. Office = CUSTOMER_OFFICE (given by the user).
 *   - one posted voucher per Managerium voucher number, keeping that number, date and
 *     narration; per file row:  Dr/Cr Accounts Receivable (1200), partner = the customer
 *                               Cr/Dr the contra account named by "Description".
 *     A voucher number met in several files / rows becomes one voucher with all its lines.
 *     The voucher's office comes from OFFICE_MAP (row "Office Name" to ERP office code).
 *
 * Stops (writes nothing) when: a running balance does not add up, a customer name
 * already exists, a voucher number already exists, a voucher number has two dates,
 * or a Description has no account mapping. DRY RUN unless --apply; --apply writes
 * everything in one transaction.
 *
 * USAGE (from frontend/):
 *   npx tsx scripts/import-customers-from-ledgers.ts "<folder>" [--apply]
 */
import { existsSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";

const envPath = resolve(import.meta.dirname, "../.env");
if (existsSync(envPath)) process.loadEnvFile(envPath);

import ExcelJS from "exceljs";
import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "../src/generated/prisma/client";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is not set.");
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const SOURCE = "CUSTOMER_LEDGER_IMPORT";
const UNIT = "Mariners Group";
const AR_CODE = "1200";
const BY = "Ledger import (Managerium)";
/** Managerium "Office Name" → ERP office code. */
const OFFICE_MAP: Record<string, string> = { "Dhaka Head Office": "1101", "MG Sirajganj Factory": "1102", "MBBL-HO": "1104" };
/** Office the customers themselves are created under. */
const CUSTOMER_OFFICE = "1104";
const apply = process.argv.includes("--apply");
const dir = process.argv.slice(2).find((a) => !a.startsWith("--"));

interface Row {
  file: string;
  line: number;
  customer: string;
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
  if (!contra) throw new Error(`${row.file} row ${row.line}: no account mapping for "${row.desc}" (${row.code})`);
  const transType =
    row.desc === "Partner Old Balance" ? "CUSTOMER_OPENING" : row.desc === "Sales Return" ? "CUSTOMER_SALES_RETURN" : row.desc === "VAT Return" ? "CUSTOMER_VAT_AIT" : "CUSTOMER_ADJUSTMENT";
  return { transType, journalType: "ADJUSTMENT", contra };
}

const cell = (v: unknown): unknown =>
  v && typeof v === "object" && "result" in v ? (v as { result: unknown }).result : v && typeof v === "object" && "richText" in v ? (v as { richText: { text: string }[] }).richText.map((t) => t.text).join("") : v;
const norm = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
const round2 = (n: number) => Math.round(n * 100) / 100;
const fiscalYearOf = (d: Date) => {
  const start = d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
  return `${start}-${start + 1}`;
};
const ymd = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? "").slice(0, 10));

async function readLedgers(folder: string) {
  const ledgers: { file: string; customer: string; rows: Row[]; closing: number }[] = [];
  for (const file of readdirSync(folder).filter((n) => n.toLowerCase().endsWith(".xlsx")).sort()) {
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(join(folder, file));
    const sheet = book.worksheets[0];
    const customer = String(cell(sheet.getRow(2).getCell(1).value) ?? "").split("\n").slice(1).join(" ").replace(/\s+/g, " ").trim();
    const header = (sheet.getRow(5).values as unknown[]).slice(1).map((v) => String(cell(v) ?? "").trim());
    const expected = ["Date", "Office Name", "Code", "Description", "Remarks/Narration", "Manual Narration", "Debit", "Credit", "Closing Balance"];
    if (expected.some((h, i) => header[i] !== h) || !customer) throw new Error(`${file}: not a "General Ledger Of (Customer)" export (header ${JSON.stringify(header)})`);
    const rows: Row[] = [];
    let balance = 0;
    sheet.eachRow((r, line) => {
      if (line < 6) return;
      const v = (r.values as unknown[]).slice(1).map(cell);
      if (v.every((x) => x === null || x === undefined || String(x).trim() === "")) return;
      const row: Row = {
        file,
        line,
        customer,
        date: ymd(v[0]),
        office: String(v[1] ?? "").trim(),
        code: String(v[2] ?? "").trim(),
        desc: String(v[3] ?? "").trim(),
        narration: String(v[4] ?? "").trim(),
        debit: round2(Number(v[6] ?? 0)),
        credit: round2(Number(v[7] ?? 0)),
      };
      if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date) || !row.code) throw new Error(`${file} row ${line}: bad date or voucher number`);
      if (!Number.isFinite(row.debit) || !Number.isFinite(row.credit) || row.debit < 0 || row.credit < 0) throw new Error(`${file} row ${line}: bad amount`);
      if (row.debit === 0 && row.credit === 0) throw new Error(`${file} row ${line}: zero amount`);
      balance = round2(balance + row.debit - row.credit);
      if (Math.abs(balance - Number(v[8] ?? 0)) > 0.02) throw new Error(`${file} row ${line}: running balance ${balance} ≠ ${v[8]}`);
      rows.push(row);
    });
    ledgers.push({ file, customer, rows, closing: balance });
  }
  return ledgers;
}

async function main() {
  if (!dir) throw new Error("Pass the folder with the ledger .xlsx files.");
  const ledgers = await readLedgers(dir);
  const rows = ledgers.flatMap((l) => l.rows);
  console.log(`${ledgers.length} files, ${rows.length} ledger rows, running balances all add up.`);

  // Customer names must be unique among the files and new to the database.
  const seen = new Map<string, string>();
  for (const l of ledgers) {
    if (seen.has(norm(l.customer))) throw new Error(`Two files for "${l.customer}": ${seen.get(norm(l.customer))} and ${l.file}`);
    seen.set(norm(l.customer), l.file);
  }
  const unit = await db.businessUnit.findFirstOrThrow({ where: { name: UNIT }, select: { id: true } });
  const clash = (await db.customer.findMany({ select: { name: true, code: true } })).filter((c) => seen.has(norm(c.name)));
  if (clash.length) throw new Error(`Already in the database: ${clash.map((c) => `${c.code} ${c.name}`).join(", ")}`);

  // Vouchers: one per Managerium number.
  const groups = new Map<string, Row[]>();
  for (const r of rows) groups.set(r.code, [...(groups.get(r.code) ?? []), r]);
  for (const [code, g] of groups) if (new Set(g.map((r) => r.date)).size > 1) throw new Error(`Voucher ${code} has more than one date: ${g.map((r) => `${r.file}:${r.date}`).join(", ")}`);
  const taken = await db.journalVoucher.findMany({ where: { voucherNumber: { in: [...groups.keys()] } }, select: { voucherNumber: true, sourceType: true } });
  if (taken.length) throw new Error(`Voucher numbers already in the database: ${taken.map((t) => `${t.voucherNumber} (${t.sourceType ?? "manual"})`).join(", ")}`);
  const shared = [...groups].filter(([, g]) => g.length > 1);
  console.log(`vouchers: ${groups.size} (${shared.length} numbers carry more than one row)`);
  for (const [code, g] of shared) console.log(`  ${code}: ${g.map((r) => `${r.customer} ${r.debit ? `Dr ${r.debit}` : `Cr ${r.credit}`}`).join(" | ")}`);

  // Offices: the Managerium office names mapped to ERP office codes (given by the user, 2026-12-08).
  const offices = await db.office.findMany({ where: { businessUnitId: unit.id }, select: { id: true, name: true, code: true } });
  const byCode = (code: string) => {
    const o = offices.find((x) => x.code === code);
    if (!o) throw new Error(`Office ${code} not found in ${UNIT}`);
    return o;
  };
  const officeOf = new Map<string, { id: string; name: string }>();
  for (const name of new Set(rows.map((r) => r.office))) {
    const code = OFFICE_MAP[name];
    if (!code) throw new Error(`No office mapping for "${name}"`);
    officeOf.set(name, byCode(code));
  }
  const customerOffice = byCode(CUSTOMER_OFFICE);
  console.log("offices:");
  for (const [name, o] of officeOf) console.log(`  "${name}" → ${o.name} (${rows.filter((r) => r.office === name).length} rows)`);
  console.log(`  customers created under → ${customerOffice.name}`);

  // Accounts.
  const ar = await db.account.findUniqueOrThrow({ where: { code: AR_CODE }, select: { id: true, code: true, name: true, normalBalance: true } });
  const specs = new Map<string, AccountSpec>();
  for (const r of rows) {
    const { contra } = classify(r);
    specs.set(contra.code ?? `new:${contra.name}`, contra);
  }
  const accounts = await db.account.findMany({ select: { id: true, code: true, name: true, parentCode: true, normalBalance: true, accountType: true } });
  const accountFor = new Map<string, { id: string; code: string; name: string; normalBalance: string }>();
  const newAccounts: AccountSpec[] = [];
  for (const [key, spec] of specs) {
    const found = spec.code ? accounts.find((a) => a.code === spec.code) : accounts.find((a) => a.name.trim().toLowerCase() === spec.name.toLowerCase() && a.parentCode === spec.parent);
    if (found) accountFor.set(key, found);
    else if (spec.code) throw new Error(`Account ${spec.code} (${spec.name}) is missing`);
    else {
      if (!accounts.some((a) => a.code === spec.parent)) throw new Error(`Parent account ${spec.parent} missing for "${spec.name}"`);
      newAccounts.push(spec);
    }
  }
  console.log(`contra accounts: ${accountFor.size} existing, ${newAccounts.length} to create`);
  for (const [key, a] of accountFor) console.log(`  = ${a.code} ${a.name}${key.startsWith("new:") ? "" : ""}`);
  for (const s of newAccounts) {
    const similar = accounts.filter((a) => a.parentCode === s.parent).map((a) => `${a.code} ${a.name}`);
    console.log(`  + "${s.name}" under ${s.parent}   (existing under ${s.parent}: ${similar.join("; ") || "none"})`);
  }

  // Summary per type and per customer.
  const byType = new Map<string, { n: number; dr: number; cr: number }>();
  for (const r of rows) {
    const t = classify(r).transType;
    const s = byType.get(t) ?? { n: 0, dr: 0, cr: 0 };
    byType.set(t, { n: s.n + 1, dr: round2(s.dr + r.debit), cr: round2(s.cr + r.credit) });
  }
  console.table(Object.fromEntries(byType));
  const totalClosing = round2(ledgers.reduce((s, l) => s + l.closing, 0));
  console.log(`customers to create: ${ledgers.length}; Accounts Receivable after import: ${totalClosing} (sum of the files' closing balances)`);
  for (const l of ledgers) console.log(`  ${l.customer.padEnd(46)} rows ${String(l.rows.length).padStart(3)}  closing ${l.closing}`);

  if (!apply) {
    console.log("\nDRY RUN — nothing written. Run again with --apply.");
    return;
  }

  await db.$transaction(
    async (tx) => {
      // Accounts.
      for (const spec of newAccounts) {
        const parent = await tx.account.findUniqueOrThrow({ where: { code: spec.parent! }, select: { code: true, name: true, accountType: true, normalBalance: true } });
        const siblings = new Set((await tx.account.findMany({ where: { code: { startsWith: parent.code } }, select: { code: true } })).map((a) => a.code));
        let serial = 1;
        while (siblings.has(`${parent.code}${String(serial).padStart(3, "0")}`)) serial++;
        const created = await tx.account.create({
          data: {
            code: `${parent.code}${String(serial).padStart(3, "0")}`,
            name: spec.name,
            parentCode: parent.code,
            accountType: parent.accountType,
            accountSubtype: parent.name,
            tierLevel: "ACCOUNT",
            normalBalance: parent.normalBalance,
            description: "Created by the Managerium customer ledger import",
          },
          select: { id: true, code: true, name: true, normalBalance: true },
        });
        accountFor.set(`new:${spec.name}`, created);
        console.log(`  account ${created.code} ${created.name}`);
      }

      // Customers: name only, code from the app's sequence.
      const customerOf = new Map<string, { id: string; name: string }>();
      for (const l of ledgers) {
        let code = "";
        for (;;) {
          const seq = await tx.documentSequence.upsert({
            where: { businessUnitId_docType_year: { businessUnitId: unit.id, docType: "CUSTOMER", year: 0 } },
            create: { businessUnitId: unit.id, docType: "CUSTOMER", year: 0, lastNumber: 1 },
            update: { lastNumber: { increment: 1 } },
            select: { lastNumber: true },
          });
          code = `CUST-${String(seq.lastNumber).padStart(5, "0")}`;
          if (!(await tx.customer.findUnique({ where: { businessUnitId_code: { businessUnitId: unit.id, code } } }))) break;
        }
        const c = await tx.customer.create({ data: { businessUnitId: unit.id, officeId: customerOffice.id, code, name: l.customer, billingName: l.customer }, select: { id: true, name: true, code: true } });
        customerOf.set(l.file, c);
      }
      console.log(`  ${customerOf.size} customers created`);

      // Vouchers.
      const change = new Map<string, number>();
      const move = (a: { id: string; normalBalance: string }, d: number, c: number) => change.set(a.id, round2((change.get(a.id) ?? 0) + (a.normalBalance === "DEBIT" ? d - c : c - d)));
      const vouchers: Prisma.JournalVoucherCreateManyInput[] = [];
      const lines: Prisma.JournalVoucherLineCreateManyInput[] = [];
      for (const [code, g] of groups) {
        const id = randomUUID();
        const first = g[0];
        const kinds = g.map(classify);
        const amount = round2(g.reduce((s, r) => s + r.debit + r.credit, 0));
        const date = new Date(`${first.date}T00:00:00Z`);
        const office = officeOf.get(first.office)!;
        vouchers.push({
          id,
          voucherNumber: code,
          transactionDate: date,
          officeId: office.id,
          officeName: office.name,
          fiscalYear: fiscalYearOf(date),
          journalType: kinds[0].journalType,
          transType: kinds[0].transType,
          narration: first.narration.slice(0, 1000),
          referenceNumber: first.desc ? first.desc.slice(0, 100) : null,
          totalDebit: amount,
          totalCredit: amount,
          amount,
          status: "POSTED",
          sourceType: SOURCE,
          createdBy: BY,
          preparedBy: BY,
          approvedBy: BY,
          postedAt: new Date(),
        });
        let lineNo = 1;
        g.forEach((r, i) => {
          const customer = customerOf.get(r.file)!;
          const account = accountFor.get(kinds[i].contra.code ?? `new:${kinds[i].contra.name}`)!;
          lines.push({ voucherId: id, lineNo: lineNo++, accountId: ar.id, accountCode: ar.code, accountName: ar.name, debit: r.debit, credit: r.credit, partnerType: "CUSTOMER", partnerId: customer.id, partnerName: customer.name, narration: g.length > 1 ? r.narration.slice(0, 500) : null });
          lines.push({ voucherId: id, lineNo: lineNo++, accountId: account.id, accountCode: account.code, accountName: account.name, debit: r.credit, credit: r.debit, narration: r.desc && r.desc !== account.name ? r.desc.slice(0, 500) : null });
          move(ar, r.debit, r.credit);
          move(account, r.credit, r.debit);
        });
      }
      await tx.journalVoucher.createMany({ data: vouchers });
      await tx.journalVoucherLine.createMany({ data: lines });
      for (const [id, n] of change) if (n) await tx.account.update({ where: { id }, data: { currentBalance: { increment: n } } });
      console.log(`  ${vouchers.length} vouchers, ${lines.length} lines posted`);
    },
    { timeout: 600_000, maxWait: 30_000 },
  );
  console.log("\nDone.");
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
