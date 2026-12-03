/**
 * Creates the "Marinozz" business unit (and, optionally, its first office) in
 * the ERP, the same way Configuration › Company Profile › Business Unit does:
 * the unit is added to the company, and users with "all business units" /
 * "all offices" access get access to it.
 *
 * It only creates records. It never copies data from iPOS or anywhere else, and
 * it does nothing if a unit with the name already exists.
 *
 * DRY RUN by default: prints what it would create and changes nothing.
 *
 *   # preview
 *   npx tsx scripts/create-marinozz-business-unit.ts
 *
 *   # create (details come from env vars, never from this file)
 *   MARINOZZ_ADDRESS="..." MARINOZZ_CONTACT="..." MARINOZZ_EMAIL="..." \
 *     npx tsx scripts/create-marinozz-business-unit.ts --apply
 *
 * Options (env):
 *   MARINOZZ_NAME         unit name (default "Marinozz")
 *   MARINOZZ_COMPANY      company name; required when the database has more than one company
 *   MARINOZZ_ADDRESS      required with --apply
 *   MARINOZZ_CONTACT      required with --apply
 *   MARINOZZ_EMAIL        required with --apply
 *   MARINOZZ_OFFICE       also create an office with this name (e.g. "Marinozz Outlet")
 *   MARINOZZ_OFFICE_CODE  optional office code (max 20 chars)
 *   MARINOZZ_WAREHOUSE    also create a warehouse with this name in the office (needs MARINOZZ_OFFICE)
 *
 * After it runs: set up the outlet's warehouse, items and price, then POS ›
 * Setup (counters, discounts, VAT) for the new unit in the app.
 */
import "dotenv/config";
import { db } from "../src/lib/prisma/client";
import { grantToAllAccessUsers } from "../src/features/configuration/entity-master-data/employee/server/org-access-all";

const apply = process.argv.includes("--apply");
const env = (key: string) => (process.env[key] ?? "").trim();

const name = env("MARINOZZ_NAME") || "Marinozz";
const companyName = env("MARINOZZ_COMPANY");
const address = env("MARINOZZ_ADDRESS");
const contactNumber = env("MARINOZZ_CONTACT");
const email = env("MARINOZZ_EMAIL");
const officeName = env("MARINOZZ_OFFICE");
const officeCode = env("MARINOZZ_OFFICE_CODE");
const warehouseName = env("MARINOZZ_WAREHOUSE");

function fail(message: string): never {
  console.error(`\n✖ ${message}\n`);
  process.exit(1);
}

async function main() {
  if (name.length > 150) fail("MARINOZZ_NAME is longer than 150 characters.");
  if (officeCode.length > 20) fail("MARINOZZ_OFFICE_CODE is longer than 20 characters.");
  if (warehouseName && !officeName) fail("Set MARINOZZ_OFFICE to say which office the warehouse belongs to.");
  if (warehouseName.length > 150) fail("MARINOZZ_WAREHOUSE is longer than 150 characters.");
  if (apply) {
    if (!address || !contactNumber || !email) fail("Set MARINOZZ_ADDRESS, MARINOZZ_CONTACT and MARINOZZ_EMAIL to create the unit.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail("MARINOZZ_EMAIL is not a valid email address.");
    if (address.length > 500 || contactNumber.length > 30 || email.length > 254) fail("Address, contact or email is too long.");
  }

  const companies = await db().company.findMany({
    where: companyName ? { name: { equals: companyName, mode: "insensitive" } } : {},
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  if (companies.length === 0) fail(companyName ? `No company named "${companyName}".` : "The database has no company.");
  if (companies.length > 1) fail(`Several companies exist (${companies.map((c) => c.name).join(", ")}). Set MARINOZZ_COMPANY to choose one.`);
  const company = companies[0];

  const existing = await db().businessUnit.findFirst({
    where: { companyId: company.id, name: { equals: name, mode: "insensitive" } },
    select: { id: true, name: true, _count: { select: { offices: true } } },
  });

  console.log(`\nCompany:        ${company.name}`);
  console.log(`Business unit:  ${name}${existing ? `  (already exists: ${existing.id}, ${existing._count.offices} office(s))` : "  (new)"}`);
  if (officeName) console.log(`Office:         ${officeName}${officeCode ? ` [${officeCode}]` : ""}`);
  if (warehouseName) console.log(`Warehouse:      ${warehouseName}`);
  console.log(`Mode:           ${apply ? "APPLY (writes to the database)" : "DRY RUN (no changes)"}\n`);

  if (existing && !officeName) {
    console.log("Nothing to do: the business unit already exists.");
    return;
  }
  if (!apply) {
    console.log("Dry run only. Re-run with --apply (and the MARINOZZ_* env vars) to create it.");
    return;
  }

  const result = await db().$transaction(async (tx) => {
    let unitId = existing?.id;
    if (!unitId) {
      const unit = await tx.businessUnit.create({ data: { companyId: company.id, name, address, contactNumber, email }, select: { id: true } });
      await grantToAllAccessUsers(tx, { businessUnitId: unit.id });
      unitId = unit.id;
    }
    let officeId: string | null = null;
    if (officeName) {
      const office = await tx.office.findFirst({ where: { businessUnitId: unitId, name: { equals: officeName, mode: "insensitive" } }, select: { id: true } });
      if (office) officeId = office.id;
      else {
        const created = await tx.office.create({
          data: { businessUnitId: unitId, name: officeName, code: officeCode || null, address, email, phone: contactNumber },
          select: { id: true },
        });
        await grantToAllAccessUsers(tx, { officeId: created.id });
        officeId = created.id;
      }
    }
    let warehouseId: string | null = null;
    if (officeId && warehouseName) {
      const warehouse = await tx.warehouse.findFirst({ where: { officeId, name: { equals: warehouseName, mode: "insensitive" } }, select: { id: true } });
      if (warehouse) warehouseId = warehouse.id;
      else {
        const created = await tx.warehouse.create({ data: { officeId, name: warehouseName }, select: { id: true } });
        await grantToAllAccessUsers(tx, { warehouseId: created.id });
        warehouseId = created.id;
      }
    }
    return { unitId, officeId, warehouseId };
  });

  console.log(`✔ Business unit: ${result.unitId}`);
  if (result.officeId) console.log(`✔ Office:        ${result.officeId}`);
  if (result.warehouseId) console.log(`✔ Warehouse:     ${result.warehouseId}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db().$disconnect();
  });
