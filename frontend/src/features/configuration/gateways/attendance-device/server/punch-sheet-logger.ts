import { db } from "@/lib/prisma/client";
import { TIME_ZONE } from "@/features/hrm/attendance/services/attendance.service";

const SHEET_TIMEOUT_MS = 8_000;

const dateFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

const timeFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

export interface PunchSheetEntry {
  deviceUserId: string;
  employeeId: string | null;
  punchTime: Date;
  deviceName: string;
}

/**
 * Appends newly recorded biometric punch machine entries to an external
 * locked Google Sheet via Apps Script Web App. Never throws or blocks
 * attendance ingestion if the webhook is unconfigured or unreachable.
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
            office: { select: { name: true } },
          },
        })
      : [];
    const empById = new Map(employees.map((e) => [e.id, e]));

    const rows = entries.map((entry) => {
      const emp = entry.employeeId ? empById.get(entry.employeeId) : undefined;
      return {
        date: dateFmt.format(entry.punchTime).replace(/\//g, "-"),
        time: timeFmt.format(entry.punchTime),
        employeeCode: emp?.employeeCode ?? entry.deviceUserId,
        name: emp?.name ?? `Unmatched (${entry.deviceUserId})`,
        designation: emp?.designation ?? "",
        department: emp?.department ?? "",
        office: emp?.office.name ?? "",
        device: entry.deviceName,
      };
    });

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret, rows }),
      signal: AbortSignal.timeout(SHEET_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error(`[punch-sheet] webhook HTTP ${res.status}`);
    }
  } catch (error) {
    console.error("[punch-sheet] failed to append punches:", error instanceof Error ? error.message : error);
  }
}
