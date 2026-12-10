import { z } from "zod";
import { AppError, badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { decideWithPipeline } from "@/lib/approval/engine";
import { db, type Prisma } from "@/lib/prisma/client";
import { calendarAreaScope } from "./calendar-territory.service";
import { fieldPlacement, salesForceScope, territoryFilters } from "./territory.service";
import { dhakaDay, dhakaDayBounds } from "./field-day.service";
import { DATE, MONTH, actorName, dateRange, documentNumber, fromDbDate, num, requireDistributor, requireEmployee, requireOutlet, toDbDate, unitIds, inOffice, distributorInOffice, employeeInOffice, selectedOffice } from "./common";
import { getSettings } from "./masters.service";
import { syncPartnerGroups } from "@/features/configuration/entity-master-data/customer/server/partner-groups";
import { noOrderText } from "./retail-order.service";

const text = (max: number) => z.string().trim().max(max).optional().transform((v) => v || undefined);
const optUuid = z.preprocess((v) => (v === "" ? undefined : v), z.guid().optional());
const DAY_NAMES = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];
const DAY_TYPES = ["WORKING", "WEEKEND", "HOLIDAY", "LEAVE"] as const;

async function employeeUnit(employeeId: string) {
  const e = await db().employee.findUniqueOrThrow({ where: { id: employeeId }, select: { office: { select: { businessUnitId: true } } } });
  return e.office.businessUnitId;
}

// ── SR calendar ──────────────────────────────────────────────────────────────

/** Every day of the month with its type: saved, or WORKING / WEEKEND from the weekly holiday. */
export async function getCalendar(actor: Actor, employeeId: string, month: string) {
  if (!MONTH.test(month)) throw badRequest("Use a YYYY-MM month.");
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return getCalendarRange(actor, employeeId, `${month}-01`, `${month}-${String(last).padStart(2, "0")}`);
}

/** Longest From – To span one calendar screen holds. */
const MAX_DAYS = 366;
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const weekdayOf = (day: string) => DAY_NAMES[new Date(`${day}T00:00:00Z`).getUTCDay()];

/** Every day From – To with its type: saved, or WORKING / WEEKEND from the weekly holiday. */
export async function getCalendarRange(actor: Actor, employeeId: string, from: string, to: string) {
  if (!DATE.test(from) || !DATE.test(to)) throw badRequest("Pick the From and To dates.");
  if (to < from) throw badRequest("To Date must be on or after From Date.");
  const count = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
  if (count > MAX_DAYS) throw badRequest(`Pick at most ${MAX_DAYS} days.`);
  const allowed = await calendarEmployeeScope(actor, employeeId);
  const unit = await employeeUnit(employeeId);
  const weekly = (await getSettings(unit)).weeklyHoliday;
  const saved = await db().rtmSrCalendarDay.findMany({
    where: { employeeId, day: { gte: toDbDate(from), lte: toDbDate(to) } },
    include: { route: { select: { name: true } } },
  });
  const byDay = new Map(saved.filter((d) => !allowed || !d.routeNodeId || allowed.has(d.routeNodeId)).map((d) => [fromDbDate(d.day), d]));
  const basePointId = await calendarBasePoint(employeeId, allowed);
  return Array.from({ length: count }, (_, i) => {
    const day = addDays(from, i);
    const weekday = weekdayOf(day);
    const s = byDay.get(day);
    const showRoute = !allowed || (s?.routeNodeId && allowed.has(s.routeNodeId));
    return {
      day,
      weekday,
      dayType: s?.dayType ?? (weekday === weekly ? "WEEKEND" : "WORKING"),
      remarks: s?.remarks ?? "",
      routeNodeId: showRoute ? s?.routeNodeId ?? "" : "",
      routeName: showRoute ? s?.route?.name ?? null : null,
      saved: !!s,
      basePointId,
    };
  });
}

async function calendarEmployeeScope(actor: Actor, employeeId: string) {
  await requireEmployee(actor, employeeId);
  const allowed = await calendarAreaScope(actor);
  if (allowed && !await db().salesTerritoryEmployee.findFirst({
    where: { employeeId, nodeId: { in: [...allowed] } }, select: { nodeId: true },
  })) throw new AppError(403, "FORBIDDEN", "This employee is outside your Sales Setup Base Point.");
  return allowed;
}

/** The Base Point the SR's routes hang under (the latest saved route). */
async function calendarBasePoint(employeeId: string, allowed?: Set<string>) {
  const lastRoute = await db().rtmSrCalendarDay.findFirst({ where: { employeeId, routeNodeId: allowed ? { in: [...allowed] } : { not: null } }, orderBy: { day: "desc" }, select: { route: { select: { parentId: true } } } });
  return lastRoute?.route?.parentId ?? null;
}

const calendarSchema = z.object({
  employeeId: z.guid(),
  /** Optional: when given, every day must be in it. */
  month: z.string().regex(MONTH).optional(),
  days: z.array(z.object({ day: z.string().regex(DATE), dayType: z.enum(DAY_TYPES), remarks: text(200), routeNodeId: optUuid })).max(MAX_DAYS),
});

/** Routes must be territory nodes of the SR's business unit. */
async function requireRoutes(unit: string, ids: (string | undefined | null)[], allowed?: Set<string>) {
  const routeIds = [...new Set(ids.filter((id): id is string => !!id))];
  if (allowed && routeIds.some((id) => !allowed.has(id))) throw new AppError(403, "FORBIDDEN", "A route is outside your Sales Setup Base Point.");
  if (routeIds.length && (await db().salesTerritoryNode.count({ where: { id: { in: routeIds }, businessUnitId: unit } })) !== routeIds.length) {
    throw badRequest("A route is not in this employee's business unit.");
  }
}

/** Saves the days shown (a month, or any From – To range): type and route of each date. */
export async function saveCalendar(actor: Actor, raw: unknown, mode?: "create" | "edit") {
  const input = calendarSchema.parse(raw);
  const allowed = await calendarEmployeeScope(actor, input.employeeId);
  const unit = await employeeUnit(input.employeeId);
  if (input.month && input.days.some((d) => !d.day.startsWith(input.month!))) throw badRequest("All days must be in the chosen month.");
  if (new Set(input.days.map((d) => d.day)).size !== input.days.length) throw badRequest("A date is listed twice.");
  await requireRoutes(unit, input.days.map((d) => d.routeNodeId), allowed);
  // Only working days have a route.
  for (const d of input.days) if (d.dayType !== "WORKING") d.routeNodeId = undefined;
  await db().$transaction(async (tx) => {
    await checkCalendarWrite(tx, input.employeeId, input.days.map((d) => toDbDate(d.day)), allowed, mode);
    await Promise.all(input.days.map((d) =>
      tx.rtmSrCalendarDay.upsert({
        where: { employeeId_day: { employeeId: input.employeeId, day: toDbDate(d.day) } },
        create: { businessUnitId: unit, employeeId: input.employeeId, day: toDbDate(d.day), dayType: d.dayType, remarks: d.remarks ?? null, routeNodeId: d.routeNodeId ?? null },
        update: { dayType: d.dayType, remarks: d.remarks ?? null, routeNodeId: d.routeNodeId ?? null },
      }),
    ));
  }, { isolationLevel: "Serializable" });
  if (input.month) return getCalendar(actor, input.employeeId, input.month);
  const sorted = input.days.map((d) => d.day).sort();
  return sorted.length ? getCalendarRange(actor, input.employeeId, sorted[0], sorted.at(-1)!) : [];
}

