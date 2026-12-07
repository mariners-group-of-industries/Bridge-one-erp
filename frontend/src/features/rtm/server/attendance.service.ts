import { z } from "zod";
import { badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import type { AttendanceConfigRow } from "../lib/attendance-config";
import { ATTENDANCE_STATUSES, type AttendanceFlag, type AttendanceStatus, type DayAttendanceRow, type ManualEntry } from "../lib/attendance";
import { activeConfigs, attendanceConfigFor, pickConfig } from "./attendance-config.service";
import { DATE, actorName, employeeInOffice, fromDbDate, inOffice, toDbDate, unitIds } from "./common";
import { dhakaDay, dhakaDayBounds } from "./field-day.service";
import { getSettings } from "./masters.service";
import { salesForceScope, territoryFilters } from "./territory.service";

/**
 * RTM › Employee Tracking › Attendance (Day Wise): each sales person's day from
 * My Field Day, judged by the SR Attendance Config that applies to them.
 *
 *  - Off Day / Leave come from the SR's own calendar (SR Calendar Setup), an
 *    approved leave application, the unit's Calendar Setup, else the weekly holiday.
 *  - Present / Late / Half Day / Absent from the check-in time against In Time
 *    (+ grace), Half Day After and Absent After. Without a config only the
 *    RTM setting "Work start time" applies (Present / Late).
 *  - Flags: out of area, early leave, short hours, no / auto check-out, the first
 *    outlet visit, worked on an off day, manual entry.
 *  - A manual check-in / check-out fills a day the phone did not record. It
 *    counts once approved (or at once when the config needs no approval).
 */

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** Dhaka clock time (HH:MM) of a moment. */
const dhakaTime = (d: Date) => new Date(d.getTime() + 6 * 3_600_000).toISOString().slice(11, 16);
const WEEKDAYS = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];

const reportQuery = z.object({
  date: z.string().regex(DATE, "Choose a date."),
  nodeId: z.string().optional(),
  srId: z.string().optional(),
});

interface DayEvents {
  checkIn: Date | null;
  checkOut: Date | null;
  firstVisit: Date | null;
  lastActivity: Date | null;
  visits: number;
  outOfArea: boolean;
}

/** Judges one employee's day. Pure, so the rules are easy to read and test. */
export function judgeDay(p: {
  date: string;
  today: string;
  nowTime: string;
  config: AttendanceConfigRow | null;
  workStartTime: string;
  off: "OFF_DAY" | "LEAVE" | null;
  events: DayEvents;
  manual: ManualEntry | null;
}): Pick<DayAttendanceRow, "status" | "flags" | "checkIn" | "checkOut" | "lateMin" | "workMin"> {
  const { config: c, events: e, manual } = p;
  const flags: AttendanceFlag[] = [];
  const approved = manual?.status === "APPROVED" ? manual : null;
  if (approved) flags.push("MANUAL");
  else if (manual?.status === "PENDING") flags.push("MANUAL_PENDING");

  const checkIn = approved?.checkIn ?? (e.checkIn ? dhakaTime(e.checkIn) : null);
  let checkOut = approved?.checkOut ?? (e.checkOut ? dhakaTime(e.checkOut) : null);
  const outTime = c?.outTime ?? null;
  const past = p.date < p.today;

  if (!checkIn) {
    if (p.off) return { status: p.off, flags, checkIn: null, checkOut: null, lateMin: null, workMin: null };
    // Today, before the day can be called: not in yet.
    const cutoff = c?.absentAfter ?? outTime ?? "23:59";
    const status: AttendanceStatus = !past && p.nowTime < cutoff ? "NOT_IN_YET" : "ABSENT";
    return { status, flags, checkIn: null, checkOut, lateMin: null, workMin: null };
  }

  const inMin = toMin(checkIn);
  const start = c ? toMin(c.inTime) + c.lateGraceMin : toMin(p.workStartTime);
  const lateMin = inMin > start ? inMin - (c ? toMin(c.inTime) : start) : null;
  let status: AttendanceStatus;
  if (c?.absentAfter && inMin > toMin(c.absentAfter)) status = "ABSENT";
  else if (c?.halfDayAfter && inMin > toMin(c.halfDayAfter)) status = "HALF_DAY";
  else status = lateMin !== null ? "LATE" : "PRESENT";
  if (p.off) flags.push(p.off === "LEAVE" ? "WORKED_ON_LEAVE" : "WORKED_ON_OFF_DAY");
  if (e.outOfArea && !approved?.checkIn) flags.push("OUT_OF_AREA");

  // No check-out: once the day is over, filled in by the config's auto check-out.
  const dayOver = past || (outTime !== null && p.nowTime >= outTime);
  if (!checkOut && dayOver) {
    if (c?.autoCheckOut === "OUT_TIME") checkOut = c.outTime;
    else if (c?.autoCheckOut === "LAST_ACTIVITY" && e.lastActivity && dhakaTime(e.lastActivity) > checkIn) checkOut = dhakaTime(e.lastActivity);
    flags.push(checkOut ? "AUTO_CHECK_OUT" : "NO_CHECK_OUT");
  } else if (checkOut && c && toMin(checkOut) < toMin(c.outTime) - c.earlyLeaveGraceMin) flags.push("EARLY_LEAVE");

  const workMin = checkOut && toMin(checkOut) > inMin ? toMin(checkOut) - inMin : null;
  if (c?.minWorkHours !== null && c?.minWorkHours !== undefined && checkOut && (workMin ?? 0) < c.minWorkHours * 60) flags.push("SHORT_HOURS");

  if (c?.firstVisitWithinMin !== null && c?.firstVisitWithinMin !== undefined) {
    if (e.firstVisit) {
      if (toMin(dhakaTime(e.firstVisit)) > inMin + c.firstVisitWithinMin) flags.push("LATE_FIRST_VISIT");
    } else if (dayOver) flags.push("NO_VISIT");
  }
  return { status, flags, checkIn, checkOut, lateMin, workMin };
}

