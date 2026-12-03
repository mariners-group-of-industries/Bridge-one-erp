import type { Prisma } from "@/generated/prisma/client";
import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { attendanceOfEmployees, dayKey } from "@/features/hrm/attendance/services/attendance.service";
import { dayPlans, daysBetween, minutesOf, type DayPlan } from "@/features/hrm/attendance/services/day-plan.service";
import type { AttendanceRecord, EmployeeOption } from "@/features/hrm/attendance/types";
import { PF_CODE } from "@/features/hrm/payroll/batch-types";
import { balanceOf } from "@/features/hrm/self-service/leave-movement/server/leave-movement.service";
import { employeeScope, isoDate, num, requireHr, toDate } from "@/features/hrm/shared/hr-access";
import type { HrDocument, HrReportColumn, HrReportResult, HrReportRow, PayrollReportQuery } from "../types";

/**
 * HRM › Payroll Report: 33 report types over employees, attendance, leave,
 * movement, overtime, payroll batches, PF, bonus, increments and visits.
 * Every report returns columns, rows and totals; letters and certificates
 * also return printable documents.
 */

const MAX_EMPLOYEES = 3000;
/** Attendance reports rebuild each day in memory, so their range is capped. */
const MAX_ATTENDANCE_DAYS = 93;
const MAX_REGISTER_DAYS = 31;
const MAX_LEDGER_EMPLOYEES = 200;

