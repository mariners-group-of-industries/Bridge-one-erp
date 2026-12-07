import { z } from "zod";
import { badRequest, conflict, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { actorName, num, unitIds } from "./common";
import type { AttendanceConfigRow } from "../lib/attendance-config";

export type { AttendanceConfigRow, AutoCheckOut, CheckInPlace, OutsideAction } from "../lib/attendance-config";

/**
 * RTM › Configuration › SR Attendance Config: the sales force's working hours and
 * check-in rules. A business unit has a default row (no office, no designation) and
 * may add rows for an office, a designation, or both; the most specific active row
 * applies to an employee (office + designation › designation › office › default).
 */


const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const blankToUndefined = (v: unknown) => (v === "" || v === null ? undefined : v);
const time = (label: string) => z.string().trim().regex(TIME, `${label}: enter a time as HH:MM.`);
const optTime = (label: string) => z.preprocess(blankToUndefined, time(label).optional());
const minutes = (label: string, max: number) => z.coerce.number().int(`${label}: whole minutes only.`).min(0, `${label} cannot be negative.`).max(max, `${label}: at most ${max}.`);
const optInt = (label: string, min: number, max: number) =>
  z.preprocess(blankToUndefined, z.coerce.number().int(`${label}: whole numbers only.`).min(min, `${label}: at least ${min}.`).max(max, `${label}: at most ${max}.`).optional());

const configInput = z
  .object({
    businessUnitId: z.guid("Pick a business unit."),
    officeId: z.preprocess(blankToUndefined, z.guid("Unknown office.").optional()),
    designation: z.preprocess(blankToUndefined, z.string().trim().max(100).optional()),
    inTime: time("In Time"),
    lateGraceMin: minutes("Late grace", 240).default(0),
    outTime: time("Out Time"),
    earlyLeaveGraceMin: minutes("Early leave grace", 240).default(0),
    halfDayAfter: optTime("Half Day after"),
    absentAfter: optTime("Absent if no check-in by"),
    minWorkHours: z.preprocess(blankToUndefined, z.coerce.number().min(0.5, "Minimum working hours: at least 0.5.").max(24, "Minimum working hours: at most 24.").optional()),
    checkInPlace: z.enum(["ANYWHERE", "FIXED_POINT", "NEAR_OUTLET"]).default("ANYWHERE"),
    latitude: z.preprocess(blankToUndefined, z.coerce.number().min(-90).max(90).optional()),
    longitude: z.preprocess(blankToUndefined, z.coerce.number().min(-180).max(180).optional()),
    radiusM: optInt("Allowed radius", 10, 50_000),
    outsideAction: z.enum(["BLOCK", "FLAG"]).default("FLAG"),
    maxAccuracyM: optInt("GPS accuracy limit", 5, 5_000),
    selfieOnCheckIn: z.boolean().default(false),
    selfieOnCheckOut: z.boolean().default(false),
    firstVisitWithinMin: optInt("First outlet visit within", 1, 720),
    autoCheckOut: z.enum(["OFF", "OUT_TIME", "LAST_ACTIVITY"]).default("OFF"),
    manualAllowed: z.boolean().default(true),
    manualNeedsApproval: z.boolean().default(true),
    isActive: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    if (v.outTime <= v.inTime) issue("outTime", "Out Time must be after In Time.");
    if (v.halfDayAfter && v.halfDayAfter <= v.inTime) issue("halfDayAfter", "Half Day after must be after In Time.");
    if (v.absentAfter && v.absentAfter <= v.inTime) issue("absentAfter", "Absent time must be after In Time.");
    if (v.halfDayAfter && v.absentAfter && v.absentAfter <= v.halfDayAfter) issue("absentAfter", "Absent time must be after the Half Day time.");
    if (v.checkInPlace !== "ANYWHERE" && v.radiusM === undefined) issue("radiusM", "Allowed radius is required for this check-in place.");
    if (v.checkInPlace === "FIXED_POINT") {
      if (v.latitude === undefined) issue("latitude", "Latitude is required for a fixed point.");
      if (v.longitude === undefined) issue("longitude", "Longitude is required for a fixed point.");
    }
  });

export type AttendanceConfigInput = z.input<typeof configInput>;

/** The unit asked for when the actor may use it, else their first. */
async function unitOf(actor: Actor, businessUnitId?: string) {
  const units = await unitIds(actor);
  if (businessUnitId && !units.includes(businessUnitId)) throw notFound("Business unit");
  const id = businessUnitId ?? units[0];
  if (!id) throw badRequest("You do not have access to any business unit.");
  return { id, units };
}

type ConfigRecord = Awaited<ReturnType<typeof loadRows>>[number];
const loadRows = (businessUnitId: string) =>
  db().rtmAttendanceConfig.findMany({ where: { businessUnitId }, include: { office: { select: { name: true } } }, orderBy: [{ createdAt: "asc" }] });

const toRow = (r: ConfigRecord): AttendanceConfigRow => ({
  id: r.id,
  officeId: r.officeId,
  officeName: r.office?.name ?? null,
  designation: r.designation,
  inTime: r.inTime,
  lateGraceMin: r.lateGraceMin,
  outTime: r.outTime,
  earlyLeaveGraceMin: r.earlyLeaveGraceMin,
  halfDayAfter: r.halfDayAfter,
  absentAfter: r.absentAfter,
  minWorkHours: r.minWorkHours === null ? null : num(r.minWorkHours),
  checkInPlace: r.checkInPlace,
  latitude: r.latitude === null ? null : num(r.latitude),
  longitude: r.longitude === null ? null : num(r.longitude),
  radiusM: r.radiusM,
  outsideAction: r.outsideAction,
  maxAccuracyM: r.maxAccuracyM,
  selfieOnCheckIn: r.selfieOnCheckIn,
  selfieOnCheckOut: r.selfieOnCheckOut,
  firstVisitWithinMin: r.firstVisitWithinMin,
  autoCheckOut: r.autoCheckOut,
  manualAllowed: r.manualAllowed,
  manualNeedsApproval: r.manualNeedsApproval,
  isActive: r.isActive,
  actionBy: r.updatedBy ?? r.createdBy,
  updatedAt: r.updatedAt.toISOString(),
});

/** Most specific first: office + designation, designation, office, unit default. */
const specificity = (r: { officeId: string | null; designation: string | null }) => (r.officeId && r.designation ? 0 : r.designation ? 1 : r.officeId ? 2 : 3);

/** Configs of a unit, with the offices and designations to pick from. */
export async function listAttendanceConfigs(actor: Actor, businessUnitId?: string) {
  const { id, units } = await unitOf(actor, businessUnitId);
  const [businessUnits, offices, designations, rows] = await Promise.all([
    db().businessUnit.findMany({ where: { id: { in: units } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db().office.findMany({ where: { businessUnitId: id }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db().employee.findMany({ where: { office: { businessUnitId: id }, designation: { not: null } }, distinct: ["designation"], select: { designation: true }, orderBy: { designation: "asc" } }),
    loadRows(id),
  ]);
  return {
    businessUnitId: id,
    businessUnits,
    offices,
    designations: designations.map((d) => d.designation!).filter((d) => d.trim()),
    configs: rows.map(toRow).sort((a, b) => specificity(b) - specificity(a) || (a.officeName ?? "").localeCompare(b.officeName ?? "") || (a.designation ?? "").localeCompare(b.designation ?? "")),
  };
}

async function ownConfig(actor: Actor, id: string) {
  const row = await db().rtmAttendanceConfig.findFirst({ where: { id, businessUnitId: { in: await unitIds(actor) } } });
  if (!row) throw notFound("Attendance config");
  return row;
}

/** One config per unit / office / designation (designation matched without case). */
async function assertScopeFree(businessUnitId: string, officeId: string | null, designation: string | null, exceptId?: string) {
  const same = await db().rtmAttendanceConfig.findFirst({
    where: {
      businessUnitId,
      officeId,
      designation: designation === null ? null : { equals: designation, mode: "insensitive" },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { id: true },
  });
  if (same) throw conflict(`There is already a config for ${scopeLabel(officeId ? "this office" : null, designation)}; edit that one instead.`);
}

const scopeLabel = (office: string | null, designation: string | null) =>
  office && designation ? `${designation} in ${office}` : designation ? `every ${designation}` : office ? `everyone in ${office}` : "the whole business unit";

function data(input: z.output<typeof configInput>) {
  const place = input.checkInPlace;
  return {
    officeId: input.officeId ?? null,
    designation: input.designation ?? null,
    inTime: input.inTime,
    lateGraceMin: input.lateGraceMin,
    outTime: input.outTime,
    earlyLeaveGraceMin: input.earlyLeaveGraceMin,
    halfDayAfter: input.halfDayAfter ?? null,
    absentAfter: input.absentAfter ?? null,
    minWorkHours: input.minWorkHours ?? null,
    checkInPlace: place,
    // A point and radius only mean something for a place rule.
    latitude: place === "FIXED_POINT" ? (input.latitude ?? null) : null,
    longitude: place === "FIXED_POINT" ? (input.longitude ?? null) : null,
    radiusM: place === "ANYWHERE" ? null : (input.radiusM ?? null),
    outsideAction: input.outsideAction,
    maxAccuracyM: input.maxAccuracyM ?? null,
    selfieOnCheckIn: input.selfieOnCheckIn,
    selfieOnCheckOut: input.selfieOnCheckOut,
    firstVisitWithinMin: input.firstVisitWithinMin ?? null,
    autoCheckOut: input.autoCheckOut,
    manualAllowed: input.manualAllowed,
    manualNeedsApproval: input.manualAllowed && input.manualNeedsApproval,
    isActive: input.isActive,
  };
}

async function checkOffice(businessUnitId: string, officeId: string | undefined) {
  if (!officeId) return;
  const office = await db().office.findFirst({ where: { id: officeId, businessUnitId }, select: { id: true } });
  if (!office) throw badRequest("Pick an office of this business unit.");
}

export async function createAttendanceConfig(actor: Actor, raw: unknown) {
  const input = configInput.parse(raw);
  const { id: businessUnitId } = await unitOf(actor, input.businessUnitId);
  await checkOffice(businessUnitId, input.officeId);
  const values = data(input);
  await assertScopeFree(businessUnitId, values.officeId, values.designation);
  const row = await db().rtmAttendanceConfig.create({ data: { businessUnitId, ...values, createdBy: actorName(actor) } });
  return { id: row.id };
}

/** Saves the whole form, or only `isActive` (the list's switch). */
export async function updateAttendanceConfig(actor: Actor, id: string, raw: unknown) {
  const row = await ownConfig(actor, id);
  const only = z.object({ isActive: z.boolean() }).strict().safeParse(raw);
  if (only.success) {
    await db().rtmAttendanceConfig.update({ where: { id }, data: { isActive: only.data.isActive, updatedBy: actorName(actor) } });
    return { id };
  }
  const input = configInput.parse({ ...(raw as object), businessUnitId: row.businessUnitId });
  await checkOffice(row.businessUnitId, input.officeId);
  const values = data(input);
  await assertScopeFree(row.businessUnitId, values.officeId, values.designation, id);
  await db().rtmAttendanceConfig.update({ where: { id }, data: { ...values, updatedBy: actorName(actor) } });
  return { id };
}

export async function deleteAttendanceConfig(actor: Actor, id: string) {
  await ownConfig(actor, id);
  await db().rtmAttendanceConfig.delete({ where: { id } });
}

/**
 * The config that applies to an employee: the most specific active row of their
 * office's unit, or null when the unit has none (the old single Work start time applies then).
 */
export async function attendanceConfigFor(employee: { officeId: string; businessUnitId: string; designation: string | null }): Promise<AttendanceConfigRow | null> {
  return pickConfig(await activeConfigs([employee.businessUnitId]), employee);
}

type Scoped = { officeId: string; businessUnitId: string; designation: string | null };

/** The active configs of some units, to resolve many employees with {@link pickConfig}. */
export async function activeConfigs(businessUnitIds: string[]): Promise<(AttendanceConfigRow & { businessUnitId: string })[]> {
  const rows = await db().rtmAttendanceConfig.findMany({ where: { businessUnitId: { in: businessUnitIds }, isActive: true }, include: { office: { select: { name: true } } } });
  return rows.map((r) => ({ ...toRow(r), businessUnitId: r.businessUnitId }));
}

/** The most specific of the given active configs that applies to the employee. */
export function pickConfig(rows: (AttendanceConfigRow & { businessUnitId: string })[], employee: Scoped): AttendanceConfigRow | null {
  const designation = employee.designation?.trim().toLowerCase() ?? null;
  const fits = rows.filter(
    (r) => r.businessUnitId === employee.businessUnitId && (r.officeId === null || r.officeId === employee.officeId) && (r.designation === null || r.designation.trim().toLowerCase() === designation),
  );
  fits.sort((a, b) => specificity(a) - specificity(b));
  return fits[0] ?? null;
}