/** The day's attendance of the sales force (or the part of it filtered to). */
export async function attendanceDayWise(actor: Actor, raw: Record<string, string | undefined>) {
  const q = reportQuery.safeParse(raw);
  if (!q.success) throw badRequest(q.error.issues[0]?.message ?? "Invalid filter.");
  const { date } = q.data;
  const today = dhakaDay();
  if (date > today) throw badRequest("Attendance is not known for a day that has not come yet.");
  const units = await unitIds(actor);
  const scope = await salesForceScope(actor, q.data);

  const bounds = dhakaDayBounds(date);
  let ids = scope;
  if (!ids) {
    const [{ salesForce }, active] = await Promise.all([
      territoryFilters(actor),
      db().rtmVisit.findMany({ where: { businessUnitId: { in: units }, ...employeeInOffice("employee"), visitedAt: bounds }, distinct: ["employeeId"], select: { employeeId: true } }),
    ]);
    ids = [...new Set([...salesForce.map((s) => s.id), ...active.map((v) => v.employeeId)])];
  }
  if (!ids.length) return { date, rows: [] as DayAttendanceRow[], counts: countsOf([]) };

  const day = toDbDate(date);
  const [employees, visits, manuals, leaves, srDays, unitDays, configs] = await Promise.all([
    db().employee.findMany({
      where: { id: { in: ids }, ...inOffice(), office: { businessUnitId: { in: units } } },
      select: { id: true, employeeCode: true, name: true, designation: true, officeId: true, office: { select: { name: true, businessUnitId: true } } },
    }),
    db().rtmVisit.findMany({ where: { employeeId: { in: ids }, visitedAt: bounds }, orderBy: { visitedAt: "asc" }, select: { employeeId: true, kind: true, visitedAt: true, outOfArea: true } }),
    db().rtmAttendanceManual.findMany({ where: { employeeId: { in: ids }, date: day } }),
    db().leaveApplication.findMany({ where: { employeeId: { in: ids }, status: "Approved", fromDate: { lte: day }, toDate: { gte: day } }, select: { employeeId: true } }),
    db().rtmSrCalendarDay.findMany({ where: { employeeId: { in: ids }, day }, select: { employeeId: true, dayType: true } }),
    db().rtmCalendarDay.findMany({ where: { businessUnitId: { in: units }, day }, select: { businessUnitId: true, isOffDay: true } }),
    activeConfigs(units),
  ]);
  const settings = new Map<string, Awaited<ReturnType<typeof getSettings>>>();
  for (const unit of new Set(employees.map((e) => e.office.businessUnitId))) settings.set(unit, await getSettings(unit));

  const eventsOf = new Map<string, DayEvents>();
  for (const v of visits) {
    const e = eventsOf.get(v.employeeId) ?? { checkIn: null, checkOut: null, firstVisit: null, lastActivity: null, visits: 0, outOfArea: false };
    if (v.kind === "CHECK_IN" && !e.checkIn) {
      e.checkIn = v.visitedAt;
      e.outOfArea = v.outOfArea;
    }
    if (v.kind === "CHECK_OUT") e.checkOut = v.visitedAt;
    if (v.kind === "VISIT") {
      e.visits++;
      e.firstVisit ??= v.visitedAt;
    }
    e.lastActivity = v.visitedAt;
    eventsOf.set(v.employeeId, e);
  }
  const manualOf = new Map(manuals.map((m) => [m.employeeId, toManual(m)]));
  const onLeave = new Set(leaves.map((l) => l.employeeId));
  const srDayOf = new Map(srDays.map((d) => [d.employeeId, d.dayType]));
  const unitDayOf = new Map(unitDays.map((d) => [d.businessUnitId, d.isOffDay]));
  const weekday = WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
  const nowTime = dhakaTime(new Date());

  const rows: DayAttendanceRow[] = employees.map((emp) => {
    const unit = emp.office.businessUnitId;
    const s = settings.get(unit)!;
    const config = pickConfig(configs, { businessUnitId: unit, officeId: emp.officeId, designation: emp.designation });
    // Leave first, then the SR's own calendar, the unit's calendar, the weekly holiday.
    const srDay = srDayOf.get(emp.id);
    const unitDay = unitDayOf.get(unit);
    const off: "OFF_DAY" | "LEAVE" | null = onLeave.has(emp.id) || srDay === "LEAVE"
      ? "LEAVE"
      : srDay
        ? srDay === "WORKING" ? null : "OFF_DAY"
        : unitDay !== undefined
          ? unitDay ? "OFF_DAY" : null
          : weekday === s.weeklyHoliday ? "OFF_DAY" : null;
    const events = eventsOf.get(emp.id) ?? { checkIn: null, checkOut: null, firstVisit: null, lastActivity: null, visits: 0, outOfArea: false };
    const manual = manualOf.get(emp.id) ?? null;
    const judged = judgeDay({ date, today, nowTime, config, workStartTime: s.workStartTime, off, events, manual });
    return {
      employeeId: emp.id,
      code: emp.employeeCode,
      name: emp.name,
      designation: emp.designation,
      office: emp.office.name,
      ...judged,
      inTime: config?.inTime ?? s.workStartTime,
      outTime: config?.outTime ?? null,
      visits: events.visits,
      hasConfig: !!config,
      manualAllowed: config ? config.manualAllowed : true,
      manual,
    };
  });
  rows.sort((a, b) => ATTENDANCE_STATUSES.indexOf(a.status) - ATTENDANCE_STATUSES.indexOf(b.status) || a.name.localeCompare(b.name));
  return { date, rows, counts: countsOf(rows) };
}