const r2 = (n: number) => Math.round(n * 100) / 100;
const col = (key: string, label: string, kind: HrReportColumn["kind"] = "text", noTotal = false): HrReportColumn => ({ key, label, kind, noTotal });
const dmy = (iso: string) => (iso ? iso.split("-").reverse().join("/") : "");
const longDate = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "long", year: "numeric", timeZone: "UTC" });
const bdt = (n: number) => `BDT ${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const record = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const dhakaStart = (iso: string) => new Date(`${iso}T00:00:00+06:00`);
const dhakaEnd = (iso: string) => new Date(`${iso}T23:59:59.999+06:00`);
const monthsOf = (q: PayrollReportQuery) => ({ gte: q.from.slice(0, 7), lte: q.to.slice(0, 7) });
const hhmm = (min: number) => `${Math.floor(min / 60)}:${String(Math.round(min % 60)).padStart(2, "0")}`;

function withTotals(columns: HrReportColumn[], rows: HrReportRow[], note?: string, documents?: HrDocument[]): HrReportResult {
  const totals: Record<string, number> = {};
  for (const c of columns) if ((c.kind === "money" || c.kind === "number") && !c.noTotal) totals[c.key] = r2(rows.reduce((t, r) => t + (Number(r[c.key]) || 0), 0));
  return { columns, rows, totals, note, documents };
}

// ── Employees ────────────────────────────────────────────────────────────────

function employeeWhere(actor: Actor, q: PayrollReportQuery, includeInactive = false): Prisma.EmployeeWhereInput {
  return {
    ...employeeScope(actor),
    ...(q.officeId ? { officeId: q.officeId } : {}),
    ...(q.employeeId ? { id: q.employeeId } : {}),
    ...(q.department ? { department: q.department } : {}),
    ...(includeInactive || q.employeeId ? {} : { isActive: true }),
  };
}

async function people(actor: Actor, q: PayrollReportQuery, where: Prisma.EmployeeWhereInput = {}, includeInactive = false) {
  return db().employee.findMany({
    where: { AND: [employeeWhere(actor, q, includeInactive), where] },
    include: { office: { select: { name: true, businessUnit: { select: { name: true } } } }, salary: true, updatedBy: { select: { name: true } } },
    orderBy: { employeeCode: "asc" },
    take: MAX_EMPLOYEES,
  });
}
type Person = Awaited<ReturnType<typeof people>>[number];

const EMP_COLS = [col("code", "Employee ID"), col("name", "Employee Name"), col("designation", "Designation"), col("department", "Department")];
const who = (p: { employeeCode: string; name: string; designation: string | null; department: string | null }) => ({
  code: p.employeeCode,
  name: p.name,
  designation: p.designation ?? "",
  department: p.department ?? "",
});
const toOption = (p: Person): EmployeeOption => ({
  id: p.id,
  employeeCode: p.employeeCode,
  name: p.name,
  designation: p.designation ?? "",
  department: p.department ?? "",
  departmentSection: p.departmentSection ?? "",
  officeId: p.officeId,
  officeName: p.office.name,
});

type Salary = Person["salary"];
const grossOf = (s: Salary) => num(s?.sgGross ?? s?.structGross ?? s?.grossOnly);
const salaryParts = (s: Salary): [string, number][] =>
  (
    [
      ["Basic", num(s?.sgBasic ?? s?.structBasic)],
      ["House Rent", num(s?.sgHouseRent)],
      ["Medical", num(s?.sgMedical)],
      ["Conveyance", num(s?.sgConveyance)],
      ["Mobile", num(s?.sgMobile)],
      ["Food", num(s?.sgFood)],
      ["Other", num(s?.sgExtra)],
    ] as [string, number][]
  ).filter(([, v]) => v > 0);
const payMethodOf = (s: Salary) => (s?.disbursementMode ?? "").toUpperCase();
const accountOf = (s: Salary) => (s?.disbursementMode === "mfs" ? [s.mfsProvider, s.mfsNumber] : [s?.bankName, s?.bankAccountNo]).filter(Boolean).join(" · ");

// ── Attendance ───────────────────────────────────────────────────────────────

/** "09:12 AM" → minutes after midnight. */
function clockMinutes(text: string | null): number | null {
  if (!text) return null;
  const m = /(\d{1,2}):(\d{2})\s*([AP])M/i.exec(text);
  if (!m) return null;
  return (Number(m[1]) % 12) * 60 + (m[3].toUpperCase() === "P" ? 720 : 0) + Number(m[2]);
}
function workedMinutes(r: AttendanceRecord): number {
  const a = clockMinutes(r.inTime);
  const b = clockMinutes(r.outTime);
  if (a === null || b === null) return 0;
  return b >= a ? b - a : b + 1440 - a;
}
/** Minutes after the calendar start (night shifts: a punch up to 4 h early counts as before the start). */
const afterStart = (t: number, start: number) => ((t - start + 1440 + 240) % 1440) - 240;

interface Timing {
  shift: string;
  lateMin: number;
  earlyInMin: number;
  earlyOutMin: number;
}
function timing(r: AttendanceRecord, plan: DayPlan | undefined): Timing {
  if (plan?.kind !== "work") return { shift: plan?.kind === "off" ? "Weekly Off" : plan?.kind === "holiday" ? "Holiday" : "", lateMin: 0, earlyInMin: 0, earlyOutMin: 0 };
  const c = plan.calendar;
  const start = minutesOf(c.startTime);
  const length = (minutesOf(c.endTime) - start + 1440) % 1440 || 1440;
  const inAt = clockMinutes(r.inTime);
  const outAt = clockMinutes(r.outTime);
  const inRel = inAt === null ? null : afterStart(inAt, start);
  const grace = c.graceTime ? afterStart(minutesOf(c.graceTime), start) : 0;
  const outRel = outAt === null ? null : (outAt - start + 1440) % 1440;
  return {
    shift: `${c.name} (${c.startTime}-${c.endTime})`,
    lateMin: inRel !== null && inRel > grace ? inRel : 0,
    earlyInMin: inRel !== null && inRel < 0 ? -inRel : 0,
    earlyOutMin: outRel !== null && outRel < length && r.outTime ? length - outRel : 0,
  };
}

async function attendanceData(actor: Actor, q: PayrollReportQuery, maxDays = MAX_ATTENDANCE_DAYS) {
  const days = daysBetween(q.from, q.to);
  if (days.length > maxDays) throw badRequest(`Choose at most ${maxDays} days for this report.`);
  const ps = await people(actor, q);
  const options = ps.map(toOption);
  const [records, plans, leaves] = await Promise.all([
    attendanceOfEmployees(options, q.from, q.to),
    dayPlans(options, q.from, q.to),
    db().leaveApplication.findMany({
      where: { employeeId: { in: ps.map((p) => p.id) }, status: "Approved", fromDate: { lte: toDate(q.to) }, toDate: { gte: toDate(q.from) } },
      select: { employeeId: true, leaveType: true, fromDate: true, toDate: true },
    }),
  ]);
  // Approved leave turns a no-punch working day into Leave.
  for (const l of leaves) {
    const from = isoDate(l.fromDate) > q.from ? isoDate(l.fromDate) : q.from;
    const to = isoDate(l.toDate) < q.to ? isoDate(l.toDate) : q.to;
    if (from > to) continue;
    for (const d of daysBetween(from, to)) {
      const r = records.get(`${l.employeeId}:${d}`);
      if (r && r.actualAttendance === "Absent" && !r.inTime) {
        r.actualAttendance = "Leave";
        r.remarks = l.leaveType;
      }
    }
  }
  return { people: ps, days, records, plans };
}

const STATUS_LETTER: Record<string, string> = { Present: "P", Late: "L", Absent: "A", Leave: "LV", Offday: "W", Holiday: "H" };

interface Counts {
  present: number;
  late: number;
  absent: number;
  leave: number;
  off: number;
  holiday: number;
  workedMin: number;
  lateMin: number;
  inSum: number;
  inCount: number;
}
function countsOf(personId: string, days: string[], records: Map<string, AttendanceRecord>, plans: Map<string, DayPlan>): Counts {
  const c: Counts = { present: 0, late: 0, absent: 0, leave: 0, off: 0, holiday: 0, workedMin: 0, lateMin: 0, inSum: 0, inCount: 0 };
  for (const d of days) {
    const r = records.get(`${personId}:${d}`);
    if (!r) continue;
    const s = r.actualAttendance;
    if (s === "Present") c.present++;
    else if (s === "Late") c.late++;
    else if (s === "Absent") c.absent++;
    else if (s === "Leave") c.leave++;
    else if (s === "Offday") c.off++;
    else if (s === "Holiday") c.holiday++;
    c.workedMin += workedMinutes(r);
    c.lateMin += timing(r, plans.get(r.id)).lateMin;
    const inAt = clockMinutes(r.inTime);
    if (inAt !== null) {
      c.inSum += inAt;
      c.inCount++;
    }
  }
  return c;
}

// ── Punches (break in / out) ─────────────────────────────────────────────────

async function punchDays(actor: Actor, q: PayrollReportQuery) {
  const days = daysBetween(q.from, q.to);
  if (days.length > MAX_ATTENDANCE_DAYS) throw badRequest(`Choose at most ${MAX_ATTENDANCE_DAYS} days for this report.`);
  const ps = await people(actor, q);
  const punches = await db().attendancePunch.findMany({
    where: { employeeId: { in: ps.map((p) => p.id) }, punchTime: { gte: dhakaStart(q.from), lte: dhakaEnd(q.to) } },
    select: { employeeId: true, punchTime: true },
    orderBy: { punchTime: "asc" },
  });
  const byDay = new Map<string, Date[]>();
  for (const p of punches) {
    const key = `${p.employeeId}:${dayKey.format(p.punchTime)}`;
    const list = byDay.get(key) ?? [];
    list.push(p.punchTime);
    byDay.set(key, list);
  }
  return { people: ps, days, byDay };
}
const clock = new Intl.DateTimeFormat("en-US", { timeZone: process.env.APP_TIMEZONE || "Asia/Dhaka", hour: "2-digit", minute: "2-digit", hour12: true });
/** Break minutes: the gaps between punch 2-3, 4-5, … (first punch = in, last = out). */
function breaks(times: Date[]) {
  const inner = times.slice(1, -1);
  const pairs: { out: Date; in: Date }[] = [];
  for (let i = 0; i + 1 < inner.length; i += 2) pairs.push({ out: inner[i], in: inner[i + 1] });
  const minutes = pairs.reduce((t, p) => t + Math.max(0, Math.round((p.in.getTime() - p.out.getTime()) / 60000)), 0);
  return { pairs, minutes };
}

// ── Payroll lines ────────────────────────────────────────────────────────────

const SHEET_STATUSES = ["Draft", "Under Processing", "Approved"];

async function payrollLines(actor: Actor, q: PayrollReportQuery, approvedOnly: boolean) {
  return db().payrollBatchLine.findMany({
    where: {
      batch: { month: monthsOf(q), status: approvedOnly ? "Approved" : { in: SHEET_STATUSES }, ...(q.officeId ? { officeId: q.officeId } : {}) },
      employee: { ...employeeScope(actor), ...(q.employeeId ? { id: q.employeeId } : {}), ...(q.department ? { department: q.department } : {}) },
    },
    include: { batch: { select: { month: true, status: true, reference: true, officeId: true, office: { select: { name: true } } } } },
    orderBy: [{ batch: { month: "asc" } }, { sl: "asc" }],
    take: 20000,
  });
}
const componentsOf = (json: Prisma.JsonValue) => {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(record(json))) out[k] = Number(v) || 0;
  return out;
};

/** Employer PF share = employee PF × Employer % / Employee % of the office's PF Setup in force. */
async function employerPfRatio() {
  const rows = await db().hrPolicyRecord.findMany({ where: { tab: "pf-setup" }, orderBy: { effectiveFrom: "desc" }, select: { officeId: true, effectiveFrom: true, data: true } });
  return (officeId: string, month: string) => {
    const end = `${month}-31`;
    const row = rows.find((r) => (r.officeId === officeId || r.officeId === null) && (!r.effectiveFrom || isoDate(r.effectiveFrom) <= end));
    if (!row) return 0;
    const d = record(row.data);
    const employee = Number(d.employeePercent) || 0;
    const employer = Number(d.employerPercent) || 0;
    return employee > 0 ? employer / employee : 0;
  };
}

// ── Reports ──────────────────────────────────────────────────────────────────

type Runner = (actor: Actor, q: PayrollReportQuery) => Promise<HrReportResult>;

const reportEmployee: Runner = async (actor, q) => {
  const ps = await people(actor, q, {}, true);
  return withTotals(
    [...EMP_COLS, col("office", "Office"), col("type", "Employee Type"), col("joining", "Joining Date"), col("mobile", "Mobile"), col("email", "Email"), col("status", "Status")],
    ps.map((p) => ({ ...who(p), office: p.office.name, type: p.employeeType ?? "", joining: dmy(isoDate(p.joiningDate)), mobile: p.mobile ?? "", email: p.email ?? "", status: p.isActive ? "Active" : "Inactive" })),
  );
};

const reportDailyAttendance: Runner = async (actor, q) => {
  const { people: ps, days, records } = await attendanceData(actor, q);
  const rows: HrReportRow[] = [];
  for (const d of days)
    for (const p of ps) {
      const r = records.get(`${p.id}:${d}`);
      if (!r) continue;
      rows.push({ date: dmy(d), day: r.day, ...who(p), calendar: r.calendarName, in: r.inTime ?? "", out: r.outTime ?? "", status: r.actualAttendance, remarks: r.remarks ?? "" });
    }
  return withTotals([col("date", "Date"), col("day", "Day"), ...EMP_COLS, col("calendar", "Calendar"), col("in", "In Time"), col("out", "Out Time"), col("status", "Status"), col("remarks", "Remarks")], rows);
};

const reportAttendanceSummary: Runner = async (actor, q) => {
  const { people: ps, days, records, plans } = await attendanceData(actor, q);
  return withTotals(
    [...EMP_COLS, col("present", "Present", "number"), col("late", "Late", "number"), col("absent", "Absent", "number"), col("leave", "Leave", "number"), col("off", "Weekly Off", "number"), col("holiday", "Holiday", "number"), col("payable", "Payable Days", "number")],
    ps.map((p) => {
      const c = countsOf(p.id, days, records, plans);
      return { ...who(p), present: c.present, late: c.late, absent: c.absent, leave: c.leave, off: c.off, holiday: c.holiday, payable: c.present + c.late + c.leave + c.off + c.holiday };
    }),
  );
};

const reportPeriodicAttendance: Runner = async (actor, q) => {
  const { people: ps, days, records, plans } = await attendanceData(actor, q);
  return withTotals(
    [...EMP_COLS, col("working", "Working Days", "number"), col("attended", "Attended", "number"), col("absent", "Absent", "number"), col("leave", "Leave", "number"), col("late", "Late Days", "number"), col("lateMin", "Late (min)", "number"), col("avgIn", "Avg. In Time"), col("hours", "Worked Hours", "number"), col("rate", "Attendance %", "percent", true)],
    ps.map((p) => {
      const c = countsOf(p.id, days, records, plans);
      const working = c.present + c.late + c.absent + c.leave;
      const attended = c.present + c.late;
      const avg = c.inCount ? Math.round(c.inSum / c.inCount) : null;
      return {
        ...who(p),
        working,
        attended,
        absent: c.absent,
        leave: c.leave,
        late: c.late,
        lateMin: c.lateMin,
        avgIn: avg === null ? "" : `${String(Math.floor(avg / 60)).padStart(2, "0")}:${String(avg % 60).padStart(2, "0")}`,
        hours: r2(c.workedMin / 60),
        rate: working ? r2((attended / working) * 100) : 0,
      };
    }),
  );
};

const reportAttendanceRegister: Runner = async (actor, q) => {
  const { people: ps, days, records } = await attendanceData(actor, q, MAX_REGISTER_DAYS);
  const dayCols = days.map((d) => col(`d${d}`, d.slice(8)));
  return withTotals(
    [col("code", "Employee ID"), col("name", "Employee Name"), ...dayCols, col("P", "P", "number"), col("L", "L", "number"), col("A", "A", "number"), col("LV", "LV", "number")],
    ps.map((p) => {
      const row: HrReportRow = { code: p.employeeCode, name: p.name, P: 0, L: 0, A: 0, LV: 0 };
      for (const d of days) {
        const s = records.get(`${p.id}:${d}`)?.actualAttendance;
        const letter = s ? STATUS_LETTER[s] : "";
        row[`d${d}`] = letter;
        if (letter in row && typeof row[letter] === "number") row[letter] = (row[letter] as number) + 1;
      }
      return row;
    }),
    "P = Present, L = Late, A = Absent, LV = Leave, W = Weekly off, H = Holiday.",
  );
};

const reportAttendanceWithCalendar: Runner = async (actor, q) => {
  const { people: ps, days, records, plans } = await attendanceData(actor, q);
  const rows: HrReportRow[] = [];
  for (const p of ps)
    for (const d of days) {
      const key = `${p.id}:${d}`;
      const r = records.get(key);
      const plan = plans.get(key);
      if (!r && !plan) continue;
      const shift = plan?.kind === "work" ? `${plan.calendar.startTime}-${plan.calendar.endTime}` : "";
      const calendar = plan?.kind === "work" ? `${plan.calendar.name} (${plan.calendar.shortCode})` : plan?.kind === "off" ? "Weekly Off" : plan?.kind === "holiday" ? plan.title : "Not assigned";
      rows.push({ ...who(p), date: dmy(d), day: r?.day ?? "", calendar, shift, in: r?.inTime ?? "", out: r?.outTime ?? "", status: r?.actualAttendance ?? (d > isoDate(new Date()) ? "Upcoming" : "") });
    }
  return withTotals([...EMP_COLS, col("date", "Date"), col("day", "Day"), col("calendar", "Calendar"), col("shift", "Shift"), col("in", "In Time"), col("out", "Out Time"), col("status", "Status")], rows);
};

const reportJobCard: Runner = async (actor, q) => {
  const { people: ps, days, records, plans } = await attendanceData(actor, q);
  const ot = await db().overtimeEntry.findMany({ where: { employeeId: { in: ps.map((p) => p.id) }, status: "Approved", date: { gte: toDate(q.from), lte: toDate(q.to) } }, select: { employeeId: true, date: true, minutes: true } });
  const otOf = new Map(ot.map((o) => [`${o.employeeId}:${isoDate(o.date)}`, o.minutes]));
  const rows: HrReportRow[] = [];
  for (const p of ps)
    for (const d of days) {
      const key = `${p.id}:${d}`;
      const r = records.get(key);
      if (!r) continue;
      const t = timing(r, plans.get(key));
      rows.push({ code: p.employeeCode, name: p.name, date: dmy(d), day: r.day, shift: t.shift, in: r.inTime ?? "", out: r.outTime ?? "", hours: r2(workedMinutes(r) / 60), lateMin: t.lateMin, earlyOutMin: t.earlyOutMin, ot: r2((otOf.get(key) ?? 0) / 60), status: r.actualAttendance });
    }
  return withTotals(
    [col("code", "Employee ID"), col("name", "Employee Name"), col("date", "Date"), col("day", "Day"), col("shift", "Shift"), col("in", "In Time"), col("out", "Out Time"), col("hours", "Worked Hours", "number"), col("lateMin", "Late (min)", "number"), col("earlyOutMin", "Early Out (min)", "number"), col("ot", "OT Hours", "number"), col("status", "Status")],
    rows,
  );
};

const reportEarlyInOut: Runner = async (actor, q) => {
  const { people: ps, days, records, plans } = await attendanceData(actor, q);
  const rows: HrReportRow[] = [];
  for (const p of ps)
    for (const d of days) {
      const key = `${p.id}:${d}`;
      const r = records.get(key);
      if (!r || !r.inTime) continue;
      const t = timing(r, plans.get(key));
      if (!t.earlyInMin && !t.earlyOutMin) continue;
      rows.push({ ...who(p), date: dmy(d), shift: t.shift, in: r.inTime ?? "", out: r.outTime ?? "", earlyIn: t.earlyInMin, earlyOut: t.earlyOutMin });
    }
  return withTotals([...EMP_COLS, col("date", "Date"), col("shift", "Shift"), col("in", "In Time"), col("out", "Out Time"), col("earlyIn", "Early In (min)", "number"), col("earlyOut", "Early Out (min)", "number")], rows, "Days an employee punched in before the shift start or out before the shift end.");
};

const reportBreakInOut: Runner = async (actor, q) => {
  const { people: ps, days, byDay } = await punchDays(actor, q);
  const rows: HrReportRow[] = [];
  for (const p of ps)
    for (const d of days) {
      const times = byDay.get(`${p.id}:${d}`);
      if (!times || times.length < 3) continue;
      const b = breaks(times);
      rows.push({
        ...who(p),
        date: dmy(d),
        in: clock.format(times[0]),
        breaks: b.pairs.map((x) => `${clock.format(x.out)} → ${clock.format(x.in)}`).join(", "),
        out: clock.format(times[times.length - 1]),
        punches: times.length,
        minutes: b.minutes,
      });
    }
  return withTotals([...EMP_COLS, col("date", "Date"), col("in", "In"), col("breaks", "Break Out → In"), col("out", "Out"), col("punches", "Punches", "number"), col("minutes", "Break (min)", "number")], rows, "Punches between the first (in) and last (out) punch of the day are read as break out / break in pairs.");
};

const reportBreakTime: Runner = async (actor, q) => {
  const { people: ps, days, byDay } = await punchDays(actor, q);
  const rows: HrReportRow[] = [];
  for (const p of ps) {
    let breakDays = 0;
    let minutes = 0;
    let count = 0;
    for (const d of days) {
      const times = byDay.get(`${p.id}:${d}`);
      if (!times || times.length < 3) continue;
      const b = breaks(times);
      breakDays++;
      minutes += b.minutes;
      count += b.pairs.length;
    }
    if (breakDays) rows.push({ ...who(p), days: breakDays, breaks: count, minutes, total: hhmm(minutes), avg: r2(minutes / breakDays) });
  }
  return withTotals([...EMP_COLS, col("days", "Days with Break", "number"), col("breaks", "Breaks", "number"), col("minutes", "Break (min)", "number"), col("total", "Break (h:mm)"), col("avg", "Avg. per Day (min)", "number", true)], rows);
};

const reportLeave: Runner = async (actor, q) => {
  const leaves = await db().leaveApplication.findMany({
    where: { employee: employeeWhere(actor, q, true), fromDate: { lte: toDate(q.to) }, toDate: { gte: toDate(q.from) } },
    include: { employee: { select: { employeeCode: true, name: true, designation: true, department: true } } },
    orderBy: { fromDate: "asc" },
    take: 10000,
  });
  return withTotals(
    [...EMP_COLS, col("type", "Leave Type"), col("from", "From"), col("to", "To"), col("days", "Days", "number"), col("reason", "Reason"), col("status", "Status"), col("by", "Decided By")],
    leaves.map((l) => ({ ...who(l.employee), type: l.leaveType, from: dmy(isoDate(l.fromDate)), to: dmy(isoDate(l.toDate)), days: l.days, reason: l.reason, status: l.status, by: l.decidedByName ?? "" })),
  );
};

const reportMovement: Runner = async (actor, q) => {
  const moves = await db().movementApplication.findMany({
    where: { employee: employeeWhere(actor, q, true), fromDate: { lte: toDate(q.to) }, toDate: { gte: toDate(q.from) } },
    include: { employee: { select: { employeeCode: true, name: true, designation: true, department: true } } },
    orderBy: { fromDate: "asc" },
    take: 10000,
  });
  return withTotals(
    [...EMP_COLS, col("type", "Movement Type"), col("from", "From"), col("to", "To"), col("time", "Time"), col("location", "Location"), col("reason", "Reason"), col("status", "Status")],
    moves.map((m) => ({ ...who(m.employee), type: m.movementType, from: dmy(isoDate(m.fromDate)), to: dmy(isoDate(m.toDate)), time: `${m.startTime}-${m.endTime}`, location: m.location, reason: m.reason, status: m.status })),
  );
};

const reportOvertime: Runner = async (actor, q) => {
  const entries = await db().overtimeEntry.findMany({
    where: { employee: employeeWhere(actor, q, true), date: { gte: toDate(q.from), lte: toDate(q.to) } },
    include: { employee: { select: { employeeCode: true, name: true, designation: true, department: true } } },
    orderBy: [{ date: "asc" }],
    take: 20000,
  });
  return withTotals(
    [...EMP_COLS, col("date", "Date"), col("in", "In"), col("out", "Out"), col("worked", "Worked (h)", "number"), col("hours", "OT Hours", "number"), col("source", "Source"), col("status", "Status")],
    entries.map((e) => ({ ...who(e.employee), date: dmy(isoDate(e.date)), in: e.inTime ?? "", out: e.outTime ?? "", worked: r2((e.workedMinutes ?? 0) / 60), hours: r2(e.minutes / 60), source: e.source, status: e.status })),
  );
};

const reportRoster: Runner = async (actor, q) => {
  if (daysBetween(q.from, q.to).length > MAX_ATTENDANCE_DAYS) throw badRequest(`Choose at most ${MAX_ATTENDANCE_DAYS} days for this report.`);
  const days = await db().employeeCalendarDay.findMany({
    where: { employee: employeeWhere(actor, q), date: { gte: toDate(q.from), lte: toDate(q.to) } },
    include: { employee: { select: { employeeCode: true, name: true, designation: true, department: true } }, calendar: { select: { data: true } } },
    orderBy: [{ date: "asc" }],
    take: 50000,
  });
  return withTotals(
    [col("date", "Date"), ...EMP_COLS, col("code2", "Calendar Code"), col("calendar", "Calendar"), col("by", "Assigned By")],
    days.map((d) => ({
      date: dmy(isoDate(d.date)),
      ...who(d.employee),
      code2: d.code,
      calendar: d.code === "OFF" ? "Weekly Off" : d.code === "HOL" ? "Holiday" : String(record(d.calendar?.data).name ?? d.code),
      by: d.updatedByName ?? "",
    })),
    "Calendar days assigned by Calendar Assign / roster.",
  );
};

const reportGeneratedCalendar: Runner = async (actor, q) => {
  const days = daysBetween(q.from, q.to);
  if (days.length > MAX_ATTENDANCE_DAYS) throw badRequest(`Choose at most ${MAX_ATTENDANCE_DAYS} days for this report.`);
  const ps = await people(actor, q);
  const plans = await dayPlans(ps.map(toOption), q.from, q.to);
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short" });
  const rows: HrReportRow[] = [];
  for (const p of ps)
    for (const d of days) {
      const plan = plans.get(`${p.id}:${d}`);
      rows.push({
        code: p.employeeCode,
        name: p.name,
        date: dmy(d),
        day: weekday.format(toDate(d)),
        plan: !plan ? "Not assigned" : plan.kind === "work" ? `${plan.calendar.name} (${plan.calendar.shortCode})` : plan.kind === "off" ? "Weekly Off" : plan.title,
        time: plan?.kind === "work" ? `${plan.calendar.startTime}-${plan.calendar.endTime}` : "",
        source: !plan ? "" : plan.source === "assigned" ? "Calendar Assign" : plan.source === "roster" ? "Roster" : plan.source === "off-day" ? "Office off day" : "Holiday setup",
      });
    }
  return withTotals([col("code", "Employee ID"), col("name", "Employee Name"), col("date", "Date"), col("day", "Day"), col("plan", "Calendar"), col("time", "Time"), col("source", "Source")], rows);
};

const reportLeaveLedger: Runner = async (actor, q) => {
  const ps = await people(actor, q);
  const year = Number(q.to.slice(0, 4));
  const list = ps.slice(0, MAX_LEDGER_EMPLOYEES);
  const rows: HrReportRow[] = [];
  const balances: Awaited<ReturnType<typeof balanceOf>>[] = [];
  for (let i = 0; i < list.length; i += 10) balances.push(...(await Promise.all(list.slice(i, i + 10).map((p) => balanceOf({ id: p.id, officeId: p.officeId, gender: p.gender }, year)))));
  for (const [i, p] of list.entries()) {
    const balance = balances[i];
    for (const b of balance)
      rows.push({ code: p.employeeCode, name: p.name, department: p.department ?? "", type: b.leaveType, quota: b.quota ?? "Unlimited", carried: b.carried ?? 0, taken: b.taken, pending: b.pending, remaining: b.remaining ?? "Unlimited" });
  }
  return withTotals(
    [col("code", "Employee ID"), col("name", "Employee Name"), col("department", "Department"), col("type", "Leave Type"), col("quota", "Entitled", "number"), col("carried", "Carried", "number"), col("taken", "Taken", "number"), col("pending", "Pending", "number"), col("remaining", "Balance", "number")],
    rows,
    `Leave balance for ${year}.${ps.length > list.length ? ` Showing the first ${list.length} employees; filter by office or department for the rest.` : ""}`,
  );
};

const reportMonthlyPayroll: Runner = async (actor, q) => {
  const lines = await payrollLines(actor, q, false);
  return withTotals(
    [col("month", "Month"), col("office", "Office"), col("code", "Employee ID"), col("name", "Employee Name"), col("designation", "Designation"), col("gross", "Gross", "money"), col("earned", "Earned", "money"), col("additions", "Additions", "money"), col("deduction", "Deduction", "money"), col("net", "Net Payable", "money"), col("status", "Batch Status")],
    lines.map((l) => ({ month: l.batch.month, office: l.batch.office.name, code: l.employeeCode, name: l.employeeName, designation: l.designation ?? "", gross: num(l.grossSalary), earned: num(l.earnedGross), additions: num(l.additions), deduction: num(l.totalDeduction), net: num(l.netPayable), status: l.batch.status })),
  );
};

const reportShortSalary: Runner = async (actor, q) => {
  const lines = await payrollLines(actor, q, false);
  return withTotals(
    [col("month", "Month"), col("code", "Employee ID"), col("name", "Employee Name"), col("designation", "Designation"), col("gross", "Gross", "money"), col("net", "Net Payable", "money"), col("method", "Pay Method")],
    lines.map((l) => ({ month: l.batch.month, code: l.employeeCode, name: l.employeeName, designation: l.designation ?? "", gross: num(l.grossSalary), net: num(l.netPayable), method: l.payMethod.toUpperCase() })),
  );
};

const reportSalarySheet: Runner = async (actor, q) => {
  const lines = await payrollLines(actor, q, false);
  const codes = [...new Set(lines.flatMap((l) => Object.keys(componentsOf(l.components))))].sort();
  return withTotals(
    [
      col("month", "Month"),
      col("code", "Employee ID"),
      col("name", "Employee Name"),
      col("designation", "Designation"),
      col("department", "Department"),
      col("gross", "Gross", "money"),
      col("basic", "Basic", "money"),
      col("houseRent", "House Rent", "money"),
      col("medical", "Medical", "money"),
      col("transport", "Transport", "money"),
      ...codes.map((c) => col(`c_${c}`, c, "money")),
      col("earned", "Earned Gross", "money"),
      col("additions", "Additions", "money"),
      col("attDed", "Attendance Ded.", "money"),
      col("otherDed", "Other Ded.", "money"),
      col("net", "Net Payable", "money"),
      col("method", "Pay Method"),
      col("account", "Bank / MFS"),
      col("status", "Status"),
    ],
    lines.map((l) => {
      const comps = componentsOf(l.components);
      const row: HrReportRow = {
        month: l.batch.month,
        code: l.employeeCode,
        name: l.employeeName,
        designation: l.designation ?? "",
        department: l.department ?? "",
        gross: num(l.grossSalary),
        basic: num(l.basic),
        houseRent: num(l.houseRent),
        medical: num(l.medical),
        transport: num(l.transport),
        earned: num(l.earnedGross),
        additions: num(l.additions),
        attDed: num(l.attendanceDeduction),
        otherDed: num(l.otherDeduction),
        net: num(l.netPayable),
        method: l.payMethod.toUpperCase(),
        account: [l.bankOrProvider, l.accountNo].filter(Boolean).join(" · "),
        status: l.batch.status,
      };
      for (const c of codes) row[`c_${c}`] = comps[c] ?? 0;
      return row;
    }),
    codes.includes(PF_CODE) ? `${PF_CODE} = provident fund deduction.` : undefined,
  );
};

const reportPfStatement: Runner = async (actor, q) => {
  const [lines, ratio] = await Promise.all([payrollLines(actor, q, true), employerPfRatio()]);
  const running = new Map<string, number>();
  const rows: HrReportRow[] = [];
  for (const l of [...lines].sort((a, b) => a.employeeCode.localeCompare(b.employeeCode) || a.batch.month.localeCompare(b.batch.month))) {
    const own = componentsOf(l.components)[PF_CODE] ?? 0;
    if (!own) continue;
    const employer = r2(own * ratio(l.batch.officeId, l.batch.month));
    const balance = r2((running.get(l.employeeId) ?? 0) + own + employer);
    running.set(l.employeeId, balance);
    rows.push({ code: l.employeeCode, name: l.employeeName, month: l.batch.month, own, employer, total: r2(own + employer), balance });
  }
  return withTotals(
    [col("code", "Employee ID"), col("name", "Employee Name"), col("month", "Month"), col("own", "Employee Contribution", "money"), col("employer", "Employer Contribution", "money"), col("total", "Total", "money"), col("balance", "Cumulative", "money", true)],
    rows,
    "From approved salary batches. Employer share follows the PF Setup Employer % in force.",
  );
};

const reportPf: Runner = async (actor, q) => {
  const [lines, ratio] = await Promise.all([payrollLines(actor, q, true), employerPfRatio()]);
  const byEmployee = new Map<string, HrReportRow & { own: number; employer: number; months: number }>();
  for (const l of lines) {
    const own = componentsOf(l.components)[PF_CODE] ?? 0;
    if (!own) continue;
    const row = byEmployee.get(l.employeeId) ?? { code: l.employeeCode, name: l.employeeName, designation: l.designation ?? "", department: l.department ?? "", months: 0, own: 0, employer: 0, total: 0 };
    row.months++;
    row.own = r2(row.own + own);
    row.employer = r2(row.employer + own * ratio(l.batch.officeId, l.batch.month));
    row.total = r2(row.own + row.employer);
    byEmployee.set(l.employeeId, row);
  }
  return withTotals(
    [...EMP_COLS, col("months", "Months", "number", true), col("own", "Employee Contribution", "money"), col("employer", "Employer Contribution", "money"), col("total", "Total", "money")],
    [...byEmployee.values()].sort((a, b) => String(a.code).localeCompare(String(b.code))),
    "From approved salary batches.",
  );
};

const reportJoining: Runner = async (actor, q) => {
  const ps = await people(actor, q, { joiningDate: { gte: toDate(q.from), lte: toDate(q.to) } }, true);
  return withTotals(
    [...EMP_COLS, col("office", "Office"), col("joining", "Joining Date"), col("confirmation", "Confirmation Date"), col("type", "Employee Type"), col("gross", "Gross Salary", "money"), col("mobile", "Mobile")],
    ps.map((p) => ({ ...who(p), office: p.office.name, joining: dmy(isoDate(p.joiningDate)), confirmation: p.confirmationDate ? dmy(isoDate(p.confirmationDate)) : "", type: p.employeeType ?? "", gross: grossOf(p.salary), mobile: p.mobile ?? "" })),
  );
};

const reportEntryRecord: Runner = async (actor, q) => {
  const ps = await people(actor, q, { createdAt: { gte: dhakaStart(q.from), lte: dhakaEnd(q.to) } }, true);
  const when = new Intl.DateTimeFormat("en-GB", { timeZone: process.env.APP_TIMEZONE || "Asia/Dhaka", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  return withTotals(
    [...EMP_COLS, col("office", "Office"), col("joining", "Joining Date"), col("created", "Entered On"), col("updated", "Last Updated"), col("by", "Last Action By"), col("status", "Status")],
    ps.map((p) => ({ ...who(p), office: p.office.name, joining: dmy(isoDate(p.joiningDate)), created: when.format(p.createdAt), updated: when.format(p.updatedAt), by: p.updatedBy?.name ?? "", status: p.isActive ? "Active" : "Inactive" })),
  );
};

const reportAdvanced: Runner = async (actor, q) => {
  const ps = await people(actor, q, {}, true);
  return withTotals(
    [
      ...EMP_COLS,
      col("section", "Section"),
      col("office", "Office"),
      col("unit", "Business Unit"),
      col("type", "Employee Type"),
      col("joining", "Joining Date"),
      col("gender", "Gender"),
      col("dob", "Date of Birth"),
      col("blood", "Blood Group"),
      col("mobile", "Mobile"),
      col("nid", "NID"),
      col("supervisor", "Supervisor"),
      col("salaryType", "Salary Type"),
      col("gross", "Gross Salary", "money"),
      col("method", "Pay Method"),
      col("account", "Bank / MFS"),
      col("ot", "OT"),
      col("pf", "PF"),
      col("status", "Status"),
    ],
    ps.map((p) => ({
      ...who(p),
      section: p.departmentSection ?? "",
      office: p.office.name,
      unit: p.office.businessUnit.name,
      type: p.employeeType ?? "",
      joining: dmy(isoDate(p.joiningDate)),
      gender: p.gender ?? "",
      dob: p.dateOfBirth ? dmy(isoDate(p.dateOfBirth)) : "",
      blood: p.bloodGroup ?? "",
      mobile: p.mobile ?? "",
      nid: p.nidNumber ?? "",
      supervisor: p.supervisor ?? "",
      salaryType: p.salary?.salaryType ?? "",
      gross: grossOf(p.salary),
      method: payMethodOf(p.salary),
      account: accountOf(p.salary),
      ot: p.salary?.eligibleOT ? "Yes" : "No",
      pf: p.salary?.eligiblePF ? "Yes" : "No",
      status: p.isActive ? "Active" : "Inactive",
    })),
  );
};

const reportBonus: Runner = async (actor, q) => {
  const lines = await db().bonusLine.findMany({
    where: { employee: employeeWhere(actor, q, true), bonusRun: { bonusDate: { gte: toDate(q.from), lte: toDate(q.to) }, status: { not: "Rejected" } } },
    include: { bonusRun: { select: { name: true, bonusDate: true, percentOfGross: true, status: true } }, employee: { select: { designation: true, department: true } } },
    orderBy: [{ bonusRun: { bonusDate: "asc" } }, { employeeCode: "asc" }],
    take: 20000,
  });
  return withTotals(
    [col("bonus", "Bonus"), col("date", "Bonus Date"), col("code", "Employee ID"), col("name", "Employee Name"), col("designation", "Designation"), col("office", "Office"), col("service", "Service (months)", "number", true), col("gross", "Gross", "money"), col("percent", "% of Gross", "percent", true), col("amount", "Bonus Amount", "money"), col("status", "Status")],
    lines.map((l) => ({ bonus: l.bonusRun.name, date: dmy(isoDate(l.bonusRun.bonusDate)), code: l.employeeCode, name: l.employeeName, designation: l.employee.designation ?? "", office: l.officeName, service: l.serviceMonths, gross: num(l.grossSalary), percent: num(l.bonusRun.percentOfGross), amount: num(l.amount), status: l.bonusRun.status })),
  );
};

const reportIncrement: Runner = async (actor, q) => {
  const rows = await db().salaryIncrement.findMany({
    where: { employee: employeeWhere(actor, q, true), effectiveDate: { gte: toDate(q.from), lte: toDate(q.to) } },
    include: { employee: { select: { employeeCode: true, name: true, designation: true, department: true } } },
    orderBy: [{ effectiveDate: "asc" }],
    take: 10000,
  });
  return withTotals(
    [...EMP_COLS, col("date", "Effective Date"), col("type", "Type"), col("value", "Value", "number", true), col("previous", "Previous Gross", "money"), col("newGross", "New Gross", "money"), col("increase", "Increase", "money"), col("status", "Status"), col("remarks", "Remarks")],
    rows.map((i) => ({
      ...who(i.employee),
      date: dmy(isoDate(i.effectiveDate)),
      type: i.incrementType,
      value: num(i.value),
      previous: num(i.previousGross),
      newGross: num(i.newGross),
      increase: r2(num(i.newGross) - num(i.previousGross)),
      status: i.status,
      remarks: i.remarks ?? "",
    })),
  );
};

const reportCompensation: Runner = async (actor, q) => {
  const from = q.from.slice(0, 7);
  const to = q.to.slice(0, 7);
  const rows = await db().employeeSalaryAdjustment.findMany({
    where: { employee: employeeWhere(actor, q, true), fromMonth: { lte: to }, toMonth: { gte: from } },
    include: { employee: { select: { employeeCode: true, name: true, designation: true, department: true } } },
    orderBy: [{ fromMonth: "asc" }],
    take: 10000,
  });
  const monthIndex = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7));
  return withTotals(
    [...EMP_COLS, col("type", "Type"), col("fromMonth", "From Month"), col("toMonth", "To Month"), col("amount", "Monthly Amount", "money", true), col("months", "Months in Period", "number", true), col("addition", "Addition", "money"), col("deduction", "Deduction", "money")],
    rows.map((a) => {
      const months = Math.max(0, Math.min(monthIndex(a.toMonth), monthIndex(to)) - Math.max(monthIndex(a.fromMonth), monthIndex(from)) + 1);
      const total = r2(num(a.amount) * months);
      return { ...who(a.employee), type: a.type === "addition" ? "Addition / Incentive" : "Deduction", fromMonth: a.fromMonth, toMonth: a.toMonth, amount: num(a.amount), months, addition: a.type === "addition" ? total : 0, deduction: a.type === "addition" ? 0 : total };
    }),
    "Salary additions (incentives) and deductions set on the employee for the months of the period.",
  );
};

const reportVisit: Runner = async (actor, q) => {
  const visits = await db().rtmVisit.findMany({
    where: { employee: employeeWhere(actor, q, true), visitedAt: { gte: dhakaStart(q.from), lte: dhakaEnd(q.to) } },
    include: { employee: { select: { employeeCode: true, name: true, designation: true, department: true } }, outlet: { select: { code: true, name: true } } },
    orderBy: { visitedAt: "asc" },
    take: 20000,
  });
  const when = new Intl.DateTimeFormat("en-GB", { timeZone: process.env.APP_TIMEZONE || "Asia/Dhaka", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const KIND: Record<string, string> = { CHECK_IN: "Check In", VISIT: "Visit", CHECK_OUT: "Check Out" };
  return withTotals(
    [...EMP_COLS, col("when", "Time"), col("kind", "Type"), col("outlet", "Outlet"), col("location", "Location"), col("remarks", "Remarks")],
    visits.map((v) => ({
      ...who(v.employee),
      when: when.format(v.visitedAt),
      kind: KIND[v.kind] ?? v.kind,
      outlet: v.outlet ? `${v.outlet.code} · ${v.outlet.name}` : "",
      location: v.latitude != null && v.longitude != null ? `${num(v.latitude).toFixed(5)}, ${num(v.longitude).toFixed(5)}` : "",
      remarks: v.remarks ?? "",
    })),
  );
};

const reportDailyAttendanceReport: Runner = async (actor, q) => {
  const day = q.to;
  const { people: ps, records } = await attendanceData(actor, { ...q, from: day, to: day });
  const groups = new Map<string, { department: string; total: number; present: number; late: number; absent: number; leave: number; off: number; none: number }>();
  for (const p of ps) {
    const dept = p.department || "Not set";
    const g = groups.get(dept) ?? { department: dept, total: 0, present: 0, late: 0, absent: 0, leave: 0, off: 0, none: 0 };
    g.total++;
    const s = records.get(`${p.id}:${day}`)?.actualAttendance;
    if (s === "Present") g.present++;
    else if (s === "Late") g.late++;
    else if (s === "Absent") g.absent++;
    else if (s === "Leave") g.leave++;
    else if (s === "Offday" || s === "Holiday") g.off++;
    else g.none++;
    groups.set(dept, g);
  }
  return withTotals(
    [col("department", "Department"), col("total", "Employees", "number"), col("present", "Present", "number"), col("late", "Late", "number"), col("absent", "Absent", "number"), col("leave", "Leave", "number"), col("off", "Off / Holiday", "number"), col("none", "Not Recorded", "number")],
    [...groups.values()].sort((a, b) => a.department.localeCompare(b.department)),
    `Attendance on ${dmy(day)}.`,
  );
};

// ── Letters and certificates ─────────────────────────────────────────────────

async function onePerson(actor: Actor, q: PayrollReportQuery): Promise<Person> {
  if (!q.employeeId) throw badRequest("Select an employee for this document.");
  const [p] = await people(actor, q, {}, true);
  if (!p) throw badRequest("Select an employee for this document.");
  return p;
}
const today = () => isoDate(new Date());
const docRef = (prefix: string, p: Person) => `${prefix}/${p.employeeCode}/${today().slice(0, 4)}`;
const recipientOf = (p: Person) => [p.name, [p.designation, p.department].filter(Boolean).join(", "), `Employee ID: ${p.employeeCode}`, p.presentAddress ?? ""].filter(Boolean);
const salaryTable = (p: Person): [string, string][] => {
  const parts = salaryParts(p.salary);
  return [...parts.map(([k, v]) => [k, bdt(v)] as [string, string]), ["Gross Salary (monthly)", bdt(grossOf(p.salary))]];
};
const employeeTable = (p: Person): [string, string][] => [
  ["Employee ID", p.employeeCode],
  ["Name", p.name],
  ["Designation", p.designation ?? ""],
  ["Department", p.department ?? ""],
  ["Office", p.office.name],
  ["Joining Date", longDate.format(p.joiningDate)],
];

function docResult(p: Person, doc: HrDocument): HrReportResult {
  return withTotals([col("code", "Employee ID"), col("name", "Employee Name"), col("document", "Document"), col("date", "Date")], [{ code: p.employeeCode, name: p.name, document: doc.title, date: doc.date }], undefined, [doc]);
}

const reportSalaryCertificate: Runner = async (actor, q) => {
  const p = await onePerson(actor, q);
  if (!p.salary) throw badRequest("This employee has no salary set up.");
  const company = p.office.businessUnit.name;
  const working = p.isActive && !p.terminationDate;
  return docResult(p, {
    id: p.id,
    title: "Salary Certificate",
    reference: docRef("SC", p),
    date: longDate.format(toDate(today())),
    recipient: [],
    subject: "To Whom It May Concern",
    salutation: "",
    paragraphs: [
      `This is to certify that ${p.name}, ${p.designation ?? "employee"}${p.department ? ` of the ${p.department} department` : ""}, Employee ID ${p.employeeCode}, ${working ? "has been working" : "worked"} with ${company} since ${longDate.format(p.joiningDate)}${!working && p.terminationDate ? ` until ${longDate.format(p.terminationDate)}` : ""}.`,
      `${working ? "The present" : "The last"} monthly salary is ${bdt(grossOf(p.salary))}, made up as below.`,
      "This certificate is issued on request, without any liability on the part of the company.",
    ],
    tables: [{ heading: "Salary break-up", rows: salaryTable(p) }],
    closing: ["Authorized Signatory", "Human Resources", company],
  });
};

const reportSalaryTaxCertificate: Runner = async (actor, q) => {
  const p = await onePerson(actor, q);
  const lines = await payrollLines(actor, { ...q, employeeId: p.id }, true);
  if (!lines.length) throw badRequest("No approved salary was found for this employee in the period.");
  const sum = (f: (l: (typeof lines)[number]) => number) => r2(lines.reduce((t, l) => t + f(l), 0));
  const pf = sum((l) => componentsOf(l.components)[PF_CODE] ?? 0);
  const basic = sum((l) => num(l.basic));
  const houseRent = sum((l) => num(l.houseRent));
  const medical = sum((l) => num(l.medical));
  const transport = sum((l) => num(l.transport));
  const earned = sum((l) => num(l.earnedGross));
  const additions = sum((l) => num(l.additions));
  const deductions = sum((l) => num(l.totalDeduction));
  const net = sum((l) => num(l.netPayable));
  const company = p.office.businessUnit.name;
  const doc: HrDocument = {
    id: p.id,
    title: "Salary Tax Certificate",
    reference: docRef("STC", p),
    date: longDate.format(toDate(today())),
    recipient: [],
    subject: "To Whom It May Concern",
    salutation: "",
    paragraphs: [
      `This is to certify that ${p.name}, ${p.designation ?? "employee"}, Employee ID ${p.employeeCode}, of ${company} received the salary and benefits below for ${lines.length} month(s) from ${longDate.format(toDate(`${lines[0].batch.month}-01`))} to the end of ${lines[lines.length - 1].batch.month}.`,
      "Figures are taken from approved salary sheets. Tax deducted at source, if any, is shown in the deductions.",
    ],
    tables: [
      { heading: "Employee", rows: employeeTable(p) },
      {
        heading: "Income for the period",
        rows: [
          ["Basic", bdt(basic)],
          ["House Rent", bdt(houseRent)],
          ["Medical", bdt(medical)],
          ["Transport / Conveyance", bdt(transport)],
          ["Earned gross (after attendance)", bdt(earned)],
          ["Allowances and additions", bdt(additions)],
          ["Provident fund (employee)", bdt(pf)],
          ["Total deductions", bdt(deductions)],
          ["Net salary paid", bdt(net)],
        ],
      },
    ],
    closing: ["Authorized Signatory", "Accounts & Human Resources", company],
  };
  return withTotals(
    [col("month", "Month"), col("earned", "Earned Gross", "money"), col("additions", "Additions", "money"), col("pf", "PF", "money"), col("deduction", "Deduction", "money"), col("net", "Net Paid", "money")],
    lines.map((l) => ({ month: l.batch.month, earned: num(l.earnedGross), additions: num(l.additions), pf: componentsOf(l.components)[PF_CODE] ?? 0, deduction: num(l.totalDeduction), net: num(l.netPayable) })),
    undefined,
    [doc],
  );
};

const reportAppointmentLetter: Runner = async (actor, q) => {
  const p = await onePerson(actor, q);
  const company = p.office.businessUnit.name;
  return docResult(p, {
    id: p.id,
    title: "Appointment Letter",
    reference: docRef("AL", p),
    date: longDate.format(toDate(today())),
    recipient: recipientOf(p),
    subject: `Appointment as ${p.designation ?? "employee"}`,
    salutation: `Dear ${p.name},`,
    paragraphs: [
      `With reference to your application and the interview you had with us, we are pleased to appoint you as ${p.designation ?? "employee"}${p.department ? ` in the ${p.department} department` : ""} of ${company}, at our ${p.office.name} office, with effect from ${longDate.format(p.joiningDate)}.`,
      p.salary ? `Your monthly gross salary will be ${bdt(grossOf(p.salary))}, made up as shown below. Salary is paid monthly${p.salary.disbursementMode ? ` by ${p.salary.disbursementMode.toUpperCase()}` : ""}.` : "Your salary will be as agreed with Human Resources.",
      "Your service will be governed by the rules, policies and code of conduct of the company in force from time to time, including those on working hours, leave, attendance, confidentiality and separation.",
      "Please sign and return the duplicate copy of this letter as your acceptance of this appointment.",
    ],
    tables: p.salary ? [{ heading: "Salary break-up", rows: salaryTable(p) }] : [],
    closing: ["Yours sincerely,", "", "Authorized Signatory", "Human Resources", company],
  });
};

const reportAppointmentLetter2: Runner = async (actor, q) => {
  const p = await onePerson(actor, q);
  const company = p.office.businessUnit.name;
  return docResult(p, {
    id: p.id,
    title: "Letter of Appointment",
    reference: docRef("LOA", p),
    date: longDate.format(toDate(today())),
    recipient: recipientOf(p),
    subject: "Letter of Appointment",
    salutation: `Dear ${p.name},`,
    paragraphs: [
      `We are pleased to confirm your appointment with ${company} on the terms below.`,
      "Other terms of employment follow the company's HR policies. Please sign below to accept.",
    ],
    tables: [
      {
        heading: "Terms of appointment",
        rows: [
          ...employeeTable(p),
          ["Employee Type", p.employeeType ?? ""],
          ["Service Category", p.serviceCategory ?? ""],
          ["Reporting To", p.supervisor ?? p.lineManager ?? ""],
          ["Salary Type", p.salary?.salaryType ?? ""],
          ["Overtime", p.salary?.eligibleOT ? "Eligible" : "Not eligible"],
          ["Provident Fund", p.salary?.eligiblePF ? "Eligible as per PF policy" : "Not eligible"],
        ],
      },
      ...(p.salary ? [{ heading: "Monthly salary", rows: salaryTable(p) }] : []),
    ],
    closing: ["For " + company, "", "Authorized Signatory", "", "Accepted by: ____________________   Date: __________"],
  });
};

const RUNNERS: Record<PayrollReportQuery["type"], Runner> = {
  EMPLOYEE: reportEmployee,
  DAILY_ATTENDANCE: reportDailyAttendance,
  ATTENDANCE_SUMMARY: reportAttendanceSummary,
  LEAVE: reportLeave,
  MOVEMENT: reportMovement,
  OVERTIME: reportOvertime,
  MONTHLY_PAYROLL: reportMonthlyPayroll,
  ROSTER: reportRoster,
  SALARY_CERTIFICATE: reportSalaryCertificate,
  SALARY_TAX_CERTIFICATE: reportSalaryTaxCertificate,
  EARLY_IN_OUT: reportEarlyInOut,
  BREAK_IN_OUT: reportBreakInOut,
  LEAVE_LEDGER: reportLeaveLedger,
  PF_STATEMENT: reportPfStatement,
  GENERATED_CALENDAR: reportGeneratedCalendar,
  JOINING_INFORMATION: reportJoining,
  ATTENDANCE_REGISTER: reportAttendanceRegister,
  EMPLOYEE_BONUS: reportBonus,
  APPOINTMENT_LETTER: reportAppointmentLetter,
  SHORT_SALARY_REPORT: reportShortSalary,
  APPOINTMENT_LETTER_2: reportAppointmentLetter2,
  COMPENSATION_INCENTIVE: reportCompensation,
  ATTENDANCE_WITH_CALENDAR: reportAttendanceWithCalendar,
  ADVANCED_REPORT: reportAdvanced,
  PF_REPORT: reportPf,
  DAILY_ATTENDANCE_REPORT: reportDailyAttendanceReport,
  JOB_CARD: reportJobCard,
  INCREMENT_HISTORY: reportIncrement,
  MONTHLY_SALARY_SHEET: reportSalarySheet,
  VISIT_REPORT: reportVisit,
  PERIODIC_ATTENDANCE: reportPeriodicAttendance,
  BREAK_TIME_REPORT: reportBreakTime,
  EMPLOYEE_ENTRY_RECORD: reportEntryRecord,
};

/** Runs one Payroll Report (HR only; employees limited to the actor's companies). */
export async function runPayrollReport(actor: Actor, q: PayrollReportQuery): Promise<HrReportResult> {
  requireHr(actor);
  return RUNNERS[q.type](actor, q);
}

/** Departments for the filter bar. */
export async function payrollReportDepartments(actor: Actor): Promise<string[]> {
  requireHr(actor);
  const rows = await db().employee.findMany({ where: { ...employeeScope(actor), department: { not: null } }, distinct: ["department"], select: { department: true }, orderBy: { department: "asc" } });
  return rows.map((r) => r.department!).filter(Boolean);
}

/** Employees for the filter bar's search. */
export async function payrollReportEmployees(actor: Actor, search: string, officeId?: string) {
  requireHr(actor);
  const text = search.trim().slice(0, 100);
  const rows = await db().employee.findMany({
    where: {
      ...employeeScope(actor),
      ...(officeId ? { officeId } : {}),
      ...(text ? { OR: [{ employeeCode: { contains: text, mode: "insensitive" } }, { name: { contains: text, mode: "insensitive" } }] } : {}),
    },
    orderBy: { employeeCode: "asc" },
    take: 20,
    select: { id: true, employeeCode: true, name: true, designation: true, isActive: true },
  });
  return rows.map((e) => ({ id: e.id, code: e.employeeCode, name: e.name, designation: e.designation ?? "", active: e.isActive }));
}

export { breaks as breakPairs, clockMinutes };
