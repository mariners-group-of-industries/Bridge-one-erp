/**
 * sync-customers-from-excel.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Makes the Mariners Group customers match a customer list from Managerium
 * (columns: Customer Code, Customer Code (Partner Code), Customer Name, Customer Group, …).
 * Every customer of the file is a distributor.
 *
 *  1. A customer of the file already in the database (same Partner Code): its name
 *     and customer group are set from the file, and it is marked Is Distributor.
 *  2. A customer of the file not in the database: created with the office and type of a
 *     customer of the same group, marked Is Distributor (address, Sub Group, Base: set by hand).
 *     With no distributor in the database: the --office office (default HO-Sales and
 *     Marketing) and type GENERAL.
 *  3. A customer in the database not in the file: deleted, only if nothing refers to
 *     it (no orders, deliveries, ledger lines, outlets …); otherwise it is reported.
 *
 * Ledger vouchers, sales orders and Base Points of kept customers are not touched.
 * DRY RUN unless --apply.
 *
 * USAGE (from frontend/):
 *   npx esbuild scripts/sync-customers-from-excel.ts --bundle --platform=node --format=cjs --packages=external \
 *     --define:import.meta.url=__u --banner:js="const __u = require('url').pathToFileURL(__filename).href;" \
 *     --outfile=node_modules/.cache/sync-customers-from-excel.cjs
 *   node --env-file=.env node_modules/.cache/sync-customers-from-excel.cjs "<file.xlsx>" [--apply]
 * ─────────────────────────────────────────────────────────────────────────────
 */
import "dotenv/config";
import ExcelJS from "exceljs";
import { db } from "../src/lib/prisma/client";

const UNIT = "Mariners Group";
/** Group names of the file spelled differently from the ones the customers use. */
const GROUP_ALIAS: Record<string, string> = { "barisal division": "Barishal Division" };
const file = process.argv.slice(2).find((arg) => !arg.startsWith("--"));
const apply = process.argv.includes("--apply");
/** Office of new customers when the database has no distributor to take it from. */
const officeName = process.argv.find((a) => a.startsWith("--office="))?.slice(9) ?? "HO-Sales and Marketing";

const cell = (v: unknown): unknown => (v && typeof v === "object" && "result" in v ? (v as { result: unknown }).result : v && typeof v === "object" && "text" in v ? (v as { text: unknown }).text : v);
const clean = (v: unknown) => String(cell(v) ?? "").replace(/\s+/g, " ").trim();

