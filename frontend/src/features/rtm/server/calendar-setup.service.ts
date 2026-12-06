import { z } from "zod";
import { badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { MONTH, actorName, fromDbDate, toDbDate, unitIds } from "./common";

/**
 * RTM Configuration › Calendar Setup (Managerium): for a branch (business unit) and month,
 * which days are Working Days and which are Off Days. A month is saved whole: one row per day.
 */

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

export interface CalendarMonthRow {
  month: string;
  businessUnitId: string;
  branch: string;
  workingDays: number;
  offDays: number;
  updatedBy: string;
  updatedAt: string;
}

export interface CalendarDayRow {
  day: string;
  weekday: (typeof WEEKDAYS)[number];
  isOffDay: boolean;
}

/** The unit asked for when the actor may use it, else their first (the top bar's unit when one is picked). */
async function unitOf(actor: Actor, businessUnitId?: string) {
  const units = await unitIds(actor);
  if (businessUnitId && !units.includes(businessUnitId)) throw notFound("Business unit");
  const id = businessUnitId ?? units[0];
  if (!id) throw badRequest("You do not have access to any business unit.");
  return { id, units };
}

/** Every date of a YYYY-MM month. */
export function monthDays(month: string): string[] {
  if (!MONTH.test(month)) throw badRequest("Use a YYYY-MM month.");
  const [y, m] = month.split("-").map(Number);
  if (m < 1 || m > 12) throw badRequest("Use a YYYY-MM month.");
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
}

const weekdayOf = (day: string) => WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()];

function monthRange(month: string) {
  const days = monthDays(month);
  return { gte: toDbDate(days[0]), lte: toDbDate(days[days.length - 1]) };
}

const listQuery = z.object({
  businessUnitId: z.guid().optional(),
  year: z.string().regex(/^\d{4}$/, "Use a 4-digit year.").optional(),
  month: z.string().regex(/^(0?[1-9]|1[0-2])$/, "Use a month from 1 to 12.").optional(),
});

/** Saved calendars of a branch, one line per month (?year, ?month narrow it). */
export async function listCalendars(actor: Actor, q: Record<string, string | undefined>) {
  const input = listQuery.parse(q);
  const { id, units } = await unitOf(actor, input.businessUnitId);
  let range: { gte: Date; lte: Date } | undefined;
  if (input.year && input.month) range = monthRange(`${input.year}-${input.month.padStart(2, "0")}`);
  else if (input.year) range = { gte: toDbDate(`${input.year}-01-01`), lte: toDbDate(`${input.year}-12-31`) };

  const [businessUnits, days] = await Promise.all([
    db().businessUnit.findMany({ where: { id: { in: units } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db().rtmCalendarDay.findMany({ where: { businessUnitId: id, ...(range ? { day: range } : {}) }, select: { day: true, isOffDay: true, createdBy: true, updatedBy: true, updatedAt: true }, orderBy: { day: "asc" } }),
  ]);
  const branch = businessUnits.find((u) => u.id === id)?.name ?? "";
  const byMonth = new Map<string, CalendarMonthRow>();
  for (const d of days) {
    const day = fromDbDate(d.day);
    const month = day.slice(0, 7);
    if (input.month && !input.year && Number(month.slice(5)) !== Number(input.month)) continue;
    const row = byMonth.get(month) ?? { month, businessUnitId: id, branch, workingDays: 0, offDays: 0, updatedBy: "", updatedAt: "" };
    if (d.isOffDay) row.offDays += 1;
    else row.workingDays += 1;
    const at = d.updatedAt.toISOString();
    if (at >= row.updatedAt) {
      row.updatedAt = at;
      row.updatedBy = d.updatedBy ?? d.createdBy;
    }
    byMonth.set(month, row);
  }
  const months = [...byMonth.values()].sort((a, b) => b.month.localeCompare(a.month));
  return { businessUnitId: id, businessUnits, months };
}

/** Every day of a branch's month: as saved, else a Working Day. */
export async function calendarDays(actor: Actor, q: Record<string, string | undefined>) {
  const { id } = await unitOf(actor, q.businessUnitId);
  const month = q.month ?? "";
  const dates = monthDays(month);
  const saved = await db().rtmCalendarDay.findMany({ where: { businessUnitId: id, day: monthRange(month) }, select: { day: true, isOffDay: true } });
  const off = new Map(saved.map((s) => [fromDbDate(s.day), s.isOffDay]));
  const days: CalendarDayRow[] = dates.map((day) => ({ day, weekday: weekdayOf(day), isOffDay: off.get(day) ?? false }));
  return { businessUnitId: id, month, saved: saved.length > 0, days };
}

const saveInput = z.object({
  businessUnitId: z.guid("Pick a branch."),
  month: z.string().regex(MONTH, "Pick a year and month."),
  days: z.array(z.object({ day: z.string(), isOffDay: z.boolean() })).min(1, "Add the month's days first.").max(31),
});

/** Saves a branch's whole month: every day of it, each a Working Day or an Off Day. */
export async function saveCalendar(actor: Actor, body: unknown) {
  const input = saveInput.parse(body);
  const { id } = await unitOf(actor, input.businessUnitId);
  const dates = monthDays(input.month);
  const given = new Map(input.days.map((d) => [d.day, d.isOffDay]));
  if (given.size !== input.days.length) throw badRequest("A day is listed twice.");
  const missing = dates.filter((d) => !given.has(d));
  const extra = [...given.keys()].filter((d) => !dates.includes(d));
  if (missing.length || extra.length) throw badRequest(`Send every day of ${input.month}, and only those days.`);

  const by = actorName(actor);
  await db().$transaction(
    dates.map((day) =>
      db().rtmCalendarDay.upsert({
        where: { businessUnitId_day: { businessUnitId: id, day: toDbDate(day) } },
        create: { businessUnitId: id, day: toDbDate(day), isOffDay: given.get(day)!, createdBy: by },
        update: { isOffDay: given.get(day)!, updatedBy: by },
      }),
    ),
  );
  const offDays = dates.filter((d) => given.get(d)).length;
  return { month: input.month, businessUnitId: id, workingDays: dates.length - offDays, offDays };
}

/** Removes a branch's saved month. */
export async function removeCalendar(actor: Actor, q: Record<string, string | undefined>) {
  const { id } = await unitOf(actor, q.businessUnitId);
  const month = q.month ?? "";
  const { count } = await db().rtmCalendarDay.deleteMany({ where: { businessUnitId: id, day: monthRange(month) } });
  if (!count) throw notFound("Calendar");
  return { month, businessUnitId: id, removed: count };
}