function countsOf(rows: { status: AttendanceStatus }[]) {
  return Object.fromEntries(ATTENDANCE_STATUSES.map((s) => [s, rows.filter((r) => r.status === s).length])) as Record<AttendanceStatus, number>;
}

type ManualRecord = NonNullable<Awaited<ReturnType<ReturnType<typeof db>["rtmAttendanceManual"]["findFirst"]>>>;
const toManual = (m: ManualRecord): ManualEntry => ({
  id: m.id,
  checkIn: m.checkIn,
  checkOut: m.checkOut,
  reason: m.reason,
  status: m.status as ManualEntry["status"],
  requestedBy: m.requestedBy,
  requestedById: m.requestedById,
  decidedBy: m.decidedBy,
  decisionNote: m.decisionNote,
});

// ── Manual entry ─────────────────────────────────────────────────────────────

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const optTime = (label: string) => z.preprocess((v) => (v === "" || v === null ? undefined : v), z.string().regex(TIME, `${label}: enter a time as HH:MM.`).optional());
const manualInput = z
  .object({
    employeeId: z.guid("Choose the employee."),
    date: z.string().regex(DATE, "Choose a date."),
    checkIn: optTime("Check In"),
    checkOut: optTime("Check Out"),
    reason: z.string().trim().min(3, "Give the reason for the manual entry.").max(300),
  })
  .refine((v) => v.checkIn || v.checkOut, { message: "Enter a Check In or Check Out time.", path: ["checkIn"] })
  .refine((v) => !v.checkIn || !v.checkOut || v.checkOut > v.checkIn, { message: "Check Out must be after Check In.", path: ["checkOut"] });