async function main() {
  if (!file) throw new Error("Pass the .xlsx path.");
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(file);
  const sheet = book.worksheets[0];
  // The header row: the one with "Customer Name".
  let headerRow = 0;
  sheet.eachRow((row, n) => {
    if (!headerRow && (row.values as unknown[]).some((v) => clean(v).toLowerCase() === "customer name")) headerRow = n;
  });
  if (!headerRow) throw new Error("No header row with \"Customer Name\".");
  const header = Array.from(sheet.getRow(headerRow).values as unknown[], (v) => clean(v).toLowerCase());
  const codeCols = header.flatMap((h, i) => (h === "customer code" ? [i] : []));
  const cCode = codeCols[codeCols.length - 1]; // the long Partner Code is the last "Customer Code"
  const [cName, cGroup] = [header.indexOf("customer name"), header.indexOf("customer group")];
  const rows: { code: string; name: string; group: string }[] = [];
  sheet.eachRow((row, n) => {
    if (n <= headerRow) return;
    const name = clean(row.getCell(cName).value);
    if (name) rows.push({ code: clean(row.getCell(cCode).value), name, group: clean(row.getCell(cGroup).value) });
  });
  if (new Set(rows.map((r) => r.code)).size !== rows.length) throw new Error("A Partner Code is in the file twice.");

  const unit = await db().businessUnit.findFirstOrThrow({ where: { name: UNIT }, select: { id: true } });
  const [customers, groups] = await Promise.all([
    db().customer.findMany({ where: { businessUnitId: unit.id }, include: { customerGroup: { select: { name: true } } } }),
    db().customerGroup.findMany({ where: { businessUnitId: unit.id, parentId: null }, select: { id: true, name: true } }),
  ]);
  const groupId = (name: string) => {
    const want = (GROUP_ALIAS[name.toLowerCase()] ?? name).toLowerCase();
    return groups.find((g) => g.name.toLowerCase() === want)?.id;
  };
  const byCode = new Map(customers.map((c) => [c.code, c]));
  const fileCodes = new Set(rows.map((r) => r.code));

  const updates = rows.flatMap((r) => {
    const c = byCode.get(r.code);
    if (!c) return [];
    const gid = groupId(r.group);
    if (r.group && !gid) throw new Error(`No customer group "${r.group}" (${r.code}).`);
    const changes: string[] = [];
    if (c.name !== r.name) changes.push(`name "${c.name}" → "${r.name}"`);
    if (gid && c.customerGroupId !== gid) changes.push(`group "${c.customerGroup?.name ?? "—"}" → "${r.group}"`);
    if (!c.isDistributor) changes.push("Is Distributor");
    return changes.length ? [{ c, r, gid, changes }] : [];
  });
  const creates = rows.filter((r) => !byCode.has(r.code));
  const extras = customers.filter((c) => !fileCodes.has(c.code));

  console.log(`${rows.length} customers in the file; ${customers.length} in the database.\n`);
  console.log(`UPDATE ${updates.length}:`);
  for (const u of updates) console.log(`  ${u.r.code}  ${u.changes.join("; ")}`);
  console.log(`\nCREATE ${creates.length}:`);
  for (const r of creates) console.log(`  + ${r.code}  ${r.name}  (${r.group})`);

  // What refers to each customer not in the file.
  const refs = async (id: string) => {
    const counts = await Promise.all([
      db().salesOrder.count({ where: { customerId: id } }),
      db().salesDelivery.count({ where: { customerId: id } }),
      db().salesCollection.count({ where: { customerId: id } }),
      db().salesReturn.count({ where: { customerId: id } }),
      db().salesQuotation.count({ where: { customerId: id } }),
      db().salesBill.count({ where: { customerId: id } }),
      db().journalVoucherLine.count({ where: { partnerType: "CUSTOMER", partnerId: id } }),
      db().rtmOutlet.count({ where: { distributorId: id } }),
      db().rtmOrder.count({ where: { distributorId: id } }),
      db().rtmDelivery.count({ where: { distributorId: id } }),
      db().rtmStockEntry.count({ where: { distributorId: id } }),
      db().customerPriceSetup.count({ where: { customerId: id } }),
      db().productionOrder.count({ where: { customerId: id } }),
    ]);
    return counts.reduce((a, b) => a + b, 0);
  };
  const deletes: typeof extras = [];
  console.log(`\nNOT IN THE FILE ${extras.length}:`);
  for (const c of extras) {
    const n = await refs(c.id);
    if (n) console.log(`  ! ${c.code}  ${c.name}  — kept: ${n} records refer to it`);
    else {
      deletes.push(c);
      console.log(`  - ${c.code}  ${c.name}  — delete`);
    }
  }
  const office = await db().office.findFirst({ where: { businessUnitId: unit.id, name: officeName }, select: { id: true } });
  if (!office) throw new Error(`No office "${officeName}" in ${UNIT}.`);
  const fallback = { officeId: office.id as string | null, customerType: "GENERAL" as const };
  if (creates.length && !customers.some((c) => c.isDistributor)) console.log(`\nNo distributor in the database: new customers go to office "${officeName}", type GENERAL.`);
  if (!apply) return console.log("\nDRY RUN — nothing written. Run again with --apply.");

  await db().$transaction(async (tx) => {
    for (const u of updates) await tx.customer.update({ where: { id: u.c.id }, data: { name: u.r.name, ...(u.gid ? { customerGroupId: u.gid } : {}), isDistributor: true } });
    for (const r of creates) {
      const gid = groupId(r.group);
      // Only the office and type of another distributor of the same group: never its
      // billing name / phone, district, thana, territory, sub group, price list or Base.
      // With no distributor in the database yet: the --office office and the default type.
      const like = customers.find((c) => c.customerGroupId === gid && c.isDistributor) ?? customers.find((c) => c.isDistributor) ?? fallback;
      await tx.customer.create({
        data: { businessUnitId: unit.id, officeId: like.officeId, customerType: like.customerType, code: r.code, name: r.name, billingName: r.name, customerGroupId: gid ?? null, isDistributor: true, remarks: "Created from a Managerium customer list: set the address, Sub Group and Base on the Customer Profile." },
      });
    }
    for (const c of deletes) {
      await tx.customerAddress.deleteMany({ where: { customerId: c.id } });
      await tx.customerAttachment.deleteMany({ where: { customerId: c.id } });
      await tx.customer.delete({ where: { id: c.id } });
    }
  }, { timeout: 120_000 });
  console.log(`\nDone: ${updates.length} updated, ${creates.length} created, ${deletes.length} deleted.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => setTimeout(() => process.exit(), 100));
