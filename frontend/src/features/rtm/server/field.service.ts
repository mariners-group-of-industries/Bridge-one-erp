import { z } from "zod";
import { badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { decideWithPipeline } from "@/lib/approval/engine";
import { db } from "@/lib/prisma/client";
import { salesForceScope, territoryFilters } from "./territory.service";
import { DATE, MONTH, actorName, dateRange, documentNumber, fromDbDate, num, requireDistributor, requireEmployee, requireOutlet, toDbDate, unitIds, inOffice, distributorInOffice, employeeInOffice, selectedOffice } from "./common";
import { getSettings } from "./masters.service";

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
  await requireEmployee(actor, employeeId);
  const unit = await employeeUnit(employeeId);
  const weekly = (await getSettings(unit)).weeklyHoliday;
  const [y, m] = month.split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const saved = await db().rtmSrCalendarDay.findMany({
    where: { employeeId, day: { gte: toDbDate(`${month}-01`), lte: toDbDate(`${month}-${String(days).padStart(2, "0")}`) } },
    include: { route: { select: { name: true } } },
  });
  const byDay = new Map(saved.map((d) => [fromDbDate(d.day), d]));
  // The Base Point is the one the SR's routes hang under (the latest saved route).
  const lastRoute = await db().rtmSrCalendarDay.findFirst({ where: { employeeId, routeNodeId: { not: null } }, orderBy: { day: "desc" }, select: { route: { select: { parentId: true } } } });
  const basePointId = lastRoute?.route?.parentId ?? null;
  const list = Array.from({ length: days }, (_, i) => {
    const day = `${month}-${String(i + 1).padStart(2, "0")}`;
    const weekday = DAY_NAMES[new Date(`${day}T00:00:00Z`).getUTCDay()];
    const s = byDay.get(day);
    return {
      day,
      weekday,
      dayType: s?.dayType ?? (weekday === weekly ? "WEEKEND" : "WORKING"),
      remarks: s?.remarks ?? "",
      routeNodeId: s?.routeNodeId ?? "",
      routeName: s?.route?.name ?? null,
      saved: !!s,
      basePointId,
    };
  });
  return list;
}

const calendarSchema = z.object({
  employeeId: z.guid(),
  month: z.string().regex(MONTH),
  days: z.array(z.object({ day: z.string().regex(DATE), dayType: z.enum(DAY_TYPES), remarks: text(200), routeNodeId: optUuid })).max(31),
});

export async function saveCalendar(actor: Actor, raw: unknown) {
  const input = calendarSchema.parse(raw);
  await requireEmployee(actor, input.employeeId);
  const unit = await employeeUnit(input.employeeId);
  if (input.days.some((d) => !d.day.startsWith(input.month))) throw badRequest("All days must be in the chosen month.");
  // Routes must be territory nodes of the SR's business unit.
  const routeIds = [...new Set(input.days.map((d) => d.routeNodeId).filter((id): id is string => !!id))];
  if (routeIds.length && (await db().salesTerritoryNode.count({ where: { id: { in: routeIds }, businessUnitId: unit } })) !== routeIds.length) {
    throw badRequest("A route is not in this employee's business unit.");
  }
  // Only working days have a route.
  for (const d of input.days) if (d.dayType !== "WORKING") d.routeNodeId = undefined;
  await db().$transaction(
    input.days.map((d) =>
      db().rtmSrCalendarDay.upsert({
        where: { employeeId_day: { employeeId: input.employeeId, day: toDbDate(d.day) } },
        create: { businessUnitId: unit, employeeId: input.employeeId, day: toDbDate(d.day), dayType: d.dayType, remarks: d.remarks ?? null, routeNodeId: d.routeNodeId ?? null },
        update: { dayType: d.dayType, remarks: d.remarks ?? null, routeNodeId: d.routeNodeId ?? null },
      }),
    ),
  );
  return getCalendar(actor, input.employeeId, input.month);
}

const calendarListSchema = z.object({
  basePointId: optUuid,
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
  const units = await unitIds(actor);
  const withDays = await db().rtmSrCalendarDay.groupBy({
    by: ["employeeId"],
    where: { businessUnitId: { in: units }, ...(f.employeeId ? { employeeId: f.employeeId } : {}) },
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
        ...assigned.filter((a) => a.employeeId === e.id).map((a) => ancestors(a.nodeId)),
        ...routed.filter((r) => r.employeeId === e.id).map((r) => ancestors(r.routeNodeId!)),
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
        onBasePoint: !f.basePointId || places.some((path) => path.includes(f.basePointId!)),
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
      _count: { select: { children: true } },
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
    employees: n.employees.map((e) => ({ id: e.employee.id, code: e.employee.employeeCode, name: e.employee.name, channel: e.distributionChannel })),
  }));
}

