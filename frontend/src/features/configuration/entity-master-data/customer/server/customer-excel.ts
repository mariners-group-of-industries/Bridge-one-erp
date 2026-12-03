import ExcelJS from "exceljs";
import { cellText, describe, parseFlag } from "@/features/configuration/entity-master-data/supplier/server/supplier-excel";
import { AppError } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import {
  CUSTOMER_FLAGS,
  GENDERS,
  MARITAL_STATUSES,
  MAX_CUSTOMER_IMPORT_ROWS,
  type CustomerFilters,
  type CustomerFlag,
  type CustomerFormOptions,
  type CustomerImportResult,
  type CustomerInput,
} from "../schemas/customer.schema";
import { createCustomer, customerWhere, getFormOptions } from "./customer.service";
import { loadWorkbook } from "@/lib/excel/load-workbook";

/**
 * Bulk upload of customers from Excel. One row per customer; dropdown fields are
 * matched by name (sales representative by code or name). Shipping details are
 * added in the form afterwards.
 */

const COLUMNS = [
  { key: "code", header: "Partner Code", width: 14 },
  { key: "name", header: "Partner Name *", width: 30 },
  { key: "office", header: "Office *", width: 22 },
  { key: "mobile", header: "Mobile Number *", width: 16 },
  { key: "email", header: "Email", width: 24 },
  { key: "group", header: "Partner Group", width: 18 },
  { key: "subGroup", header: "Sub Group", width: 18 },
  { key: "creditDays", header: "Credit Days", width: 12 },
  { key: "creditLimit", header: "Credit Limit", width: 14 },
  { key: "territory", header: "Base", width: 16 },
  { key: "salesPerson", header: "Default Sales Representative", width: 26 },
  { key: "tolerancePercent", header: "Tolerance %", width: 12 },
  { key: "binNumber", header: "BIN Number", width: 16 },
  { key: "priceType", header: "Price Type", width: 16 },
  { key: "tcsPercent", header: "TCS %", width: 10 },
  { key: "vatRegistrationNo", header: "VAT Reg No (Central)", width: 20 },
  { key: "tinNumber", header: "TIN Number", width: 16 },
  { key: "tradeLicenseNo", header: "Trade License Number", width: 20 },
  { key: "maritalStatus", header: "Marital Status", width: 14 },
  { key: "marriageDate", header: "Marriage Date (YYYY-MM-DD)", width: 22 },
  { key: "birthDate", header: "Birth Date (YYYY-MM-DD)", width: 20 },
  { key: "gender", header: "Gender", width: 10 },
  { key: "nidNumber", header: "NID Number", width: 18 },
  ...CUSTOMER_FLAGS.map((flag) => ({ key: flag.key, header: flag.label, width: Math.max(10, flag.label.length + 2) })),
  { key: "billingAddress", header: "Billing Address", width: 34 },
  { key: "district", header: "District", width: 16 },
  { key: "thana", header: "Thana", width: 16 },
  { key: "contactPerson", header: "Contact Person", width: 20 },
  { key: "contactNo", header: "Contact No", width: 16 },
  { key: "taxBracket", header: "Tax Bracket", width: 16 },
  { key: "remarks", header: "Remarks / Notes", width: 30 },
] as const;

type ColumnKey = (typeof COLUMNS)[number]["key"];
/** Headers used before a column was renamed, so sheets saved earlier still import. */
const OLD_HEADERS: Record<string, ColumnKey> = { territory: "territory" };
const normal = (value: string) => value.trim().toLowerCase().replace(/\s*\*$/, "");

/**
 * How names from the sheet are compared with names in the ERP: case, spacing
 * and "&" vs "and" do not matter ("HO-Sales & Marketing" = "HO-Sales and Marketing").
 */
