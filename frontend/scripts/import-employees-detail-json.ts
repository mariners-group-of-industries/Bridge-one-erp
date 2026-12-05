/**
 * import-employees-detail-json.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Imports a detailed employee JSON file (camelCase keys: employeeId, attendanceId,
 * employeeName, office, joiningDate, designation, department, departmentSection,
 * employeeType, mobile, email, officialContact, gender, religion, bloodGroup,
 * dateOfBirth, fatherName, motherName, nidNumber, presentAddress,
 * permanentAddress, supervisor, lineManager …) into Configuration → Employee
 * Management.
 *
 * DRY RUN by default: reads the database and prints what would happen.
 *   --apply   write to the database
 *   --update  for employees that already exist, fill fields that are empty in
 *             the database (never overwrites a value that is already there)
 *
 * USAGE (from frontend/):
 *   npx esbuild scripts/import-employees-detail-json.ts --bundle --platform=node --format=cjs \
 *     --packages=external --define:import.meta.url=__importMetaUrl \
 *     --banner:js="const __importMetaUrl = require('url').pathToFileURL(__filename).href;" \
 *     --outfile=node_modules/.cache/import-employees-detail-json.cjs
 *   node --env-file=.env node_modules/.cache/import-employees-detail-json.cjs <file.json> [--apply] [--update]
 *
 * Supervisor / Line Manager: when the value names an employee (in the file or
 * the database) it is stored as "Name (Code)", the label the form's dropdown
 * uses; otherwise it is stored as written.
 * Emails: "gmail,com" → "gmail.com"; anything still not an email is dropped.
 * No ERP logins are created.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from "node:fs";
import { db } from "../src/lib/prisma/client";

type Row = Record<string, unknown>;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function clean(value: unknown, max: number): string | undefined {
  if (value == null) return undefined;
  const text = String(value).replace(/[​-‍⁠﻿]/g, "").replace(/ /g, " ").replace(/\s+/g, " ").trim();
  return text ? text.slice(0, max) : undefined;
}
const key = (value: string) => value.trim().toLowerCase();
/** Loose key for matching people: case, spaces and punctuation ignored. */
const loose = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
const label = (name: string, code: string) => `${name} (${code})`;

function date(value: unknown, field: string, notes: string[]): Date | undefined {
  const text = clean(value, 10);
  if (!text) return undefined;
  if (!ISO_DATE.test(text) || Number.isNaN(new Date(text).getTime())) {
    notes.push(`${field} "${String(value)}" is not a date, left blank`);
    return undefined;
  }
  return new Date(text);
}

