/**
 * import-distributors.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Brings the Mariners Group distributors in from a customer-upload-template.xlsx
 * (Configuration › Customer bulk upload format). DRY RUN unless --apply.
 *
 *  1. Rows whose Partner Code is not in the database are created through the
 *     normal customer upload (importCustomers), marked Is Distributor.
 *  2. Customers the Managerium ledger import created (CUST-xxxxx, remarks
 *     "Created by the Managerium customer ledger import") are merged into the
 *     real customer of the file: their journal lines move over, then they are
 *     deleted.
 *  3. Every customer of the file is marked Is Distributor.
 *
 * USAGE (from frontend/):
 *   npx esbuild scripts/import-distributors.ts --bundle --platform=node --format=cjs --packages=external \
 *     --define:import.meta.url=__u --banner:js="const __u = require('url').pathToFileURL(__filename).href;" \
 *     --outfile=node_modules/.cache/import-distributors.cjs
 *   node --env-file=.env node_modules/.cache/import-distributors.cjs "<file.xlsx>" [--apply]
 * ─────────────────────────────────────────────────────────────────────────────
 */
import "dotenv/config";
import ExcelJS from "exceljs";
import { importCustomers } from "../src/features/configuration/entity-master-data/customer/server/customer-excel";
import type { Actor } from "../src/lib/auth/actor";
import { db } from "../src/lib/prisma/client";

const UNIT = "Mariners Group";
const IMPORT_REMARK = "Created by the Managerium customer ledger import";
/** Sub Group per Partner Code where the file's one clashes with Sales Setup. */
const SUB_GROUP_FIX: Record<string, string> = { "110160082610056": "Kushtia+Chuadanga Base" };
const file = process.argv.slice(2).find((arg) => !arg.startsWith("--"));
const apply = process.argv.includes("--apply");
const actor = { id: "00000000-0000-0000-0000-000000000000", name: "Distributor import", role: "ADMIN", isMaster: true, permissions: new Set(), companyScope: "ALL" } as unknown as Actor;

const cell = (v: unknown): unknown => (v && typeof v === "object" && "result" in v ? (v as { result: unknown }).result : v && typeof v === "object" && "text" in v ? (v as { text: unknown }).text : v);
const words = (text: string) => text.toLowerCase().replace(/m\/s/g, " ").split(/[^a-z0-9]+/).filter(Boolean);

/**
 * The file's customer a ledger-import customer stands for: same business name (the part
 * before the district) and the only such customer in the file.
 */
function realOf(created: string, rows: { code: string; name: string; address: string }[]) {
  const business = words(created.split("-")[0]).join(" ");
  const hits = rows.filter((r) => words(r.name.split("-")[0]).join(" ") === business);
  return hits.length === 1 ? hits[0] : undefined;
}