export function matchKey(value: string) {
  return value
    .toLowerCase()
    .replace(/\s*&\s*/g, " and ")
    .replace(/\s*([-/,.()])\s*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/** Sales Setup names often end in " Base" (shown without it): match with or without. */
const baseKey = (value: string) => matchKey(value).replace(/ (base|teritorry|territory)$/, "");

export type ResolvedBase = { basePointId: string; territoryId: string; groupId: string; subGroupId: string };

/**
 * The sheet's Base column, matched the way the form picks it: a Base Point first
 * (the layer below Territory), else a Territory. Territory, Sub Group and Partner
 * Group then come from Sales Setup, so old group names in the sheet do not matter.
 * `hint` (the Sub Group cell) only settles a Base Point name used in two territories.
 */
export function resolveBase(
  options: Pick<CustomerFormOptions, "basePoints" | "territories" | "groups">,
  unit: string,
  value: string,
  hint: string,
): ResolvedBase {
  const groupsFor = (territoryId: string) => {
    const sub = options.groups.find((g) => g.businessUnitId === unit && g.parentId && g.territoryId === territoryId);
    return { groupId: sub?.parentId ?? "", subGroupId: sub?.id ?? "" };
  };
  const territoryName = (id: string) => options.territories.find((t) => t.id === id)?.name ?? "";

  let points = options.basePoints.filter((p) => p.businessUnitId === unit && matchKey(p.name) === matchKey(value));
  if (points.length > 1 && hint) {
    const narrowed = points.filter((p) => baseKey(territoryName(p.territoryId)).includes(baseKey(hint)));
    if (narrowed.length > 0) points = narrowed;
  }
  if (points.length > 1) {
    throw new Error(`Base "${value}" is in several territories (${points.map((p) => territoryName(p.territoryId)).join(", ")}). Put the territory in Sub Group.`);
  }
  if (points.length === 1) {
    const point = points[0];
    return { basePointId: point.id, territoryId: point.territoryId, ...groupsFor(point.territoryId) };
  }

  const territory = options.territories.find((t) => t.businessUnitId === unit && baseKey(t.name) === baseKey(value));
  if (territory) return { basePointId: "", territoryId: territory.id, ...groupsFor(territory.id) };
  throw new Error(`Base "${value}" not found under any Territory in Sales Setup.`);
}

export async function customerImportTemplate(): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Customers", { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = COLUMNS.map((column) => ({ ...column }));
  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: "FF1E3A8A" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDBEAFE" } };

  const help = workbook.addWorksheet("Instructions");
  help.columns = [{ width: 110 }];
  [
    "One row per customer on the Customers sheet. Columns marked * are required.",
    "Office, Partner Group, Sub Group, Base, Price Type, District, Thana and Tax Bracket must match existing names (case does not matter).",
    "Base: a Base Point (or Territory) from Sales Setup. With a Base, Territory, Sub Group and Partner Group are filled from Sales Setup.",
    "Default Sales Representative: the representative's code or name.",
    "Leave Partner Code empty to have a code generated (CUST-00001 …).",
    `Marital Status: ${MARITAL_STATUSES.join(", ")}. Gender: ${GENDERS.join(", ")}. Dates as YYYY-MM-DD.`,
    "Yes/No columns accept Yes, No, Y, N, True, False, 1 or 0; empty means No.",
    "Shipping details (outlets) are added in the form after upload.",
  ].forEach((line) => help.addRow([line]));
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

export async function importCustomers(actor: Actor, bytes: Uint8Array): Promise<CustomerImportResult> {
  const workbook = await loadWorkbook(bytes);
  const sheet = workbook.getWorksheet("Customers") ?? workbook.worksheets[0];
  if (!sheet) throw new AppError(400, "VALIDATION_ERROR", "The workbook has no sheets.");

  const headerIndex = new Map<ColumnKey, number>();
  sheet.getRow(1).eachCell((cell, column) => {
    const text = normal(cellText(cell.value));
    const match = COLUMNS.find((c) => normal(c.header) === text || OLD_HEADERS[text] === c.key);
    if (match) headerIndex.set(match.key, column);
  });
  for (const required of ["name", "office", "mobile"] as const) {
    if (!headerIndex.has(required)) {
      const header = COLUMNS.find((c) => c.key === required)!.header;
      throw new AppError(400, "VALIDATION_ERROR", `Column "${header}" is missing. Use the template.`);
    }
  }

  const rows: { row: number; get: (k: ColumnKey) => string }[] = [];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const get = (k: ColumnKey) => {
      const column = headerIndex.get(k);
      return column ? cellText(row.getCell(column).value) : "";
    };
    if (COLUMNS.every((c) => get(c.key) === "")) return;
    rows.push({ row: rowNumber, get });
  });
  if (rows.length === 0) throw new AppError(400, "VALIDATION_ERROR", "The sheet has no customer rows.");
  if (rows.length > MAX_CUSTOMER_IMPORT_ROWS) {
    throw new AppError(400, "VALIDATION_ERROR", `Upload at most ${MAX_CUSTOMER_IMPORT_ROWS} customers per file.`);
  }

  const options = await getFormOptions(actor);
  const same = (a: string, b: string) => matchKey(a) === matchKey(b);
  const result: CustomerImportResult = { created: 0, errors: [] };

  // Partner groups and sub groups named in the file but not set up yet are created
  // (per business unit). Names are unique per business unit across both levels.
  // A group matches by its Sales Setup name (options.groups) or its stored name, old groups included.
  const stored = await db().customerGroup.findMany({
    where: { businessUnitId: { in: [...new Set(options.offices.map((office) => office.businessUnitId))] } },
    select: { id: true, name: true, businessUnitId: true, parentId: true },
  });
  const groups = [...options.groups, ...stored];
  const createdGroups: string[] = [];
  const createdSubGroups: string[] = [];
  async function partnerGroup(unit: string, name: string) {
    if (!name) return undefined;
    const named = groups.filter((g) => g.businessUnitId === unit && same(g.name, name));
    const existing = named.find((g) => !g.parentId) ?? named[0];
    if (existing) {
      if (existing.parentId) {
        const parent = groups.find((g) => g.id === existing.parentId);
        throw new Error(`"${name}" is a Sub Group${parent ? ` of "${parent.name}"` : ""}, not a Partner Group.`);
      }
      return existing;
    }
    const created = await db().customerGroup.create({ data: { businessUnitId: unit, name: name.trim() }, select: { id: true, name: true, businessUnitId: true, parentId: true } });
    groups.push(created);
    createdGroups.push(created.name);
    return created;
  }
  async function subGroupOf(unit: string, parent: { id: string; name: string }, name: string) {
    if (!name) return undefined;
    const named = groups.filter((g) => g.businessUnitId === unit && same(g.name, name));
    const existing = named.find((g) => g.parentId === parent.id) ?? named[0];
    if (existing) {
      if (existing.parentId === parent.id) return existing;
      const owner = groups.find((g) => g.id === existing.parentId);
      throw new Error(
        owner ? `Sub Group "${name}" belongs to "${owner.name}", not "${parent.name}".` : `"${name}" is a Partner Group, not a Sub Group.`,
      );
    }
    const created = await db().customerGroup.create({
      data: { businessUnitId: unit, name: name.trim(), parentId: parent.id },
      select: { id: true, name: true, businessUnitId: true, parentId: true },
    });
    groups.push(created);
    createdSubGroups.push(`${created.name} (${parent.name})`);
    return created;
  }

  for (const { row, get } of rows) {
    try {
      const office = options.offices.find((o) => same(o.name, get("office")));
      if (!office) throw new Error(get("office") ? `Office "${get("office")}" not found.` : "Office is required.");
      const unit = office.businessUnitId;

      const find = <T extends { name: string }>(list: T[], label: string, value: string, extra: (item: T) => boolean) => {
        if (!value) return undefined;
        const found = list.find((item) => same(item.name, value) && extra(item));
        if (!found) throw new Error(`${label} "${value}" not found.`);
        return found;
      };
      // With a Base, Sales Setup decides Territory, Sub Group and Partner Group.
      const base = get("territory") ? resolveBase(options, unit, get("territory"), get("subGroup")) : undefined;
      let groupId = base?.groupId ?? "";
      let subGroupId = base?.subGroupId ?? "";
      if (!groupId) {
        if (get("subGroup") && !get("group")) throw new Error("Sub Group needs a Partner Group.");
        const group = await partnerGroup(unit, get("group"));
        const subGroup = group && !base ? await subGroupOf(unit, group, get("subGroup")) : undefined;
        groupId = group?.id ?? "";
        subGroupId = subGroup?.id ?? "";
      }
      const priceList = find(options.priceLists, "Price Type", get("priceType"), (p) => p.businessUnitId === unit);
      const taxBracket = find(options.taxBrackets, "Tax Bracket", get("taxBracket"), (t) => t.businessUnitId === unit);
      const district = find(options.districts, "District", get("district"), () => true);
      const thana = find(options.thanas, "Thana", get("thana"), (t) => t.districtId === district?.id);
      let salesPersonId = "";
      if (get("salesPerson")) {
        const rep = options.salesPersons.find(
          (p) => p.businessUnitId === unit && (same(p.code, get("salesPerson")) || same(p.name, get("salesPerson"))),
        );
        if (!rep) throw new Error(`Sales representative "${get("salesPerson")}" not found.`);
        salesPersonId = rep.id;
      }

      const pickFrom = <T extends string>(list: readonly T[], label: string, value: string): T | "" => {
        if (!value) return "";
        const found = list.find((item) => same(item, value));
        if (!found) throw new Error(`${label}: use ${list.join(", ")}.`);
        return found;
      };

      const flags = Object.fromEntries(
        CUSTOMER_FLAGS.map((flag) => [flag.key, parseFlag(get(flag.key), flag.label)]),
      ) as Record<CustomerFlag, boolean>;

      const input: CustomerInput = {
        officeId: office.id,
        name: get("name"),
        code: get("code"),
        mobile: get("mobile"),
        email: get("email"),
        groupId,
        subGroupId,
        creditDays: get("creditDays"),
        creditLimit: get("creditLimit"),
        territoryId: base?.territoryId ?? "",
        basePointId: base?.basePointId ?? "",
        salesPersonId,
        tolerancePercent: get("tolerancePercent"),
        binNumber: get("binNumber"),
        priceListId: priceList?.id ?? "",
        tcsPercent: get("tcsPercent"),
        vatRegistrationNo: get("vatRegistrationNo"),
        tinNumber: get("tinNumber"),
        tradeLicenseNo: get("tradeLicenseNo"),
        maritalStatus: pickFrom(MARITAL_STATUSES, "Marital Status", get("maritalStatus")),
        marriageDate: get("marriageDate"),
        birthDate: get("birthDate"),
        gender: pickFrom(GENDERS, "Gender", get("gender")),
        nidNumber: get("nidNumber"),
        ...flags,
        // The template has no billing name column: invoices use the partner name.
        billingName: get("name"),
        billingAddress: get("billingAddress"),
        districtId: district?.id ?? "",
        thanaId: thana?.id ?? "",
        contactPerson: get("contactPerson"),
        contactNo: get("contactNo"),
        taxBracketId: taxBracket?.id ?? "",
        remarks: get("remarks"),
        shipping: [],
      };
      await createCustomer(actor, input);
      result.created += 1;
    } catch (error) {
      result.errors.push({ row, message: describe(error) });
    }
  }
  const notes: string[] = [];
  if (createdGroups.length) notes.push(`Partner Groups created: ${createdGroups.join(", ")}.`);
  if (createdSubGroups.length) notes.push(`Sub Groups created: ${createdSubGroups.join(", ")}.`);
  if (notes.length) result.notes = notes;
  return result;
}