// ── Sales Layer Transfer (recorded, applied once approved) ───────────────────

const layerTransferSchema = z.object({
  type: z.enum(["EMPLOYEE", "AREA"]),
  sourceNodeId: z.guid("Select the source."),
  destinationNodeId: z.guid("Select the destination."),
  employeeId: optUuid,
  remarks: text(500),
});

const nodeRef = { select: { code: true, name: true, parent: { select: { name: true } } } } as const;

/** Office filter for layer transfers: employee transfers follow the employee's office; area transfers always show. */
function layerTransferInOffice() {
  const officeId = selectedOffice();
  return officeId ? { OR: [{ employee: { officeId } }, { employeeId: null }] } : {};
}

export async function listLayerTransfers(actor: Actor, f: { status?: string; layerLevel?: string; type?: string; from?: string; to?: string } = {}) {
  const units = await unitIds(actor);
  const level = f.layerLevel && /^\d+$/.test(f.layerLevel) ? Number(f.layerLevel) : undefined;
  const rows = await db().rtmLayerTransfer.findMany({
    where: {
      businessUnitId: { in: units },
      ...layerTransferInOffice(),
      ...(f.status ? { status: f.status as never } : {}),
      ...(f.type === "EMPLOYEE" || f.type === "AREA" ? { type: f.type } : {}),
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

/** Raises a transfer (PENDING). Nothing moves until it is approved. */
export async function createLayerTransfer(actor: Actor, raw: unknown) {
  const input = layerTransferSchema.parse(raw);
  if (input.sourceNodeId === input.destinationNodeId) throw badRequest("Choose a different destination.");
  const units = await unitIds(actor);
  const [source, destination] = await Promise.all(
    [input.sourceNodeId, input.destinationNodeId].map((id) =>
      db().salesTerritoryNode.findFirst({ where: { id, businessUnitId: { in: units } }, select: { id: true, name: true, layerId: true, businessUnitId: true, _count: { select: { children: true } } } }),
    ),
  );
  if (!source || !destination) throw notFound("Layer node");
  if (source.layerId !== destination.layerId) throw badRequest("Source and destination must be on the same layer.");
  if (input.type === "EMPLOYEE") {
    if (!input.employeeId) throw badRequest("Select the employee to move.");
    const on = await db().salesTerritoryEmployee.findUnique({ where: { nodeId_employeeId: { nodeId: source.id, employeeId: input.employeeId } } });
    if (!on) throw badRequest(`The employee is not assigned to ${source.name}.`);
  } else if (source._count.children === 0) {
    throw badRequest(`${source.name} has nothing under it to move.`);
  }
  const open = await db().rtmLayerTransfer.count({
    where: { sourceNodeId: source.id, status: "PENDING", type: input.type, ...(input.type === "EMPLOYEE" ? { employeeId: input.employeeId } : {}) },
  });
  if (open) throw badRequest("The same transfer is already waiting for approval.");
  const date = new Date().toISOString().slice(0, 10);
  await db().$transaction(async (tx) => {
    await tx.rtmLayerTransfer.create({
      data: {
        businessUnitId: source.businessUnitId,
        number: await documentNumber(tx, source.businessUnitId, "LAYER_TRANSFER", date),
        transferDate: toDbDate(date),
        type: input.type,
        layerId: source.layerId,
        sourceNodeId: source.id,
        destinationNodeId: destination.id,
        employeeId: input.type === "EMPLOYEE" ? (input.employeeId ?? null) : null,
        remarks: input.remarks ?? null,
        requestedBy: actorName(actor),
      },
    });
  });
  return listLayerTransfers(actor);
}

/** Approve / reject. The last approval applies the move. */
export async function reviewLayerTransfer(actor: Actor, id: string, decision: "approve" | "reject") {
  const units = await unitIds(actor);
  const t = await db().rtmLayerTransfer.findFirst({ where: { id, businessUnitId: { in: units } }, include: { sourceNode: { select: { name: true } } } });
  if (!t) throw notFound("Transfer");
  if (t.status !== "PENDING") throw badRequest(`${t.number} is already ${t.status.toLowerCase()}.`);
  await decideWithPipeline(actor, { feature: "Sales Layer Transfer", documentId: id, businessUnitId: t.businessUnitId }, decision, async (tx) => {
    if (decision === "reject") {
      await tx.rtmLayerTransfer.update({ where: { id }, data: { status: "REJECTED", approvedBy: actorName(actor) } });
      return;
    }
    if (t.type === "EMPLOYEE") {
      const current = t.employeeId ? await tx.salesTerritoryEmployee.findUnique({ where: { nodeId_employeeId: { nodeId: t.sourceNodeId, employeeId: t.employeeId } } }) : null;
      if (!current) throw badRequest(`The employee is no longer on ${t.sourceNode.name}; reject this transfer instead.`);
      await tx.salesTerritoryEmployee.delete({ where: { id: current.id } });
      await tx.salesTerritoryEmployee.upsert({
        where: { nodeId_employeeId: { nodeId: t.destinationNodeId, employeeId: current.employeeId } },
        create: { nodeId: t.destinationNodeId, employeeId: current.employeeId, distributionChannel: current.distributionChannel },
        update: {},
      });
    } else {
      await tx.salesTerritoryNode.updateMany({ where: { parentId: t.sourceNodeId }, data: { parentId: t.destinationNodeId } });
    }
    await tx.rtmLayerTransfer.update({ where: { id }, data: { status: "COMPLETED", approvedBy: actorName(actor), appliedAt: new Date() } });
  });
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

const dayBounds = (date: string) => ({ gte: new Date(`${date}T00:00:00.000Z`), lt: new Date(new Date(`${date}T00:00:00.000Z`).getTime() + 86_400_000) });

/** Each employee's day: check-in / out, visits, last location, late flag. */
export async function employeeTracking(actor: Actor, date: string, employeeId?: string) {
  if (!DATE.test(date)) throw badRequest("Choose a date.");
  const units = await unitIds(actor);
  const visits = await db().rtmVisit.findMany({
    where: { businessUnitId: { in: units }, ...employeeInOffice("employee"), visitedAt: dayBounds(date), ...(employeeId ? { employeeId } : {}) },
    include: { employee: { select: { name: true, employeeCode: true, office: { select: { businessUnitId: true } } } }, outlet: { select: { name: true, code: true } } },
    orderBy: { visitedAt: "asc" },
  });
  const settings = new Map<string, string>();
  for (const unit of new Set(visits.map((v) => v.employee.office.businessUnitId))) settings.set(unit, (await getSettings(unit)).workStartTime);
  const byEmployee = new Map<string, typeof visits>();
  for (const v of visits) byEmployee.set(v.employeeId, [...(byEmployee.get(v.employeeId) ?? []), v]);
  const time = (d: Date) => d.toISOString().slice(11, 16);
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

  const [events, orders, areaOutlets] = await Promise.all([
    db().rtmVisit.findMany({
      where: { businessUnitId: { in: units }, employeeId: sr.id, visitedAt: localDayBounds(date) },
      select: { id: true, kind: true, visitedAt: true, latitude: true, longitude: true, remarks: true, outletId: true, outlet: { select: { code: true, name: true } } },
      orderBy: { visitedAt: "asc" },
    }),
    db().rtmOrder.findMany({
      where: { businessUnitId: { in: units }, srId: sr.id, status: { not: "CANCELLED" }, orderDate: toDbDate(date) },
      select: { outletId: true, total: true },
    }),
    areaNodes.length
      ? db().rtmOutlet.findMany({ where: { businessUnitId: { in: units }, isActive: true, ...distributorInOffice(), areas: { some: { nodeId: { in: areaNodes } } } }, select: { id: true } })
      : Promise.resolve([]),
  ]);

  const orderValue = new Map<string, number>();
  for (const o of orders) orderValue.set(o.outletId, (orderValue.get(o.outletId) ?? 0) + num(o.total));
  const visited = new Set(events.filter((e) => e.kind === "VISIT" && e.outletId).map((e) => e.outletId!));
  const ids = [...new Set([...areaOutlets.map((o) => o.id), ...visited, ...orderValue.keys()])];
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

/**
 * Employee wise tracking: the sales force covering a territory node (or all of
 * it), each with the time, place and outlet of their latest field activity.
 */
export async function employeeLastActivity(actor: Actor, f: { nodeId?: string; srId?: string } = {}) {
  const units = await unitIds(actor);
  const [scope, { salesForce }] = await Promise.all([salesForceScope(actor, f), territoryFilters(actor)]);
  const known = new Map(salesForce.map((s) => [s.id, s]));
  // Without a filter, anyone with field activity shows too.
  const active = scope
    ? []
    : await db().rtmVisit.findMany({ where: { businessUnitId: { in: units }, ...employeeInOffice("employee"), employeeId: { notIn: [...known.keys()] } }, distinct: ["employeeId"], select: { employeeId: true } });
  const ids = scope ?? [...known.keys(), ...active.map((v) => v.employeeId)];
  if (!ids.length) return [];
  const [employees, last] = await Promise.all([
    db().employee.findMany({ where: { id: { in: ids }, ...inOffice(), office: { businessUnitId: { in: units } } }, select: { id: true, employeeCode: true, name: true, designation: true } }),
    db().rtmVisit.findMany({
      where: { employeeId: { in: ids }, businessUnitId: { in: units } },
      distinct: ["employeeId"],
      orderBy: { visitedAt: "desc" },
      select: { employeeId: true, kind: true, visitedAt: true, latitude: true, longitude: true, outlet: { select: { code: true, name: true } } },
    }),
  ]);
  const lastBy = new Map(last.map((v) => [v.employeeId, v]));
  // The latest activity that carried a location (a visit may be logged without one).
  const located = await db().rtmVisit.findMany({
    where: { employeeId: { in: ids }, businessUnitId: { in: units }, latitude: { not: null }, longitude: { not: null } },
    distinct: ["employeeId"],
    orderBy: { visitedAt: "desc" },
    select: { employeeId: true, visitedAt: true, latitude: true, longitude: true, outlet: { select: { code: true, name: true } } },
  });
  const placeBy = new Map(located.map((v) => [v.employeeId, v]));
  return employees
    .map((e) => {
      const v = lastBy.get(e.id);
      const p = placeBy.get(e.id);
      return {
        employeeId: e.id,
        code: e.employeeCode,
        name: e.name,
        designation: e.designation,
        lastActivityAt: v?.visitedAt.toISOString() ?? null,
        lastActivity: v?.kind ?? null,
        location: p ? { latitude: num(p.latitude), longitude: num(p.longitude), at: p.visitedAt.toISOString(), outlet: p.outlet ? `${p.outlet.code} · ${p.outlet.name}` : null } : null,
      };
    })
    .sort((a, b) => (b.lastActivityAt ?? "").localeCompare(a.lastActivityAt ?? "") || a.name.localeCompare(b.name));
}

/**
 * Area wise tracking: one row per area one layer below `nodeId` (the top layer
 * when nothing is picked; the area itself when it has nothing below), with the
 * sales force covering it, how many were active today and the latest activity.
 */
export async function areaActivity(actor: Actor, f: { nodeId?: string; srId?: string } = {}) {
  const units = await unitIds(actor);
  const { layers, salesForce } = await territoryFilters(actor);
  const all = layers.flatMap((l) => l.nodes.map((n) => ({ ...n, layer: l.name })));
  const picked = f.nodeId ? all.find((n) => n.id === f.nodeId) : undefined;
  if (f.nodeId && !picked) throw badRequest("Unknown area.");
  let areas = picked ? all.filter((n) => n.path.length === picked.path.length + 1 && n.path[picked.path.length - 1] === picked.id) : (layers[0]?.nodes.map((n) => ({ ...n, layer: layers[0].name })) ?? []);
  if (picked && !areas.length) areas = [picked];
  const people = f.srId ? salesForce.filter((s) => s.id === f.srId) : salesForce;
  const ids = [...new Set(people.map((p) => p.id))];
  const [last, today] = ids.length
    ? await Promise.all([
        db().rtmVisit.findMany({
          where: { employeeId: { in: ids }, businessUnitId: { in: units } },
          distinct: ["employeeId"],
          orderBy: { visitedAt: "desc" },
          select: { employeeId: true, visitedAt: true, latitude: true, longitude: true, employee: { select: { name: true } }, outlet: { select: { code: true, name: true } } },
        }),
        db().rtmVisit.findMany({ where: { employeeId: { in: ids }, businessUnitId: { in: units }, visitedAt: dayBounds(new Date().toISOString().slice(0, 10)) }, distinct: ["employeeId"], select: { employeeId: true } }),
      ])
    : [[], []];
  const lastBy = new Map(last.map((v) => [v.employeeId, v]));
  const activeToday = new Set(today.map((v) => v.employeeId));
  const byId = new Map(all.map((n) => [n.id, n]));
  return areas.map((a) => {
    const covering = people.filter((p) => p.nodeIds.includes(a.id));
    const latest = covering.map((p) => lastBy.get(p.id)).filter((v) => !!v).sort((x, y) => y.visitedAt.getTime() - x.visitedAt.getTime())[0];
    const parentId = a.path.at(-2);
    return {
      nodeId: a.id,
      code: a.code,
      name: a.name,
      layer: a.layer,
      parent: parentId ? (byId.get(parentId)?.name ?? null) : null,
      salesForce: covering.length,
      activeToday: covering.filter((p) => activeToday.has(p.id)).length,
      lastActivityAt: latest?.visitedAt.toISOString() ?? null,
      lastBy: latest?.employee.name ?? null,
      location:
        latest && latest.latitude !== null && latest.longitude !== null
          ? { latitude: num(latest.latitude), longitude: num(latest.longitude), outlet: latest.outlet ? `${latest.outlet.code} · ${latest.outlet.name}` : null }
          : null,
    };
  });
}
