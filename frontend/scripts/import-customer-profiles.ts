/**
 * import-customer-profiles.ts
 * Fills Customer Profiles from the app's customer upload template (.xlsx):
 *  - a customer already in the database (same Partner Code) keeps every field it has and
 *    takes the file's Mobile Number as Billing Phone No, Base (Territory / Sub Group / Partner Group from Sales Setup),
 *    Partner Group / Sub Group (when no Base), Billing Address and other filled columns;
 *  - a customer not in the database is created;
 *  - Shipping Details: one row with the same address as billing (when it has none).
 * "Credit Days" is used only when it is a whole number of days. DRY RUN unless --apply.
 * USAGE (from frontend/): npx tsx scripts/import-customer-profiles.ts "<file.xlsx>" [--apply]
 */
import "dotenv/config";
import ExcelJS from "exceljs";
import { db } from "../src/lib/prisma/client";
import { ALL_PERMISSIONS, type Actor } from "../src/lib/auth/actor";
import { FULL_ACCESS } from "../src/lib/permissions/registry";
import { createCustomer, getCustomer, getFormOptions, updateCustomer } from "../src/features/configuration/entity-master-data/customer/server/customer.service";
import { matchKey, resolveBase } from "../src/features/configuration/entity-master-data/customer/server/customer-excel";
import type { CustomerInput } from "../src/features/configuration/entity-master-data/customer/schemas/customer.schema";

const file = process.argv.slice(2).find((a) => !a.startsWith("--"));
const apply = process.argv.includes("--apply");
const text = (v: unknown): string => {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const x = v && typeof v === "object" ? ((v as { result?: unknown }).result ?? (v as { text?: unknown }).text ?? (v as { richText?: { text: string }[] }).richText?.map((r) => r.text).join("")) : v;
  return String(x ?? "").replace(/\s+/g, " ").trim();
};
const same = (a: string, b: string) => matchKey(a) === matchKey(b);
/** Partner Codes to leave out (e.g. customers deleted on purpose): --skip=CODE1,CODE2 */
const skip = new Set((process.argv.find((a) => a.startsWith("--skip="))?.slice(7) ?? "").split(",").filter(Boolean));

async function main() {
  if (!file) throw new Error("Pass the .xlsx path.");
  const master = await db().user.findFirst({ where: { isMaster: true }, select: { id: true, name: true } });
  if (!master) throw new Error("No master user.");
  const actor: Actor = { id: master.id, name: master.name, role: "ADMIN", isMaster: true, permissions: new Set(ALL_PERMISSIONS), companyScope: "ALL", grants: FULL_ACCESS };

  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(file);
  const sheet = book.getWorksheet("Customers") ?? book.worksheets[0];
  const head = (sheet.getRow(1).values as unknown[]).map((v) => text(v).toLowerCase().replace(/\s*\*$/, ""));
  const rows: { n: number; get: (h: string) => string }[] = [];
  sheet.eachRow((row, n) => {
    if (n === 1) return;
    const get = (h: string) => { const i = head.indexOf(h); return i > 0 ? text(row.getCell(i).value) : ""; };
    if (get("partner name") && !skip.has(get("partner code"))) rows.push({ n, get });
  });

  const options = await getFormOptions(actor);
  const report = { updated: 0, created: 0, errors: [] as string[], notes: [] as string[] };
  for (const { n, get } of rows) {
    const label = `row ${n} ${get("partner code")} ${get("partner name")}`;
    try {
      const office = options.offices.find((o) => same(o.name, get("office")));
      if (!office) throw new Error(`Office "${get("office")}" not found.`);
      const unit = office.businessUnitId;
      const baseName = get("base") || get("territory");
      let base: ReturnType<typeof resolveBase> | undefined;
      if (baseName) {
        try { base = resolveBase(options, unit, baseName, get("sub group")); } catch (e) { report.notes.push(`${label}: ${(e as Error).message} Base left empty.`); }
      }
      // Without a Base, the file's Partner Group / Sub Group, only when they exist already.
      let groupId = base?.groupId ?? "";
      let subGroupId = base?.subGroupId ?? "";
      if (!groupId && get("partner group")) {
        const groups = [...options.groups, ...options.otherGroups].filter((g) => g.businessUnitId === unit);
        const group = groups.find((g) => !g.parentId && same(g.name, get("partner group")));
        const sub = group && groups.find((g) => g.parentId === group.id && same(g.name, get("sub group")));
        groupId = group?.id ?? "";
        subGroupId = sub?.id ?? "";
        if (!group) report.notes.push(`${label}: Partner Group "${get("partner group")}" not found; left as is.`);
      }
      const creditDays = /^\d{1,4}$/.test(get("credit days")) ? get("credit days") : "";
      const address = get("billing address");

      const existing = await db().customer.findFirst({ where: { businessUnitId: unit, code: get("partner code") }, select: { id: true } });
      if (existing) {
        const dto = await getCustomer(actor, existing.id);
        const { id: _id, attachments: _a, ...current } = dto;
        const input: CustomerInput = {
          ...current,
          name: get("partner name") || current.name,
          // The file's number is the Billing Phone No (Other Phone No is left as it is).
          mobile: current.mobile,
          email: get("email") || current.email,
          groupId: groupId || current.groupId,
          subGroupId: groupId ? subGroupId : current.subGroupId,
          territoryId: base?.territoryId || current.territoryId,
          basePointId: base ? base.basePointId : current.basePointId,
          creditDays: creditDays || current.creditDays,
          creditLimit: get("credit limit") || current.creditLimit,
          billingName: current.billingName || get("partner name"),
          billingAddress: address || current.billingAddress,
          contactPerson: get("contact person") || current.contactPerson,
          contactNo: get("contact no") || get("mobile number") || current.contactNo,
          remarks: get("remarks / notes") || current.remarks,
          // Shipping address = billing address.
          shipping: current.shipping.length ? current.shipping : address ? [{ address }] : [],
        };
        if (apply) await updateCustomer(actor, existing.id, input);
        report.updated += 1;
      } else {
        const input: CustomerInput = {
          officeId: office.id, name: get("partner name"), code: get("partner code"), mobile: "", email: get("email"),
          groupId, subGroupId, creditDays, creditLimit: get("credit limit"), territoryId: base?.territoryId ?? "", basePointId: base?.basePointId ?? "",
          billingName: get("partner name"), billingAddress: address, contactPerson: get("contact person"), contactNo: get("contact no") || get("mobile number"), remarks: get("remarks / notes"),
          shipping: address ? [{ address }] : [],
        } as CustomerInput;
        if (apply) await createCustomer(actor, input);
        report.created += 1;
        report.notes.push(`${label}: new customer${apply ? " created" : " (would be created)"}.`);
      }
    } catch (e) {
      report.errors.push(`${label}: ${(e as Error).message}`);
    }
  }
  console.log(apply ? "APPLIED" : "DRY RUN", JSON.stringify({ updated: report.updated, created: report.created }, null, 0));
  for (const line of report.notes) console.log("NOTE", line);
  for (const line of report.errors) console.log("ERROR", line);
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