const EXPORT_LIMIT = 50_000;
const day = (value: Date | null) => (value ? value.toISOString().slice(0, 10) : "");

/**
 * Every customer matching the list filters as Excel, with the bulk upload
 * columns (so the file can be edited and uploaded as new customers) followed by
 * Status, Territory, Billing Name and Create Date.
 */
export async function exportCustomers(actor: Actor, filters: CustomerFilters): Promise<Uint8Array> {
  const where = customerWhere(actor, filters);
  const total = await db().customer.count({ where });
  if (total > EXPORT_LIMIT) throw new AppError(400, "VALIDATION_ERROR", `That is ${total} customers; narrow the filters (at most ${EXPORT_LIMIT}).`);
  const records = await db().customer.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    include: {
      office: { select: { name: true } },
      customerGroup: { select: { name: true } },
      subGroup: { select: { name: true } },
      territory: { select: { name: true } },
      basePoint: { select: { name: true } },
      salesPerson: { select: { code: true, name: true } },
      priceList: { select: { name: true } },
      district: { select: { name: true } },
      thana: { select: { name: true } },
      taxBracket: { select: { name: true } },
    },
  });

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Customers", { views: [{ state: "frozen", ySplit: 1 }] });
  const extra = [
    { key: "status", header: "Status", width: 10 },
    { key: "territoryName", header: "Territory", width: 22 },
    { key: "billingName", header: "Partner Billing Name", width: 30 },
    { key: "createdAt", header: "Create Date", width: 12 },
  ];
  sheet.columns = [...COLUMNS, ...extra].map((column) => ({ ...column }));
  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: "FF1E3A8A" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDBEAFE" } };

  const yesNo = (value: boolean) => (value ? "Yes" : "No");
  const decimal = (value: { toString(): string } | null) => (value === null ? "" : Number(value.toString()));
  for (const c of records) {
    sheet.addRow({
      code: c.code,
      name: c.name,
      office: c.office?.name ?? "",
      mobile: c.phone ?? "",
      email: c.email ?? "",
      group: c.customerGroup?.name ?? "",
      subGroup: c.subGroup?.name ?? "",
      creditDays: c.creditDays,
      creditLimit: decimal(c.creditLimit),
      territory: c.basePoint?.name ?? c.territory?.name ?? "",
      salesPerson: c.salesPerson ? `${c.salesPerson.code}` : "",
      tolerancePercent: decimal(c.tolerancePercent),
      binNumber: c.binNumber ?? "",
      priceType: c.priceList?.name ?? "",
      tcsPercent: decimal(c.tcsPercent),
      vatRegistrationNo: c.vatRegistrationNo ?? "",
      tinNumber: c.tinNumber ?? "",
      tradeLicenseNo: c.tradeLicenseNo ?? "",
      maritalStatus: c.maritalStatus ?? "",
      marriageDate: day(c.marriageDate),
      birthDate: day(c.birthDate),
      gender: c.gender ?? "",
      nidNumber: c.nidNumber ?? "",
      ...Object.fromEntries(CUSTOMER_FLAGS.map((flag) => [flag.key, yesNo(c[flag.key])])),
      billingAddress: c.address ?? "",
      district: c.district?.name ?? "",
      thana: c.thana?.name ?? "",
      contactPerson: c.contactPerson ?? "",
      contactNo: c.billingContactNo ?? "",
      taxBracket: c.taxBracket?.name ?? "",
      remarks: c.remarks ?? "",
      status: c.isActive ? "Active" : "Inactive",
      territoryName: c.territory?.name ?? "",
      billingName: c.billingName ?? "",
      createdAt: day(c.createdAt),
    });
  }
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: COLUMNS.length + extra.length } };
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}