/**
 * Enters a manual check-in / check-out for an employee's day. It is approved at
 * once when the SR Attendance Config needs no approval; else it waits for an
 * approver. A pending or rejected entry is replaced; an approved one stays.
 */
export async function saveManualAttendance(actor: Actor, raw: unknown) {
  const input = manualInput.parse(raw);
  if (input.date > dhakaDay()) throw badRequest("A manual entry cannot be for a day that has not come yet.");
  const units = await unitIds(actor);
  const emp = await db().employee.findFirst({
    where: { id: input.employeeId, ...inOffice(), office: { businessUnitId: { in: units } } },
    select: { id: true, officeId: true, designation: true, office: { select: { businessUnitId: true } } },
  });
  if (!emp) throw badRequest("Choose an employee you have access to.");
  const config = await attendanceConfigFor({ officeId: emp.officeId, businessUnitId: emp.office.businessUnitId, designation: emp.designation });
  if (config && !config.manualAllowed) throw badRequest("The SR Attendance Config of this employee does not allow manual entry.");
  const needsApproval = config ? config.manualNeedsApproval : true;

  const date = toDbDate(input.date);
  const existing = await db().rtmAttendanceManual.findUnique({ where: { employeeId_date: { employeeId: emp.id, date } } });
  if (existing?.status === "APPROVED") throw badRequest("This day already has an approved manual entry.");
  const data = {
    businessUnitId: emp.office.businessUnitId,
    checkIn: input.checkIn ?? null,
    checkOut: input.checkOut ?? null,
    reason: input.reason,
    status: needsApproval ? ("PENDING" as const) : ("APPROVED" as const),
    requestedById: actor.id,
    requestedBy: actorName(actor),
    decidedBy: needsApproval ? null : actorName(actor),
    decidedAt: needsApproval ? null : new Date(),
    decisionNote: null,
  };
  const saved = existing
    ? await db().rtmAttendanceManual.update({ where: { id: existing.id }, data })
    : await db().rtmAttendanceManual.create({ data: { ...data, employeeId: emp.id, date } });
  return { ...toManual(saved), date: fromDbDate(saved.date) };
}

async function ownManual(actor: Actor, id: string) {
  const row = await db().rtmAttendanceManual.findFirst({ where: { id, businessUnitId: { in: await unitIds(actor) } } });
  if (!row) throw notFound("Manual entry");
  return row;
}

/** Approves or rejects a pending manual entry; someone other than who entered it. */
export async function decideManualAttendance(actor: Actor, id: string, decision: "approve" | "reject", raw: unknown) {
  const note = z.object({ note: z.string().trim().max(300).optional() }).parse(raw ?? {}).note || null;
  const row = await ownManual(actor, id);
  if (row.status !== "PENDING") throw badRequest("This manual entry is not waiting for approval.");
  if (row.requestedById && row.requestedById === actor.id) throw badRequest("Someone else must approve or reject the manual entry you made.");
  if (decision === "reject" && !note) throw badRequest("Give the reason for rejecting.");
  const saved = await db().rtmAttendanceManual.update({
    where: { id },
    data: { status: decision === "approve" ? "APPROVED" : "REJECTED", decidedBy: actorName(actor), decidedAt: new Date(), decisionNote: note },
  });
  return toManual(saved);
}

/** Removes a manual entry that is not approved. */
export async function deleteManualAttendance(actor: Actor, id: string) {
  const row = await ownManual(actor, id);
  if (row.status === "APPROVED") throw badRequest("An approved manual entry cannot be removed.");
  await db().rtmAttendanceManual.delete({ where: { id } });
}

