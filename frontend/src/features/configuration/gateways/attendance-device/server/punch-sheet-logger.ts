import { db } from "@/lib/prisma/client";
import {
  attendanceRules,
  calendarStatus,
  dayKey,
  ruleFor,
  statusOf,
  TIME_ZONE,
} from "@/features/hrm/attendance/services/attendance.service";
import { dayPlans } from "@/features/hrm/attendance/services/day-plan.service";

const SHEET_TIMEOUT_MS = 10_000;

const timeFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

/** Formats YYYY-MM-DD as D/M/YYYY (e.g. 8/12/2026) to match the attendance sheet header. */
function formatSheetDate(ymd: string): string {
  const [y, m, d] = ymd.split("-");
  if (!y || !m || !d) return ymd;
  return `${Number(d)}/${Number(m)}/${y}`;
}

export interface PunchSheetEntry {
  deviceUserId: string;
  employeeId: string | null;
  punchTime: Date;
  deviceName: string;
}

/**
 * Appends/updates newly recorded biometric punch machine entries in the locked
 * Google Sheet attendance matrix (Date columns with In/Out + red Late highlight)
 * via Apps Script Web App. Never throws or blocks attendance ingestion.
 */
export async function logPunchesToGoogleSheet(entries: PunchSheetEntry[]): Promise<void> {
  if (entries.length === 0) return;
  if (process.env.VITEST || process.env.NODE_ENV === "test") return;

  const url = process.env.ATTENDANCE_SHEET_WEBHOOK_URL?.trim();
  const secret = process.env.ATTENDANCE_SHEET_WEBHOOK_SECRET?.trim();
  if (!url || !secret) return;

  try {
    const employeeIds = [...new Set(entries.map((e) => e.employeeId).filter((id): id is string => Boolean(id)))];
    const employees = employeeIds.length
      ? await db().employee.findMany({
          where: { id: { in: employeeIds } },
          select: {
            id: true,
            employeeCode: true,
            name: true,
            designation: true,
            department: true,
            officeId: true,
            office: { select: { name: true } },
          },
        })
      : [];
    const empById = new Map(employees.map((e) => [e.id, e]));

    const ymds = entries.map((e) => dayKey.format(e.punchTime)).sort();
    const minDay = ymds[0];
    const maxDay = ymds[ymds.length - 1];
    const [plans, rules] = employees.length
      ? await Promise.all([dayPlans(employees, minDay, maxDay), attendanceRules(maxDay)])
      : [new Map(), []];

    const rows = entries.map((entry) => {
      const ymd = dayKey.format(entry.punchTime);
      const emp = entry.employeeId ? empById.get(entry.employeeId) : undefined;
      let isLate = false;
      if (emp) {
        const plan = plans.get(`${emp.id}:${ymd}`);
        const rule = ruleFor(rules, emp.officeId, ymd);
        if (plan?.kind === "work") {
          const st = calendarStatus(entry.punchTime, plan.calendar, rule);
          isLate = st === "Late" || st === "Absent";
        } else if (!plan) {
          const st = statusOf(entry.punchTime, rule);
          isLate = st === "Late" || st === "Absent";
        }
      }
      return {
        date: formatSheetDate(ymd),
        time: timeFmt.format(entry.punchTime),
        employeeCode: emp?.employeeCode ?? entry.deviceUserId,
        name: emp?.name ?? `Unmatched (${entry.deviceUserId})`,
        designation: emp?.designation ?? "",
        department: emp?.department ?? "",
        office: emp?.office.name ?? "",
        device: entry.deviceName,
        isLate,
      };
    });

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "punch", secret, rows }),
      signal: AbortSignal.timeout(SHEET_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error(`[punch-sheet] webhook HTTP ${res.status}`);
    }
  } catch (error) {
    console.error("[punch-sheet] failed to append punches:", error instanceof Error ? error.message : error);
  }
}