// ── Is Repeated: one route per weekday, every 7 days ─────────────────────────

/** How far ahead a weekly pattern is written (from today). */
export const REPEAT_DAYS = 365;

/**
 * The SR's weekly routes (Sunday … Saturday): for each weekday, the route of its
 * next saved date from today (else the latest before today).
 */
export async function getWeeklyRoutes(actor: Actor, employeeId: string, today = dhakaDay()) {
  const allowed = await calendarEmployeeScope(actor, employeeId);
  const near = async (where: Prisma.RtmSrCalendarDayWhereInput, order: "asc" | "desc") =>
    db().rtmSrCalendarDay.findMany({ where: { employeeId, ...where }, orderBy: { day: order }, take: 7 * 8, include: { route: { select: { name: true } } } });
  const rows = [...(await near({ day: { gte: toDbDate(today) } }, "asc")), ...(await near({ day: { lt: toDbDate(today) } }, "desc"))];
  const basePointId = await calendarBasePoint(employeeId, allowed);
  return DAY_NAMES.map((weekday, index) => {
    const hit = rows.find((r) => weekdayOf(fromDbDate(r.day)) === weekday && r.dayType === "WORKING");
    const showRoute = !allowed || (hit?.routeNodeId && allowed.has(hit.routeNodeId));
    return { index: index + 1, weekday, routeNodeId: showRoute ? hit?.routeNodeId ?? "" : "", routeName: showRoute ? hit?.route?.name ?? null : null, basePointId };
  });
}

const weeklySchema = z.object({
  employeeId: z.guid(),
  routes: z.array(z.object({ weekday: z.enum(DAY_NAMES as [string, ...string[]]), routeNodeId: optUuid })).length(7),
});

/**
 * Is Repeated: writes the weekly routes on every date from today for a year, so the
 * same route comes back every 7 days. Dates already marked Holiday or Leave keep that;
 * a weekday with no route is the weekly holiday (Weekend) or a working day without a route.
 */
export async function saveWeeklyRoutes(actor: Actor, raw: unknown, today = dhakaDay(), mode?: "create" | "edit") {
  const input = weeklySchema.parse(raw);
  if (new Set(input.routes.map((r) => r.weekday)).size !== 7) throw badRequest("Give each weekday once.");
  const allowed = await calendarEmployeeScope(actor, input.employeeId);
  const unit = await employeeUnit(input.employeeId);
  await requireRoutes(unit, input.routes.map((r) => r.routeNodeId), allowed);
  const weekly = (await getSettings(unit)).weeklyHoliday;
  const routeOf = new Map(input.routes.map((r) => [r.weekday, r.routeNodeId ?? null]));
  const to = addDays(today, REPEAT_DAYS - 1);
  const kept = new Set(
    (await db().rtmSrCalendarDay.findMany({ where: { employeeId: input.employeeId, day: { gte: toDbDate(today), lte: toDbDate(to) }, dayType: { in: ["HOLIDAY", "LEAVE"] } }, select: { day: true } })).map((d) => fromDbDate(d.day)),
  );
  const days = Array.from({ length: REPEAT_DAYS }, (_, i) => addDays(today, i)).filter((day) => !kept.has(day));
  await db().$transaction(async (tx) => {
    const dates = days.map(toDbDate);
    await checkCalendarWrite(tx, input.employeeId, dates, allowed, mode);
    await tx.rtmSrCalendarDay.deleteMany({ where: { employeeId: input.employeeId, day: { in: dates } } });
    await tx.rtmSrCalendarDay.createMany({
      data: days.map((day) => {
        const weekday = weekdayOf(day);
        const routeNodeId = routeOf.get(weekday) ?? null;
        return { businessUnitId: unit, employeeId: input.employeeId, day: toDbDate(day), dayType: routeNodeId || weekday !== weekly ? "WORKING" : "WEEKEND", routeNodeId };
      }),
    });
  }, { timeout: 30_000, isolationLevel: "Serializable" });
  return { from: today, to, days: days.length, kept: kept.size };
}

async function checkCalendarWrite(tx: Prisma.TransactionClient, employeeId: string, dates: Date[], allowed: Set<string> | undefined, mode: "create" | "edit" | undefined) {
  if (mode === "edit" && !await tx.rtmSrCalendarDay.findFirst({ where: { employeeId }, select: { day: true } })) {
    throw badRequest("Use SR Calendar Create to set up this employee's calendar.");
  }
  if (mode === "create" && await tx.rtmSrCalendarDay.findFirst({ where: { employeeId, day: { in: dates } }, select: { day: true } })) {
    throw badRequest("Some selected dates already have a calendar. Open it with Edit.");
  }
  if (allowed && await tx.rtmSrCalendarDay.findFirst({
    where: { employeeId, day: { in: dates }, routeNodeId: { not: null, notIn: [...allowed] } },
    select: { day: true },
  })) throw new AppError(403, "FORBIDDEN", "The selected dates include a route outside your Sales Setup Base Point.");
}

const calendarListSchema = z.object({
  basePointId: optUuid,
  /** Any Sales Setup node (National, Division, Territory, Base Point …): SRs placed under it. */
  nodeId: optUuid,
  employeeId: optUuid,
  status: z.enum(["ACTIVE", "INACTIVE", ""]).optional(),
});

/**
 * SR Calendar Setup list: every SR with a saved calendar, their position, the Territory
 * they sit under in Sales Setup, and Active / Inactive (the employee's status).
 * `basePointId` keeps SRs assigned on that Base Point or below it.
 */