async function main() {
  if (!file) throw new Error("Pass the customer-upload-template.xlsx path.");
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(file);
  const sheet = book.getWorksheet("Customers") ?? book.worksheets[0];
  const header = Array.from(sheet.getRow(1).values as unknown[], (v) => String(cell(v) ?? "").trim());
  const col = (name: string) => header.findIndex((h) => h.toLowerCase().startsWith(name.toLowerCase()));
  const [cCode, cName, cAddress, cCreditDays, cDistributor] = [col("Partner Code"), col("Partner Name"), col("Billing Address"), col("Credit Days"), col("Is Distributor")];
  const rows: { line: number; code: string; name: string; address: string }[] = [];
  sheet.eachRow((row, line) => {
    if (line === 1) return;
    const name = String(cell(row.getCell(cName).value) ?? "").trim();
    if (name) rows.push({ line, code: String(cell(row.getCell(cCode).value) ?? "").trim(), name, address: cAddress > 0 ? String(cell(row.getCell(cAddress).value) ?? "") : "" });
  });
  const unit = await db().businessUnit.findFirstOrThrow({ where: { name: UNIT }, select: { id: true } });
  const inDb = await db().customer.findMany({ where: { businessUnitId: unit.id }, select: { id: true, code: true, name: true, remarks: true, isDistributor: true } });
  const codes = new Set(inDb.map((c) => c.code));
  const missing = rows.filter((r) => !codes.has(r.code));
  console.log(`${rows.length} customers in the file, ${rows.length - missing.length} already in the database, ${missing.length} to create:`);
  for (const r of missing) console.log(`  + ${r.code} ${r.name}`);

  const created = inDb.filter((c) => c.remarks === IMPORT_REMARK);
  const merges = created.map((c) => ({ from: c, to: realOf(c.name, rows) }));
  console.log(`\n${created.length} ledger-import customers to merge into the file's customers:`);
  for (const m of merges) console.log(`  ${m.from.code} ${m.from.name}  →  ${m.to ? `${m.to.code} ${m.to.name}` : "NO MATCH"}`);
  if (merges.some((m) => !m.to)) throw new Error("Some ledger-import customers have no match in the file; nothing changed.");
  for (const m of merges) {
    const [orders, deliveries, outlets] = await Promise.all([db().salesOrder.count({ where: { customerId: m.from.id } }), db().salesDelivery.count({ where: { customerId: m.from.id } }), db().rtmOutlet.count({ where: { distributorId: m.from.id } })]);
    if (orders + deliveries + outlets) throw new Error(`${m.from.code} has sales orders, deliveries or outlets; merge it by hand.`);
  }
  // Bases the customer form can take: active Base Points right under an active Territory.
  const placed = await db().salesTerritoryNode.findMany({ where: { businessUnitId: unit.id, isActive: true, parent: { isActive: true, layer: { isTerritory: true } } }, select: { name: true } });
  const placedNames = new Set(placed.map((n) => n.name.trim().toLowerCase()));
  const cTerritory = col("Territory");
  const unplaced = new Set<string>();
  sheet.eachRow((row, line) => {
    const base = String(cell(row.getCell(cTerritory).value) ?? "").trim().toLowerCase();
    if (line > 1 && missing.some((r) => r.line === line) && base && !placedNames.has(base)) unplaced.add(base);
  });
  if (unplaced.size) console.log(`\nBase Points not under a Territory in Sales Setup (kept in Remarks): ${[...unplaced].join(", ")}`);
  if (!apply) return console.log("\nDRY RUN — nothing written. Run again with --apply.");

  // 1. Create the missing customers through the normal upload: only their rows, marked Is Distributor.
  if (missing.length) {
    const keep = new Set(missing.map((r) => r.line));
    for (let line = sheet.rowCount; line > 1; line--) if (!keep.has(line)) sheet.spliceRows(line, 1);
    // A Base ("Territory" column) the customer form cannot take (missing from Sales Setup, or
    // not under a Territory there) is kept in Remarks, to set on the Customer Profile later.
    const cBase = col("Territory");
    let cRemarks = col("Remarks");
    if (cRemarks < 1) {
      cRemarks = header.length;
      sheet.getRow(1).getCell(cRemarks).value = "Remarks / Notes";
    }
    sheet.eachRow((row, line) => {
      if (line === 1) return;
      if (cCreditDays > 0) row.getCell(cCreditDays).value = null; // the export put a date in Credit Days
      if (cDistributor > 0) row.getCell(cDistributor).value = "Yes";
      // The file's Sub Group "Kushtia" is under Khulna; the Kushtia distributors sit in "Kushtia+Chuadanga Base".
      const code = String(cell(row.getCell(cCode).value) ?? "").trim();
      if (SUB_GROUP_FIX[code]) row.getCell(col("Sub Group")).value = SUB_GROUP_FIX[code];
      const base = String(cell(row.getCell(cBase).value) ?? "").trim();
      if (base && unplaced.has(base.toLowerCase())) {
        row.getCell(cBase).value = null;
        row.getCell(cRemarks).value = `Base Point (Managerium): ${base}`;
      }
    });
    const result = await importCustomers(actor, new Uint8Array(await book.xlsx.writeBuffer()));
    console.log(`created ${result.created}`, result.errors.length ? result.errors : "", result.notes ?? "");
    if (result.errors.length) throw new Error("Some rows failed; fix them and run again (created rows are kept).");
  }

  // 2. Merge the ledger-import customers into the real ones.
  const byCode = new Map((await db().customer.findMany({ where: { businessUnitId: unit.id }, select: { id: true, code: true, name: true } })).map((c) => [c.code, c]));
  for (const m of merges) {
    const to = byCode.get(m.to!.code)!;
    const moved = await db().$transaction(async (tx) => {
      const lines = await tx.journalVoucherLine.updateMany({ where: { partnerType: "CUSTOMER", partnerId: m.from.id }, data: { partnerId: to.id, partnerName: to.name } });
      await tx.customer.delete({ where: { id: m.from.id } });
      return lines.count;
    });
    console.log(`  merged ${m.from.code} → ${to.code} (${moved} lines)`);
  }

  // 3. Everyone in the file is a distributor.
  const marked = await db().customer.updateMany({ where: { businessUnitId: unit.id, code: { in: rows.map((r) => r.code) }, isDistributor: false }, data: { isDistributor: true } });
  console.log(`marked ${marked.count} as Is Distributor`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => setTimeout(() => process.exit(), 100));
