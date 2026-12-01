import type { Prisma } from "@/generated/prisma/client";
import { TIME_ZONE, dayKey } from "@/features/hrm/attendance/services/attendance.service";
import { officeScope } from "@/features/hrm/shared/hr-access";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/** Longest range the dashboard reads at once, so a typo can't scan years of punches. */
export const MAX_RANGE_DAYS = 366;

const isoDay = (value: string | null) => (value && ISO_DAY.test(value) && !Number.isNaN(Date.parse(value)) ? value : null);
const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** Offset (ms) of the app time zone from UTC at `instant`. */
function zoneOffset(instant: number) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/** The UTC instant at which local day `iso` starts in the app time zone (Asia/Dhaka). */
function zonedDayStart(iso: string) {
  const guess = Date.parse(`${iso}T00:00:00Z`);
  return new Date(guess - zoneOffset(guess));
}

export interface AnalyticsQuery {
  fromDate: string;
  toDate: string;
  /** Days in the range, inclusive. */
  days: number;
  departments: string[];
  officeWhere: Prisma.OfficeWhereInput;
  /** Every employee (active or not) in scope and matching the filters. */
  employeeWhere: Prisma.EmployeeWhereInput;
  /** Active employees in scope and matching the filters. */
  activeWhere: Prisma.EmployeeWhereInput;
  /** Bounds for @db.Date columns (leave / movement / calendar days). */
  dateFrom: Date;
  dateTo: Date;
  /** Bounds for punch timestamps: local-day start of fromDate (inclusive) to local-day start after toDate (exclusive). */
  punchFrom: Date;
  punchTo: Date;
}

/**
 * Reads the dashboard filters shared by every analytics endpoint:
 * fromDate / toDate (YYYY-MM-DD, local days), repeated businessUnitId, officeId and department.
 * Always narrowed to the actor's company scope.
 */
export function analyticsQuery(req: Request, actor: Actor): AnalyticsQuery {
  const sp = new URL(req.url).searchParams;
  const list = (name: string) => [...new Set(sp.getAll(name).map((v) => v.trim()).filter(Boolean))];

  const today = dayKey.format(new Date());
  let fromDate = isoDay(sp.get("fromDate")) ?? today;
  let toDate = isoDay(sp.get("toDate")) ?? fromDate;
  if (toDate < fromDate) [fromDate, toDate] = [toDate, fromDate];
  let days = Math.round((Date.parse(toDate) - Date.parse(fromDate)) / DAY_MS) + 1;
  if (days > MAX_RANGE_DAYS) {
    fromDate = addDays(toDate, -(MAX_RANGE_DAYS - 1));
    days = MAX_RANGE_DAYS;
  }

  const officeIds = list("officeId");
  const businessUnitIds = list("businessUnitId");
  const departments = list("department");

  const officeWhere: Prisma.OfficeWhereInput = {
    ...officeScope(actor),
    ...(officeIds.length ? { id: { in: officeIds } } : {}),
    ...(businessUnitIds.length ? { businessUnitId: { in: businessUnitIds } } : {}),
  };
  const employeeWhere: Prisma.EmployeeWhereInput = {
    office: officeWhere,
    ...(departments.length ? { department: { in: departments } } : {}),
  };

  return {
    fromDate,
    toDate,
    days,
    departments,
    officeWhere,
    employeeWhere,
    activeWhere: { ...employeeWhere, isActive: true },
    dateFrom: new Date(`${fromDate}T00:00:00Z`),
    dateTo: new Date(`${toDate}T00:00:00Z`),
    punchFrom: zonedDayStart(fromDate),
    punchTo: zonedDayStart(addDays(toDate, 1)),
  };
}

export interface DayStatus {
  /** Punched at least once in the range. */
  present: Set<string>;
  /** Approved leave overlapping the range and no punch. */
  onLeave: Set<string>;
  /** Approved movement overlapping the range, no punch and no leave. */
  onMovement: Set<string>;
}

/**
 * Splits the active employees into exclusive buckets so Present + On Leave +
 * On Movement + Absent always adds up to the active headcount: a punch wins,
 * then leave, then movement; everyone else is absent.
 */