function email(value: unknown, notes: string[]): string | undefined {
  let text = clean(value, 254);
  if (!text) return undefined;
  const fixed = text.replace(/,/g, ".");
  if (fixed !== text) { notes.push(`email "${text}" → "${fixed}"`); text = fixed; }
  if (!EMAIL.test(text)) { notes.push(`email "${text}" is not valid, left blank`); return undefined; }
  return text;
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const update = args.includes("--update");
  const file = args.find((a) => !a.startsWith("--"));
  if (!file) throw new Error("Usage: node <bundle> <file.json> [--apply] [--update]");

  const source = JSON.parse(readFileSync(file, "utf8")) as Row[];
  if (!Array.isArray(source)) throw new Error("Expected a JSON array of employees.");

  const offices = await db().office.findMany({ select: { id: true, name: true, businessUnitId: true } });
  const officeKey = (v: string) => key(v).replace(/\s*&\s*/g, " and ").replace(/\s+/g, " ");
  const officeByName = new Map(offices.map((o) => [officeKey(o.name), o]));
  const existing = await db().employee.findMany({
    select: {
      id: true, employeeCode: true, name: true, isActive: true,
      attendanceId: true, designation: true, hrPosition: true, department: true, departmentSection: true,
      employeeType: true, serviceCategory: true, employeePolicy: true, location: true, confirmationDate: true,
      mobile: true, email: true, officialContact: true, religion: true, gender: true, bloodGroup: true,
      dateOfBirth: true, fathersName: true, mothersName: true, nidNumber: true, presentAddress: true,
      permanentAddress: true, supervisor: true, lineManager: true,
      office: { select: { businessUnitId: true } },
    },
  });
  const existingByCode = new Map(existing.map((e) => [`${e.office.businessUnitId}|${key(e.employeeCode)}`, e]));

  // People that a supervisor / line manager value can point at: the file first, then the database.
  const people = new Map<string, string>();
  for (const e of existing) if (e.isActive) people.set(loose(e.name), label(e.name.trim(), e.employeeCode));
  for (const row of source) {
    const code = clean(row.employeeId, 30);
    const name = clean(row.employeeName, 150);
    if (code && name) people.set(loose(name), label(name, code));
  }
  // Same person under a different area prefix: match on role + person name (e.g. "DSM-Bogura-X" → "DSM-Rajshahi-X").
  const byRoleAndPerson = new Map<string, string[]>();
  for (const [k, v] of people) {
    const m = /^(.*?)\s*\((.*)\)$/.exec(v);
    const name = m ? m[1] : v;
    const parts = name.split("-");
    if (parts.length < 3) continue;
    const rk = loose(parts[0]) + "|" + loose(parts.slice(2).join("-"));
    byRoleAndPerson.set(rk, [...(byRoleAndPerson.get(rk) ?? []), v]);
    void k;
  }
  const resolvedRefs = new Map<string, string>();
  const unresolvedRefs = new Set<string>();
  function person(value: unknown): string | undefined {
    const text = clean(value, 150);
    if (!text) return undefined;
    let hit = people.get(loose(text));
    if (!hit) {
      const parts = text.split("-");
      if (parts.length >= 3) {
        const candidates = byRoleAndPerson.get(loose(parts[0]) + "|" + loose(parts.slice(2).join("-"))) ?? [];
        if (candidates.length === 1) hit = candidates[0];
      }
    }
    if (hit) { resolvedRefs.set(text, hit); return hit.slice(0, 150); }
    unresolvedRefs.add(text);
    return text;
  }

  const seen = new Set<string>();
  const errors: string[] = [];
  const notes: string[] = [];
  const skipped: string[] = [];
  const filled: string[] = [];
  let created = 0;

  for (const row of source) {
    const code = clean(row.employeeId, 30);
    const name = clean(row.employeeName, 150) ?? code ?? "?";
    const tag = `${code ?? "?"} (${name})`;
    const rowNotes: string[] = [];
    try {
      if (!code) throw new Error("no employeeId");
      const officeName = clean(row.office, 150) ?? "";
      const office = officeByName.get(officeKey(officeName));
      if (!office) throw new Error(`office "${officeName}" not found`);
      const codeKey = `${office.businessUnitId}|${key(code)}`;
      if (seen.has(codeKey)) { notes.push(`${tag}: duplicate row in file, imported once`); continue; }
      seen.add(codeKey);

      const data = {
        attendanceId:      clean(row.attendanceId, 30) ?? null,
        designation:       clean(row.designation, 100) ?? null,
        hrPosition:        clean(row.hrPosition, 100) ?? null,
        department:        clean(row.department, 100) ?? null,
        departmentSection: clean(row.departmentSection, 100) ?? null,
        employeeType:      clean(row.employeeType, 50) ?? null,
        serviceCategory:   clean(row.serviceCategory, 100) ?? null,
        employeePolicy:    clean(row.employeePolicy, 100) ?? null,
        location:          clean(row.location, 150) ?? null,
        confirmationDate:  date(row.confirmationDate, "confirmationDate", rowNotes) ?? null,
        mobile:            clean(row.mobile, 30) ?? null,
        email:             email(row.email, rowNotes) ?? null,
        officialContact:   clean(row.officialContact, 30) ?? null,
        gender:            clean(row.gender, 20) ?? null,
        religion:          clean(row.religion, 50) ?? null,
        bloodGroup:        clean(row.bloodGroup, 10) ?? null,
        dateOfBirth:       date(row.dateOfBirth, "dateOfBirth", rowNotes) ?? null,
        fathersName:       clean(row.fatherName, 150) ?? null,
        mothersName:       clean(row.motherName, 150) ?? null,
        nidNumber:         clean(row.nidNumber, 30) ?? null,
        presentAddress:    clean(row.presentAddress, 500) ?? null,
        permanentAddress:  clean(row.permanentAddress, 500) ?? null,
        supervisor:        person(row.supervisor) ?? null,
        lineManager:       person(row.lineManager) ?? null,
      };
      if (rowNotes.length) notes.push(`${tag}: ${rowNotes.join("; ")}`);

      const current = existingByCode.get(codeKey);
      if (current) {
        if (!update) { skipped.push(tag); continue; }
        const patch: Record<string, unknown> = {};
        for (const [field, value] of Object.entries(data)) {
          if (value != null && (current as Record<string, unknown>)[field] == null) patch[field] = value;
        }
        if (Object.keys(patch).length === 0) { skipped.push(`${tag} — nothing empty to fill`); continue; }
        filled.push(`${tag}: ${Object.keys(patch).join(", ")}`);
        if (apply) await db().employee.update({ where: { id: current.id }, data: patch });
        continue;
      }

      const joining = date(row.joiningDate, "joiningDate", []);
      if (!joining) throw new Error(`invalid joining date "${String(row.joiningDate)}"`);
      if (apply) {
        await db().employee.create({
          data: { officeId: office.id, employeeCode: code, name, joiningDate: joining, isActive: true, ...data },
          select: { id: true },
        });
      }
      created += 1;
    } catch (error) {
      errors.push(`${tag}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  console.log(apply ? "\n=== APPLIED ===" : "\n=== DRY RUN (no changes; pass --apply to write) ===");
  console.log(`Rows in file:              ${source.length}`);
  console.log(`${apply ? "Created" : "Would create"}:              ${created}`);
  console.log(`${apply ? "Filled" : "Would fill"} (existing):     ${filled.length}${update ? "" : "  (pass --update to fill empty fields on existing employees)"}`);
  console.log(`Skipped (already exist):   ${skipped.length}`);
  console.log(`Errors:                    ${errors.length}`);
  if (errors.length) console.log("\nErrors:\n  " + errors.join("\n  "));
  if (notes.length) console.log("\nData fixes / notes:\n  " + notes.join("\n  "));
  if (resolvedRefs.size) console.log("\nSupervisor / line manager references matched:\n  " + [...resolvedRefs].map(([a, b]) => `${a}  →  ${b}`).join("\n  "));
  if (unresolvedRefs.size) console.log("\nSupervisor / line manager kept as written (no matching employee):\n  " + [...unresolvedRefs].join("\n  "));
  if (filled.length) console.log("\nExisting employees, fields to fill:\n  " + filled.join("\n  "));
  if (skipped.length) console.log("\nSkipped:\n  " + skipped.join("\n  "));
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db().$disconnect());