export async function listCalendars(actor: Actor, raw: unknown) {
  const f = calendarListSchema.parse(raw);
  const area = f.nodeId ?? f.basePointId;
  const allowed = await calendarAreaScope(actor);
  if (allowed && (!allowed.size || (area && !allowed.has(area)))) return [];
  const units = await unitIds(actor);
  const withDays = await db().rtmSrCalendarDay.groupBy({
    by: ["employeeId"],
    where: {
      businessUnitId: { in: units },
      ...(f.employeeId ? { employeeId: f.employeeId } : {}),
      ...(allowed ? { employee: { territoryAssignments: { some: { nodeId: { in: [...allowed] } } } }, OR: [{ routeNodeId: null }, { routeNodeId: { in: [...allowed] } }] } : {}),
    },
    _min: { day: true },
    _max: { day: true },
  });
  if (withDays.length === 0) return [];
  const ids = withDays.map((d) => d.employeeId);
  const [employees, nodes, layers, assigned, routed] = await Promise.all([
    db().employee.findMany({
      where: { id: { in: ids }, ...(f.status === "ACTIVE" ? { isActive: true } : f.status === "INACTIVE" ? { isActive: false } : {}), ...inOffice() },
      select: { id: true, employeeCode: true, name: true, designation: true, isActive: true },
    }),
    db().salesTerritoryNode.findMany({ where: { businessUnitId: { in: units } }, select: { id: true, parentId: true, layerId: true, name: true } }),
    db().salesTerritoryLayer.findMany({ where: { businessUnitId: { in: units }, isTerritory: true }, select: { id: true } }),
    db().salesTerritoryEmployee.findMany({ where: { employeeId: { in: ids } }, select: { employeeId: true, nodeId: true } }),
    // Routes on their calendars place SRs that are not assigned in Sales Setup.
    db().rtmSrCalendarDay.findMany({ where: { employeeId: { in: ids }, routeNodeId: { not: null } }, distinct: ["employeeId", "routeNodeId"], select: { employeeId: true, routeNodeId: true } }),
  ]);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const isTerritory = new Set(layers.map((l) => l.id));
  const ancestors = (id: string) => {
    const out: string[] = [];
    for (let n = byId.get(id); n && !out.includes(n.id); n = n.parentId ? byId.get(n.parentId) : undefined) out.push(n.id);
    return out;
  };
  const range = new Map(withDays.map((d) => [d.employeeId, { from: d._min.day ? fromDbDate(d._min.day) : null, to: d._max.day ? fromDbDate(d._max.day) : null }]));
  return employees
    .map((e) => {
      const places = [
        ...assigned.filter((a) => a.employeeId === e.id && (!allowed || allowed.has(a.nodeId))).map((a) => ancestors(a.nodeId)),
        ...routed.filter((r) => r.employeeId === e.id && (!allowed || allowed.has(r.routeNodeId!))).map((r) => ancestors(r.routeNodeId!)),
      ];
      const territories = [...new Set(places.map((path) => path.find((id) => isTerritory.has(byId.get(id)!.layerId))).filter(Boolean).map((id) => byId.get(id!)!.name))];
      return {
        employeeId: e.id,
        code: e.employeeCode,
        name: e.name,
        position: e.designation,
        territory: territories.join(", ") || null,
        status: e.isActive ? "ACTIVE" : "INACTIVE",
        from: range.get(e.id)?.from ?? null,
        to: range.get(e.id)?.to ?? null,
        onBasePoint: !area || places.some((path) => path.includes(area)),
      };
    })
    .filter((row) => row.onBasePoint)
    .map(({ onBasePoint: _, ...row }) => row)
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ── Tour plans ───────────────────────────────────────────────────────────────

const tourSchema = z.object({
  employeeId: z.guid("Select the sales representative."),
  planDate: z.string().regex(DATE),
  routeId: optUuid,
  distributorId: optUuid,
  purpose: text(300),
});

export async function listTourPlans(actor: Actor, f: { from?: string; to?: string; employeeId?: string } = {}) {
  const units = await unitIds(actor);
  const rows = await db().rtmTourPlan.findMany({
    where: { businessUnitId: { in: units }, ...employeeInOffice("employee"), ...(f.from || f.to ? { planDate: dateRange(f.from, f.to) } : {}), ...(f.employeeId ? { employeeId: f.employeeId } : {}) },
    include: { employee: { select: { name: true, employeeCode: true } }, route: { select: { name: true } }, distributor: { select: { name: true } } },
    orderBy: [{ planDate: "desc" }, { createdAt: "desc" }],
    take: 2000,
  });
  return rows.map((t) => ({
    id: t.id,
    planDate: fromDbDate(t.planDate),
    employeeId: t.employeeId,
    employee: `${t.employee.employeeCode} · ${t.employee.name}`,
    route: t.route?.name ?? null,
    distributor: t.distributor?.name ?? null,
    purpose: t.purpose,
    status: t.status,
    createdBy: t.createdBy,
    approvedBy: t.approvedBy,
    updatedAt: t.createdAt.toISOString(),
  }));
}

export async function createTourPlan(actor: Actor, raw: unknown) {
  const input = tourSchema.parse(raw);
  await requireEmployee(actor, input.employeeId);
  const unit = await employeeUnit(input.employeeId);
  if (input.distributorId) await requireDistributor(actor, input.distributorId);
  if (input.routeId && !(await db().salesArea.findFirst({ where: { id: input.routeId, kind: "ROUTE", businessUnitId: unit } }))) throw badRequest("Select a route of this business unit.");
  const day = await db().rtmSrCalendarDay.findUnique({ where: { employeeId_day: { employeeId: input.employeeId, day: toDbDate(input.planDate) } } });
  if (day && (day.dayType === "HOLIDAY" || day.dayType === "LEAVE")) throw badRequest(`${input.planDate} is a ${day.dayType.toLowerCase()} in the SR calendar.`);
  await db().rtmTourPlan.create({
    data: { businessUnitId: unit, employeeId: input.employeeId, planDate: toDbDate(input.planDate), routeId: input.routeId ?? null, distributorId: input.distributorId ?? null, purpose: input.purpose ?? null, createdBy: actorName(actor) },
  });
  return listTourPlans(actor);
}

export async function reviewTourPlan(actor: Actor, id: string, decision: "approve" | "reject") {
  const units = await unitIds(actor);
  const t = await db().rtmTourPlan.findFirst({ where: { id, businessUnitId: { in: units } } });
  if (!t) throw notFound("Tour plan");
  if (t.status !== "PENDING") throw badRequest(`This tour plan is already ${t.status.toLowerCase()}.`);
  // Multilayer approval: stays PENDING until the last pipeline stage approves.
  await decideWithPipeline(actor, { feature: "Tour Plan", documentId: id, businessUnitId: t.businessUnitId }, decision, async (tx) => {
    await tx.rtmTourPlan.update({ where: { id }, data: { status: decision === "approve" ? "APPROVED" : "REJECTED", approvedBy: actorName(actor) } });
  });
  return listTourPlans(actor);
}

// ── Monthly tour plan (TSMs) ─────────────────────────────────────────────────

/** A Territory Sales Manager: designation says so, or assigned on the Territory layer of the Sales Territory tree. */
const TSM_DESIGNATION = /\b(tsm|territory\s+sales\s+manager)\b/i;

export async function tourPlanTsms(actor: Actor) {
  const units = await unitIds(actor);
  const [employees, onTerritory] = await Promise.all([
    // Every active employee can get a tour plan (TSMs first in the list).
    db().employee.findMany({
      where: { isActive: true, ...inOffice(), office: { businessUnitId: { in: units } } },
      select: { id: true, employeeCode: true, name: true, designation: true },
    }),
    db().salesTerritoryEmployee.findMany({
      where: { employee: { isActive: true, ...inOffice() }, node: { businessUnitId: { in: units }, layer: { isTerritory: true } } },
      select: { node: { select: { name: true } }, employee: { select: { id: true, employeeCode: true, name: true, designation: true } } },
    }),
  ]);
  const tsms = new Map<string, { id: string; code: string; name: string; designation: string | null; territories: string[] }>();
  for (const e of employees) tsms.set(e.id, { id: e.id, code: e.employeeCode, name: e.name, designation: e.designation, territories: [] });
  for (const a of onTerritory) {
    const e = a.employee;
    const entry = tsms.get(e.id) ?? { id: e.id, code: e.employeeCode, name: e.name, designation: e.designation, territories: [] };
    entry.territories.push(a.node.name);
    tsms.set(e.id, entry);
  }
  const isTsm = (e: { designation: string | null; territories: string[] }) => e.territories.length > 0 || TSM_DESIGNATION.test(e.designation ?? "");
  return [...tsms.values()].sort((a, b) => Number(isTsm(b)) - Number(isTsm(a)) || a.name.localeCompare(b.name));
}

const monthRange = (year: number, month: number) => ({ gte: new Date(Date.UTC(year, month - 1, 1)), lt: new Date(Date.UTC(year, month, 1)) });

const monthSchema = z.object({ year: z.coerce.number().int().min(2000).max(2100), month: z.coerce.number().int().min(1).max(12) });

/**
 * Tour Plan Setup list (as on Managerium): the employees with a tour plan in the
 * month, how many days are planned and how many are pending, approved or rejected.
 */
export async function tourPlanMonthList(actor: Actor, q: { year?: string; month?: string }) {
  const parsed = monthSchema.safeParse(q);
  if (!parsed.success) throw badRequest("Pick the month and year.");
  const { year, month } = parsed.data;
  const units = await unitIds(actor);
  const plans = await db().rtmTourPlan.findMany({
    where: { businessUnitId: { in: units }, planDate: monthRange(year, month), activity: { not: null }, ...employeeInOffice("employee") },
    select: { employeeId: true, planDate: true, status: true, createdBy: true },
  });
  if (!plans.length) return [];
  const people = new Map((await tourPlanTsms(actor)).map((t) => [t.id, t]));
  const missing = [...new Set(plans.map((p) => p.employeeId))].filter((id) => !people.has(id));
  if (missing.length) {
    for (const e of await db().employee.findMany({ where: { id: { in: missing } }, select: { id: true, employeeCode: true, name: true, designation: true } })) {
      people.set(e.id, { id: e.id, code: e.employeeCode, name: e.name, designation: e.designation, territories: [] });
    }
  }
  const byEmployee = new Map<string, { days: number; pending: number; approved: number; rejected: number; createdBy: string }>();
  for (const p of plans) {
    const row = byEmployee.get(p.employeeId) ?? { days: 0, pending: 0, approved: 0, rejected: 0, createdBy: p.createdBy };
    row.days += 1;
    if (p.status === "PENDING") row.pending += 1;
    else if (p.status === "APPROVED" || p.status === "COMPLETED") row.approved += 1;
    else if (p.status === "REJECTED") row.rejected += 1;
    byEmployee.set(p.employeeId, row);
  }
  return [...byEmployee].map(([employeeId, r]) => {
    const e = people.get(employeeId);
    return {
      employeeId,
      code: e?.code ?? "",
      name: e?.name ?? "",
      designation: e?.designation ?? null,
      territories: e?.territories ?? [],
      year,
      month,
      ...r,
      status: r.pending > 0 ? ("PENDING" as const) : r.rejected > 0 && r.approved === 0 ? ("REJECTED" as const) : ("APPROVED" as const),
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

/** Approves (or rejects) every pending day of an employee's month at once. */
export async function reviewTourPlanMonth(actor: Actor, raw: unknown, decision: "approve" | "reject") {
  const { employeeId, year, month } = monthSchema.extend({ employeeId: z.guid("Select the employee.") }).parse(raw);
  const units = await unitIds(actor);
  const pending = await db().rtmTourPlan.findMany({ where: { businessUnitId: { in: units }, employeeId, planDate: monthRange(year, month), status: "PENDING" }, select: { id: true } });
  if (!pending.length) throw badRequest("No day of this month is waiting for approval.");
  for (const p of pending) await reviewTourPlan(actor, p.id, decision);
  return { count: pending.length };
}

/** The TSM's month: every day with its SR-calendar type and saved plan, plus the points (nodes under the TSM's areas) to choose from. */
export async function tourPlanMonth(actor: Actor, q: { employeeId?: string; year?: string; month?: string }) {
  const parsed = z.object({ employeeId: z.guid("Select the employee."), year: z.coerce.number().int().min(2000).max(2100), month: z.coerce.number().int().min(1).max(12) }).safeParse(q);
  if (!parsed.success) throw badRequest(parsed.error.issues[0]?.message ?? "Select the employee, month and year.");
  const { employeeId, year, month } = parsed.data;
  await requireEmployee(actor, employeeId);
  const units = await unitIds(actor);
  const range = monthRange(year, month);
  const [calendar, plans, assigned, nodes] = await Promise.all([
    db().rtmSrCalendarDay.findMany({ where: { employeeId, day: range }, select: { day: true, dayType: true, remarks: true } }),
    db().rtmTourPlan.findMany({ where: { employeeId, planDate: range }, include: { point: { select: { name: true } } }, orderBy: { createdAt: "asc" } }),
    db().salesTerritoryEmployee.findMany({ where: { employeeId }, select: { nodeId: true } }),
    db().salesTerritoryNode.findMany({ where: { businessUnitId: { in: units }, isActive: true }, select: { id: true, name: true, parentId: true, layer: { select: { name: true, level: true } } } }),
  ]);
  // Points: everything under the nodes the TSM is assigned to (all nodes below the territory layer when unassigned).
  const children = new Map<string, typeof nodes>();
  for (const n of nodes) if (n.parentId) children.set(n.parentId, [...(children.get(n.parentId) ?? []), n]);
  const under = new Set<string>();
  const walk = (id: string) => {
    for (const c of children.get(id) ?? []) {
      if (under.has(c.id)) continue;
      under.add(c.id);
      walk(c.id);
    }
  };
  for (const a of assigned) walk(a.nodeId);
  const points = (assigned.length ? nodes.filter((n) => under.has(n.id)) : nodes)
    .map((n) => ({ id: n.id, name: n.name, layer: n.layer.name, level: n.layer.level }))
    .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
  const dayType = new Map(calendar.map((c) => [fromDbDate(c.day), c]));
  const planBy = new Map(plans.map((p) => [fromDbDate(p.planDate), p]));
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const days = Array.from({ length: last }, (_, i) => {
    const date = `${year}-${String(month).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}`;
    const p = planBy.get(date);
    const c = dayType.get(date);
    return {
      date,
      dayType: c?.dayType ?? null,
      dayRemarks: c?.remarks ?? null,
      plan: p
        ? { id: p.id, priority: p.priority, activity: p.activity ?? p.purpose, pointNodeId: p.pointNodeId, point: p.point?.name ?? null, startTime: p.startTime, endTime: p.endTime, remarks: p.remarks, status: p.status, approvedBy: p.approvedBy }
        : null,
    };
  });
  return { days, points };
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const optTime = z.preprocess((v) => (v === "" ? undefined : v), z.string().regex(TIME, "Use HH:mm times.").optional());
const monthPlanSchema = z.object({
  employeeId: z.guid("Select the employee."),
  year: z.coerce.number().int().min(2000).max(2100),
  month: z.coerce.number().int().min(1).max(12),
  days: z
    .array(
      z.object({
        date: z.string().regex(DATE),
        priority: z.preprocess((v) => (v === "" ? undefined : v), z.enum(["HIGH", "MEDIUM", "LOW"]).optional()),
        activity: z.string().trim().min(1, "Choose the activity.").max(60),
        pointNodeId: optUuid,
        startTime: optTime,
        endTime: optTime,
        remarks: text(300),
      }),
    )
    .max(31),
});

/**
 * Saves the month: days not yet approved are replaced by the rows sent (each
 * PENDING for approval); approved days are kept as they are.
 */
export async function saveTourPlanMonth(actor: Actor, raw: unknown) {
  const input = monthPlanSchema.parse(raw);
  await requireEmployee(actor, input.employeeId);
  const unit = await employeeUnit(input.employeeId);
  const units = await unitIds(actor);
  const ym = `${input.year}-${String(input.month).padStart(2, "0")}`;
  const dates = new Set<string>();
  for (const d of input.days) {
    if (!d.date.startsWith(ym)) throw badRequest(`${d.date} is not in ${ym}.`);
    if (dates.has(d.date)) throw badRequest(`${d.date} appears twice.`);
    dates.add(d.date);
    if (d.startTime && d.endTime && d.endTime <= d.startTime) throw badRequest(`${d.date}: the end time must be after the start time.`);
  }
  const pointIds = [...new Set(input.days.map((d) => d.pointNodeId).filter((x): x is string => !!x))];
  if (pointIds.length && (await db().salesTerritoryNode.count({ where: { id: { in: pointIds }, businessUnitId: { in: units } } })) !== pointIds.length) throw badRequest("Some points are not in your sales base.");
  const range = monthRange(input.year, input.month);
  await db().$transaction(async (tx) => {
    const kept = await tx.rtmTourPlan.findMany({ where: { employeeId: input.employeeId, planDate: range, status: { in: ["APPROVED", "COMPLETED"] } }, select: { planDate: true } });
    const locked = new Set(kept.map((k) => fromDbDate(k.planDate)));
    await tx.rtmTourPlan.deleteMany({ where: { employeeId: input.employeeId, planDate: range, status: { notIn: ["APPROVED", "COMPLETED"] } } });
    const rows = input.days.filter((d) => !locked.has(d.date));
    if (rows.length) {
      await tx.rtmTourPlan.createMany({
        data: rows.map((d) => ({
          businessUnitId: unit,
          employeeId: input.employeeId,
          planDate: toDbDate(d.date),
          priority: d.priority ?? null,
          activity: d.activity,
          purpose: d.activity,
          pointNodeId: d.pointNodeId ?? null,
          startTime: d.startTime ?? null,
          endTime: d.endTime ?? null,
          remarks: d.remarks ?? null,
          createdBy: actorName(actor),
        })),
      });
    }
  });
  return tourPlanMonth(actor, { employeeId: input.employeeId, year: String(input.year), month: String(input.month) });
}

// ── Sales layer transfer ─────────────────────────────────────────────────────

/** Sales Territory nodes with their layer, parent, child count and directly assigned employees. */
export async function salesLayers(actor: Actor) {
  const units = await unitIds(actor);
  const nodes = await db().salesTerritoryNode.findMany({
    where: { businessUnitId: { in: units }, isActive: true },
    include: {
      layer: { select: { name: true, level: true } },
      parent: { select: { name: true } },
      employees: { include: { employee: { select: { id: true, name: true, employeeCode: true } } } },
      _count: { select: { children: true, rtmOutletAreas: true } },
    },
    orderBy: [{ layer: { level: "asc" } }, { name: "asc" }],
  });
  return nodes.map((n) => ({
    id: n.id,
    code: n.code,
    name: n.name,
    layerId: n.layerId,
    layer: n.layer.name,
    level: n.layer.level,
    parentId: n.parentId,
    parent: n.parent?.name ?? null,
    children: n._count.children,
    outlets: n._count.rtmOutletAreas,
    employees: n.employees.map((e) => ({ id: e.employee.id, code: e.employee.employeeCode, name: e.employee.name, channel: e.distributionChannel })),
  }));
}

// ── Sales Layer Transfer (Managerium: Transfer / Merge, applied once approved) ──
//
// Both nodes are on the layer picked under "Dynamic Layers" (National, Region,
// Territory, Base Point, Route, Market …).
// • Transfer: everything under the From node (its child areas with all below them;
//   on the last layer, its outlets) moves under the To node. The From node stays.
// • Merge: the From node folds into the To node: child areas, outlets, assigned
//   people, sales reps, base-point customers, territory customers and future SR
//   calendar / tour plan days move to the To node, and the From node is closed.

const layerTransferSchema = z.object({
  type: z.enum(["TRANSFER", "MERGE"], { error: "Choose the transfer type." }),
  sourceNodeId: z.guid("Choose the From Source Layer."),
  destinationNodeId: z.guid("Choose the To Source Layer."),
  remarks: text(500),
});

const nodeRef = { select: { code: true, name: true, parent: { select: { name: true } } } } as const;

/** Office filter for layer transfers: employee transfers follow the employee's office; area transfers always show. */
function layerTransferInOffice() {
  const officeId = selectedOffice();
  return officeId ? { OR: [{ employee: { officeId } }, { employeeId: null }] } : {};
}

/** The list's Transfer Type filter: older area transfers are transfers too. */
function typeFilter(type: string | undefined): Prisma.RtmLayerTransferWhereInput {
  if (type === "TRANSFER") return { type: { in: ["TRANSFER", "AREA"] } };
  if (type === "MERGE" || type === "EMPLOYEE") return { type };
  return {};
}

export async function listLayerTransfers(actor: Actor, f: { status?: string; layerLevel?: string; type?: string; from?: string; to?: string } = {}) {
  const units = await unitIds(actor);
  const level = f.layerLevel && /^\d+$/.test(f.layerLevel) ? Number(f.layerLevel) : undefined;
  const rows = await db().rtmLayerTransfer.findMany({
    where: {
      businessUnitId: { in: units },
      ...layerTransferInOffice(),
      ...(f.status ? { status: f.status as never } : {}),
      ...typeFilter(f.type),
      ...(level !== undefined ? { layer: { level } } : {}),
      ...(f.from || f.to ? { transferDate: dateRange(f.from, f.to) } : {}),
    },
    include: { layer: { select: { name: true } }, sourceNode: nodeRef, destinationNode: nodeRef, employee: { select: { employeeCode: true, name: true } } },
    orderBy: [{ transferDate: "desc" }, { createdAt: "desc" }],
    take: 2000,
  });
  const label = (n: { code: string; name: string; parent: { name: string } | null }) => ({ code: n.code, name: n.name, parent: n.parent?.name ?? null });
  return rows.map((t) => ({
    id: t.id,
    number: t.number,
    transferDate: fromDbDate(t.transferDate),
    type: t.type,
    layer: t.layer.name,
    source: label(t.sourceNode),
    destination: label(t.destinationNode),
    employee: t.employee ? `${t.employee.employeeCode} · ${t.employee.name}` : null,
    remarks: t.remarks,
    status: t.status,
    requestedBy: t.requestedBy,
    approvedBy: t.approvedBy,
    appliedAt: t.appliedAt?.toISOString() ?? null,
    updatedAt: t.updatedAt.toISOString(),
  }));
}

/** Raises a Transfer or Merge (PENDING). Nothing moves until it is approved. */
export async function createLayerTransfer(actor: Actor, raw: unknown) {
  const input = layerTransferSchema.parse(raw);
  if (input.sourceNodeId === input.destinationNodeId) throw badRequest("From and To must be different.");
  const units = await unitIds(actor);
  const [source, destination] = await Promise.all(
    [input.sourceNodeId, input.destinationNodeId].map((id) =>
      db().salesTerritoryNode.findFirst({
        where: { id, businessUnitId: { in: units }, isActive: true },
        select: { id: true, name: true, layerId: true, businessUnitId: true, _count: { select: { children: true, rtmOutletAreas: true } } },
      }),
    ),
  );
  if (!source || !destination) throw notFound("Layer");
  if (source.layerId !== destination.layerId) throw badRequest("From and To must be on the same layer.");
  if (input.type === "TRANSFER" && source._count.children === 0 && source._count.rtmOutletAreas === 0) {
    throw badRequest(`${source.name} has nothing under it to transfer.`);
  }
  // One open change per node at a time: a second one could undo or clash with the first.
  const open = await db().rtmLayerTransfer.findFirst({
    where: { status: "PENDING", OR: [{ sourceNodeId: { in: [source.id, destination.id] } }, { destinationNodeId: { in: [source.id, destination.id] } }] },
    select: { number: true },
  });
  if (open) throw badRequest(`${open.number} for the same layer is still waiting for approval.`);
  const date = new Date().toISOString().slice(0, 10);
  await db().$transaction(async (tx) => {
    await tx.rtmLayerTransfer.create({
      data: {
        businessUnitId: source.businessUnitId,
        number: await documentNumber(tx, source.businessUnitId, null, "LAYER_TRANSFER", date),
        transferDate: toDbDate(date),
        type: input.type,
        layerId: source.layerId,
        sourceNodeId: source.id,
        destinationNodeId: destination.id,
        employeeId: null,
        remarks: input.remarks ?? null,
        requestedBy: actorName(actor),
      },
    });
  });
  return listLayerTransfers(actor);
}

type Tx = Parameters<Parameters<ReturnType<typeof db>["$transaction"]>[0]>[0];

/** Outlets tagged on `from` are tagged on `to` instead (an outlet already on `to` keeps one tag). */
async function moveOutletAreas(tx: Tx, from: string, to: string) {
  const rows = await tx.rtmOutletArea.findMany({ where: { nodeId: from }, select: { id: true, outletId: true } });
  if (rows.length === 0) return;
  const onTarget = new Set((await tx.rtmOutletArea.findMany({ where: { nodeId: to, outletId: { in: rows.map((r) => r.outletId) } }, select: { outletId: true } })).map((r) => r.outletId));
  const twice = rows.filter((r) => onTarget.has(r.outletId)).map((r) => r.id);
  if (twice.length) await tx.rtmOutletArea.deleteMany({ where: { id: { in: twice } } });
  await tx.rtmOutletArea.updateMany({ where: { nodeId: from }, data: { nodeId: to } });
}

/** Transfer: the child areas (with everything below them) and the outlets of `from` move to `to`. */
async function transferUnder(tx: Tx, from: string, to: string) {
  await tx.salesTerritoryNode.updateMany({ where: { parentId: from }, data: { parentId: to } });
  await moveOutletAreas(tx, from, to);
}

/** Merge: `from` folds into `to` and is closed. */
async function mergeInto(tx: Tx, from: { id: string; salesAreaId: string | null }, to: { id: string; salesAreaId: string | null }) {
  await transferUnder(tx, from.id, to.id);
  // People assigned to the node.
  const people = await tx.salesTerritoryEmployee.findMany({ where: { nodeId: from.id } });
  for (const person of people) {
    await tx.salesTerritoryEmployee.upsert({
      where: { nodeId_employeeId: { nodeId: to.id, employeeId: person.employeeId } },
      create: { nodeId: to.id, employeeId: person.employeeId, distributionChannel: person.distributionChannel },
      update: {},
    });
  }
  await tx.salesTerritoryEmployee.deleteMany({ where: { nodeId: from.id } });
  await tx.salesPerson.updateMany({ where: { territoryNodeId: from.id }, data: { territoryNodeId: to.id } });
  await tx.customer.updateMany({ where: { basePointId: from.id }, data: { basePointId: to.id } });
  if (from.salesAreaId && to.salesAreaId) await tx.customer.updateMany({ where: { territoryId: from.salesAreaId }, data: { territoryId: to.salesAreaId } });
  // Plans from today on follow the merged area; past days stay as they were.
  const today = toDbDate(new Date().toISOString().slice(0, 10));
  await tx.rtmSrCalendarDay.updateMany({ where: { routeNodeId: from.id, day: { gte: today } }, data: { routeNodeId: to.id } });
  await tx.rtmTourPlan.updateMany({ where: { pointNodeId: from.id, planDate: { gte: today } }, data: { pointNodeId: to.id } });
  await tx.salesTerritoryNode.update({ where: { id: from.id }, data: { isActive: false } });
}

/**
 * Customers' Partner Group (Division) and Sub Group (Base) follow Sales Setup after a
 * move: the groups are synced, a merged node's customers take the kept node's group,
 * and each customer's Partner Group is the parent of their Sub Group.
 */
async function realignCustomerGroups(businessUnitId: string, merged?: { from: string; to: string }) {
  await syncPartnerGroups([businessUnitId]);
  if (merged) {
    const groups = await db().customerGroup.findMany({ where: { salesTerritoryNodeId: { in: [merged.from, merged.to] } }, select: { id: true, salesTerritoryNodeId: true } });
    const from = groups.find((g) => g.salesTerritoryNodeId === merged.from)?.id;
    const to = groups.find((g) => g.salesTerritoryNodeId === merged.to)?.id;
    if (from && to) {
      await db().customer.updateMany({ where: { businessUnitId, customerGroupId: from }, data: { customerGroupId: to } });
      await db().customer.updateMany({ where: { businessUnitId, subGroupId: from }, data: { subGroupId: to } });
    }
  }
  await db().$executeRaw`
    UPDATE "customers" AS c SET "customerGroupId" = g."parentId"
    FROM "customer_groups" AS g
    WHERE c."subGroupId" = g."id" AND g."parentId" IS NOT NULL
      AND c."businessUnitId" = ${businessUnitId}::uuid
      AND c."customerGroupId" IS DISTINCT FROM g."parentId"`;
}

/** Approve / reject. The last approval applies the Transfer or Merge. */
export async function reviewLayerTransfer(actor: Actor, id: string, decision: "approve" | "reject") {
  const units = await unitIds(actor);
  const t = await db().rtmLayerTransfer.findFirst({
    where: { id, businessUnitId: { in: units } },
    include: { sourceNode: { select: { name: true, isActive: true, salesAreaId: true } }, destinationNode: { select: { name: true, isActive: true, salesAreaId: true } } },
  });
  if (!t) throw notFound("Transfer");
  if (t.status !== "PENDING") throw badRequest(`${t.number} is already ${t.status.toLowerCase()}.`);
  await decideWithPipeline(actor, { feature: "Sales Layer Transfer", documentId: id, businessUnitId: t.businessUnitId }, decision, async (tx) => {
    if (decision === "reject") {
      await tx.rtmLayerTransfer.update({ where: { id }, data: { status: "REJECTED", approvedBy: actorName(actor) } });
      return;
    }
    if (!t.sourceNode.isActive) throw badRequest(`${t.sourceNode.name} is closed; reject this transfer instead.`);
    if (!t.destinationNode.isActive) throw badRequest(`${t.destinationNode.name} is closed; reject this transfer instead.`);
    if (t.type === "EMPLOYEE") {
      const current = t.employeeId ? await tx.salesTerritoryEmployee.findUnique({ where: { nodeId_employeeId: { nodeId: t.sourceNodeId, employeeId: t.employeeId } } }) : null;
      if (!current) throw badRequest(`The employee is no longer on ${t.sourceNode.name}; reject this transfer instead.`);
      await tx.salesTerritoryEmployee.delete({ where: { id: current.id } });
      await tx.salesTerritoryEmployee.upsert({
        where: { nodeId_employeeId: { nodeId: t.destinationNodeId, employeeId: current.employeeId } },
        create: { nodeId: t.destinationNodeId, employeeId: current.employeeId, distributionChannel: current.distributionChannel },
        update: {},
      });
    } else if (t.type === "MERGE") {
      await mergeInto(tx, { id: t.sourceNodeId, salesAreaId: t.sourceNode.salesAreaId }, { id: t.destinationNodeId, salesAreaId: t.destinationNode.salesAreaId });
    } else {
      await transferUnder(tx, t.sourceNodeId, t.destinationNodeId);
    }
    await tx.rtmLayerTransfer.update({ where: { id }, data: { status: "COMPLETED", approvedBy: actorName(actor), appliedAt: new Date() } });
  });
  const after = await db().rtmLayerTransfer.findUnique({ where: { id }, select: { status: true } });
  if (after?.status === "COMPLETED" && t.type !== "EMPLOYEE") {
    await realignCustomerGroups(t.businessUnitId, t.type === "MERGE" ? { from: t.sourceNodeId, to: t.destinationNodeId } : undefined);
  }
  return listLayerTransfers(actor);
}

// ── Visits: employee and outlet tracking ─────────────────────────────────────

const visitSchema = z.object({
  employeeId: z.guid("Select the employee."),
  kind: z.enum(["CHECK_IN", "VISIT", "CHECK_OUT"]),
  outletId: optUuid,
  visitedAt: z.iso.datetime({ offset: true }).optional(),
  latitude: z.preprocess((v) => (v === "" || v === null ? undefined : v), z.coerce.number().min(-90).max(90).optional()),
  longitude: z.preprocess((v) => (v === "" || v === null ? undefined : v), z.coerce.number().min(-180).max(180).optional()),
  remarks: text(300),
});

/** Records a check-in, outlet visit or check-out (from the field app or by hand). */
export async function recordVisit(actor: Actor, raw: unknown) {
  const input = visitSchema.parse(raw);
  await requireEmployee(actor, input.employeeId);
  if (input.kind === "VISIT" && !input.outletId) throw badRequest("Select the outlet visited.");
  if (input.outletId) await requireOutlet(actor, input.outletId);
  await db().rtmVisit.create({
    data: {
      businessUnitId: await employeeUnit(input.employeeId),
      employeeId: input.employeeId,
      outletId: input.outletId ?? null,
      kind: input.kind,
      visitedAt: input.visitedAt ? new Date(input.visitedAt) : new Date(),
      latitude: input.latitude ?? null,
      longitude: input.longitude ?? null,
      remarks: input.remarks ?? null,
      createdBy: actorName(actor),
    },
  });
}

/** Dhaka clock time (HH:MM) of a moment. */
const dhakaTime = (d: Date) => new Date(d.getTime() + 6 * 3_600_000).toISOString().slice(11, 16);

/** Each employee's day: check-in / out, visits, last location, late flag. */
export async function employeeTracking(actor: Actor, date: string, employeeId?: string) {
  if (!DATE.test(date)) throw badRequest("Choose a date.");
  const units = await unitIds(actor);
  const visits = await db().rtmVisit.findMany({
    where: { businessUnitId: { in: units }, ...employeeInOffice("employee"), visitedAt: dhakaDayBounds(date), ...(employeeId ? { employeeId } : {}) },
    include: { employee: { select: { name: true, employeeCode: true, office: { select: { businessUnitId: true } } } }, outlet: { select: { name: true, code: true } } },
    orderBy: { visitedAt: "asc" },
  });
  const settings = new Map<string, string>();
  for (const unit of new Set(visits.map((v) => v.employee.office.businessUnitId))) settings.set(unit, (await getSettings(unit)).workStartTime);
  const byEmployee = new Map<string, typeof visits>();
  for (const v of visits) byEmployee.set(v.employeeId, [...(byEmployee.get(v.employeeId) ?? []), v]);
  const time = dhakaTime;
  const summary = [...byEmployee.values()].map((list) => {
    const e = list[0].employee;
    const checkIn = list.find((v) => v.kind === "CHECK_IN");
    const checkOut = [...list].reverse().find((v) => v.kind === "CHECK_OUT");
    const located = [...list].reverse().find((v) => v.latitude !== null);
    const start = settings.get(e.office.businessUnitId) ?? "09:00";
    return {
      employeeId: list[0].employeeId,
      employee: `${e.employeeCode} · ${e.name}`,
      checkIn: checkIn ? time(checkIn.visitedAt) : null,
      checkOut: checkOut ? time(checkOut.visitedAt) : null,
      late: !!checkIn && time(checkIn.visitedAt) > start,
      outOfArea: !!checkIn?.outOfArea,
      visits: list.filter((v) => v.kind === "VISIT").length,
      outletsVisited: new Set(list.filter((v) => v.outletId).map((v) => v.outletId)).size,
      lastLocation: located ? { latitude: num(located.latitude), longitude: num(located.longitude), at: time(located.visitedAt) } : null,
    };
  });
  return {
    summary,
    visits: visits.map((v) => ({
      id: v.id,
      employee: `${v.employee.employeeCode} · ${v.employee.name}`,
      kind: v.kind,
      time: time(v.visitedAt),
      outlet: v.outlet ? `${v.outlet.code} · ${v.outlet.name}` : null,
      latitude: v.latitude === null ? null : num(v.latitude),
      longitude: v.longitude === null ? null : num(v.longitude),
      remarks: v.remarks,
      accuracyM: v.accuracyM,
      distanceM: v.distanceM,
      outOfArea: v.outOfArea,
      hasPhoto: v.photoKey !== null,
    })),
  };
}

/** Bangladesh has no daylight saving, so a calendar day is a fixed +06:00 window. */
const localDayBounds = (date: string) => {
  const start = new Date(`${date}T00:00:00.000+06:00`);
  return { gte: start, lt: new Date(start.getTime() + 86_400_000) };
};

/** Great-circle distance in km. */
const haversineKm = (a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) => {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLng = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
};

export type OutletDayStatus = "ORDER" | "NO_ORDER" | "PENDING";

/**
 * Outlet Tracking: one sales rep's field day. The travel route (located
 * check-in, visits and check-out in time order), every outlet in the picked
 * area (or the rep's own area) marked Order / No Order / Pending, and totals.
 */
export async function outletTracking(actor: Actor, q: { date?: string; srId?: string; nodeId?: string }) {
  const date = q.date ?? "";
  if (!DATE.test(date)) throw badRequest("Choose a schedule date.");
  if (!q.srId) throw badRequest("Select a sales representative.");
  const sr = await requireEmployee(actor, q.srId);
  const units = await unitIds(actor);
  const { layers, salesForce } = await territoryFilters(actor);
  const allNodes = layers.flatMap((l) => l.nodes);
  if (q.nodeId && !allNodes.some((n) => n.id === q.nodeId)) throw badRequest("Unknown area.");

  // Area: the picked node, else the rep's deepest assigned nodes.
  const covered = salesForce.find((s) => s.id === sr.id)?.nodeIds ?? [];
  const pathOf = new Map(allNodes.map((n) => [n.id, n.path]));
  const roots = q.nodeId ? [q.nodeId] : covered.filter((id) => !covered.some((other) => other !== id && pathOf.get(other)?.includes(id)));
  const areaNodes = allNodes.filter((n) => roots.some((r) => n.path.includes(r))).map((n) => n.id);

  const [events, orders, noOrders, areaOutlets] = await Promise.all([
    db().rtmVisit.findMany({
      where: { businessUnitId: { in: units }, employeeId: sr.id, visitedAt: localDayBounds(date) },
      select: { id: true, kind: true, visitedAt: true, latitude: true, longitude: true, remarks: true, outletId: true, outlet: { select: { code: true, name: true } } },
      orderBy: { visitedAt: "asc" },
    }),
    db().rtmOrder.findMany({
      where: { businessUnitId: { in: units }, srId: sr.id, status: { not: "CANCELLED" }, orderDate: toDbDate(date) },
      select: { outletId: true, total: true },
    }),
    // Outlets the rep marked "No Order" that day (Retail Order sheet).
    db().rtmNoOrder.findMany({ where: { businessUnitId: { in: units }, srId: sr.id, orderDate: toDbDate(date) }, select: { outletId: true, reason: true, note: true } }),
    // The outlets the rep should cover: approved and active, in the area.
    areaNodes.length
      ? db().rtmOutlet.findMany({ where: { businessUnitId: { in: units }, isActive: true, approvalStatus: "APPROVED", ...distributorInOffice(), areas: { some: { nodeId: { in: areaNodes } } } }, select: { id: true } })
      : Promise.resolve([]),
  ]);

  const orderValue = new Map<string, number>();
  for (const o of orders) orderValue.set(o.outletId, (orderValue.get(o.outletId) ?? 0) + num(o.total));
  const noOrderReason = new Map(noOrders.map((n) => [n.outletId, noOrderText(n)]));
  // Visited: an outlet the rep checked in at, ordered from or marked No Order.
  const visited = new Set([...events.filter((e) => e.kind === "VISIT" && e.outletId).map((e) => e.outletId!), ...orderValue.keys(), ...noOrderReason.keys()]);
  const ids = [...new Set([...areaOutlets.map((o) => o.id), ...visited])];
  const outletRows = ids.length
    ? await db().rtmOutlet.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, name: true, address: true, latitude: true, longitude: true }, orderBy: { code: "asc" } })
    : [];
  const statusOf = (id: string): OutletDayStatus => (orderValue.has(id) ? "ORDER" : visited.has(id) ? "NO_ORDER" : "PENDING");
  const outlets = outletRows.map((o) => ({
    id: o.id,
    code: o.code,
    name: o.name,
    address: o.address,
    latitude: o.latitude === null ? null : num(o.latitude),
    longitude: o.longitude === null ? null : num(o.longitude),
    status: statusOf(o.id),
    orderValue: orderValue.get(o.id) ?? 0,
    noOrderReason: noOrderReason.get(o.id) ?? null,
  }));

  const activity = events.map((e) => ({
    id: e.id,
    kind: e.kind,
    at: e.visitedAt.toISOString(),
    outlet: e.outlet ? `${e.outlet.code} · ${e.outlet.name}` : null,
    status: e.kind === "VISIT" && e.outletId ? statusOf(e.outletId) : null,
    latitude: e.latitude === null ? null : num(e.latitude),
    longitude: e.longitude === null ? null : num(e.longitude),
    remarks: e.remarks,
  }));
  const path = activity.filter((a): a is typeof a & { latitude: number; longitude: number } => a.latitude !== null && a.longitude !== null);
  let km = 0;
  for (let i = 1; i < path.length; i++) km += haversineKm(path[i - 1], path[i]);
  const start = path[0];

  return {
    sr: { id: sr.id, name: sr.name },
    date,
    start: start ? { at: start.at, latitude: start.latitude, longitude: start.longitude, label: start.outlet ?? (start.kind === "CHECK_IN" ? "Check-in" : "First activity") } : null,
    totalKm: path.length > 1 ? Math.round(km * 100) / 100 : null,
    counts: {
      visited: visited.size,
      order: outlets.filter((o) => o.status === "ORDER").length,
      noOrder: outlets.filter((o) => o.status === "NO_ORDER").length,
      pending: outlets.filter((o) => o.status === "PENDING").length,
      total: outlets.length,
    },
    activity,
    path,
    outlets,
  };
}

/** An outlet this close (km) to a position names the place. */
const NEARBY_KM = 0.3;

/**
 * Employee Tracking (Employee wise and Area wise): the sales force covering a
 * Sales Setup node (or all of it), each with their area, layer and supervisor,
 * and their latest field activity — when, what, and where: the outlet visited,
 * else the nearest outlet within 300 m of the phone's position.
 */
export async function employeeLastActivity(actor: Actor, f: { nodeId?: string; srId?: string } = {}) {
  const units = await unitIds(actor);
  const [scope, { salesForce }, placement] = await Promise.all([salesForceScope(actor, f), territoryFilters(actor), fieldPlacement(actor)]);
  const known = new Map(salesForce.map((s) => [s.id, s]));
  // Without a filter, anyone with field activity shows too.
  const active = scope
    ? []
    : await db().rtmVisit.findMany({ where: { businessUnitId: { in: units }, ...employeeInOffice("employee"), employeeId: { notIn: [...known.keys()] } }, distinct: ["employeeId"], select: { employeeId: true } });
  const ids = scope ?? [...known.keys(), ...active.map((v) => v.employeeId)];
  if (!ids.length) return [];
  const [employees, last, located, today] = await Promise.all([
    db().employee.findMany({ where: { id: { in: ids }, ...inOffice(), office: { businessUnitId: { in: units } } }, select: { id: true, employeeCode: true, name: true, designation: true, supervisor: true } }),
    db().rtmVisit.findMany({
      where: { employeeId: { in: ids }, businessUnitId: { in: units } },
      distinct: ["employeeId"],
      orderBy: { visitedAt: "desc" },
      select: { employeeId: true, kind: true, visitedAt: true },
    }),
    // The latest activity that carried a position (a visit may be logged without one).
    db().rtmVisit.findMany({
      where: { employeeId: { in: ids }, businessUnitId: { in: units }, latitude: { not: null }, longitude: { not: null } },
      distinct: ["employeeId"],
      orderBy: { visitedAt: "desc" },
      select: { employeeId: true, visitedAt: true, latitude: true, longitude: true, outlet: { select: { code: true, name: true } } },
    }),
    db().rtmVisit.findMany({ where: { employeeId: { in: ids }, businessUnitId: { in: units }, visitedAt: dhakaDayBounds(dhakaDay()) }, distinct: ["employeeId"], select: { employeeId: true } }),
  ]);
  const placed = located.filter((v) => !v.outlet);
  const outlets = placed.length
    ? await db().rtmOutlet.findMany({ where: { businessUnitId: { in: units }, latitude: { not: null }, longitude: { not: null } }, select: { code: true, name: true, latitude: true, longitude: true }, take: 20_000 })
    : [];
  const nearestOutlet = (at: { latitude: number; longitude: number }) => {
    let best: { label: string; km: number } | null = null;
    for (const o of outlets) {
      const km = haversineKm(at, { latitude: num(o.latitude), longitude: num(o.longitude) });
      if (km <= NEARBY_KM && (!best || km < best.km)) best = { label: `${o.code} · ${o.name}`, km };
    }
    return best;
  };
  const lastBy = new Map(last.map((v) => [v.employeeId, v]));
  const placeBy = new Map(located.map((v) => [v.employeeId, v]));
  const activeToday = new Set(today.map((v) => v.employeeId));
  return employees
    .map((e) => {
      const v = lastBy.get(e.id);
      const p = placeBy.get(e.id);
      const where = p ? { latitude: num(p.latitude), longitude: num(p.longitude) } : null;
      const near = where && !p?.outlet ? nearestOutlet(where) : null;
      const work = placement.get(e.id);
      const areas = [...(work?.areas ?? [])].sort((a, b) => b.level - a.level);
      return {
        employeeId: e.id,
        code: e.employeeCode,
        name: e.name,
        designation: e.designation,
        area: areas.map((a) => a.name).join(", ") || null,
        layer: [...new Set(areas.map((a) => a.layer))].join(", ") || null,
        supervisor: work?.supervisors.join(", ") || e.supervisor || null,
        activeToday: activeToday.has(e.id),
        lastActivityAt: v?.visitedAt.toISOString() ?? null,
        lastActivity: v?.kind ?? null,
        location:
          p && where
            ? {
                ...where,
                at: p.visitedAt.toISOString(),
                place: p.outlet ? `${p.outlet.code} · ${p.outlet.name}` : near ? `Near ${near.label}` : null,
              }
            : null,
      };
    })
    .sort((a, b) => (b.lastActivityAt ?? "").localeCompare(a.lastActivityAt ?? "") || a.name.localeCompare(b.name));
}