export async function dayStatus(q: AnalyticsQuery): Promise<DayStatus> {
  const overlap = { status: "Approved", fromDate: { lte: q.dateTo }, toDate: { gte: q.dateFrom }, employee: q.activeWhere };
  const [punches, leaves, movements] = await Promise.all([
    db().attendancePunch.findMany({
      where: { punchTime: { gte: q.punchFrom, lt: q.punchTo }, employeeId: { not: null }, employee: q.activeWhere },
      select: { employeeId: true },
      distinct: ["employeeId"],
    }),
    db().leaveApplication.findMany({ where: overlap, select: { employeeId: true }, distinct: ["employeeId"] }),
    db().movementApplication.findMany({ where: overlap, select: { employeeId: true }, distinct: ["employeeId"] }),
  ]);
  const present = new Set(punches.map((p) => p.employeeId).filter((id): id is string => !!id));
  const onLeave = new Set(leaves.map((l) => l.employeeId).filter((id) => !present.has(id)));
  const onMovement = new Set(movements.map((m) => m.employeeId).filter((id) => !present.has(id) && !onLeave.has(id)));
  return { present, onLeave, onMovement };
}

export interface PayrollMonthTotals {
  month: string;
  gross: number;
  net: number;
  deductions: number;
  employees: number;
}

export interface PayrollSummary {
  /** Latest processed month on or before the requested one, or null when none. */
  month: string | null;
  latest: PayrollMonthTotals | null;
  byOffice: { officeId: string; office: string; businessUnit: string; gross: number; net: number; employees: number }[];
  /** Oldest first, up to `trendMonths` months ending at `month`. */
  trend: PayrollMonthTotals[];
}

/**
 * Payroll totals summed from payroll run lines (a run's gross/net are the sum of
 * its lines), so the department filter applies per employee.
 */
export async function payrollSummary(q: AnalyticsQuery, upToMonth: string, trendMonths = 6): Promise<PayrollSummary> {
  const lineWhere: Prisma.PayrollRunLineWhereInput = q.departments.length ? { employee: { department: { in: q.departments } } } : {};
  const runWhere: Prisma.PayrollRunWhereInput = {
    month: { lte: upToMonth },
    office: q.officeWhere,
    ...(q.departments.length ? { lines: { some: lineWhere } } : {}),
  };

  const months = await db().payrollRun.findMany({ where: runWhere, select: { month: true }, distinct: ["month"], orderBy: { month: "desc" }, take: trendMonths });
  if (months.length === 0) return { month: null, latest: null, byOffice: [], trend: [] };

  const runs = await db().payrollRun.findMany({
    where: { ...runWhere, month: { in: months.map((m) => m.month) } },
    select: { id: true, month: true, officeId: true, office: { select: { name: true, businessUnit: { select: { name: true } } } } },
  });
  const sums = await db().payrollRunLine.groupBy({
    by: ["payrollRunId"],
    where: { ...lineWhere, payrollRunId: { in: runs.map((r) => r.id) } },
    _sum: { grossSalary: true, netAmount: true },
    _count: { _all: true },
  });
  const sumOf = new Map(sums.map((s) => [s.payrollRunId, s]));

  const byMonth = new Map<string, PayrollMonthTotals>();
  const latestMonth = months[0].month;
  const byOffice: PayrollSummary["byOffice"] = [];
  for (const run of runs) {
    const s = sumOf.get(run.id);
    const gross = Number(s?._sum.grossSalary ?? 0);
    const net = Number(s?._sum.netAmount ?? 0);
    const employees = s?._count._all ?? 0;
    const totals = byMonth.get(run.month) ?? { month: run.month, gross: 0, net: 0, deductions: 0, employees: 0 };
    totals.gross += gross;
    totals.net += net;
    totals.employees += employees;
    byMonth.set(run.month, totals);
    if (run.month === latestMonth) byOffice.push({ officeId: run.officeId, office: run.office.name, businessUnit: run.office.businessUnit.name, gross, net, employees });
  }
  for (const totals of byMonth.values()) totals.deductions = Math.max(0, totals.gross - totals.net);

  return {
    month: latestMonth,
    latest: byMonth.get(latestMonth) ?? null,
    byOffice: byOffice.sort((a, b) => b.gross - a.gross),
    trend: [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month)),
  };
}
