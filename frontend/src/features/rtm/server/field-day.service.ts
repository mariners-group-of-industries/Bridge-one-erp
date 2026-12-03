import { z } from "zod";
import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { findSelf, requireActiveSelf } from "@/features/ess/server/identity";
import { db } from "@/lib/prisma/client";
import { actorName, num } from "./common";

/**
 * My Field Day: the signed-in sales person records their own field day from the
 * phone — Check In, each Outlet Visit and Check Out — with the phone's GPS
 * position. These are the records Employee Tracking and Outlet Tracking show.
 *
 * The employee is always the one linked to the login (never from the request),
 * and a position is required, so a record is a real place and time.
 */

/** Bangladesh keeps +06:00 all year: a calendar day is a fixed window. */
export const dhakaDay = (at: Date = new Date()) => new Date(at.getTime() + 6 * 3_600_000).toISOString().slice(0, 10);
export const dhakaDayBounds = (date: string) => {
  const start = new Date(`${date}T00:00:00.000+06:00`);
  return { gte: start, lt: new Date(start.getTime() + 86_400_000) };
};

const coordinate = (min: number, max: number, label: string) => z.coerce.number({ error: `${label} is missing. Allow location access and try again.` }).min(min).max(max);

const fieldVisitSchema = z.object({
  kind: z.enum(["CHECK_IN", "VISIT", "CHECK_OUT"]),
  outletId: z.guid().optional(),
  latitude: coordinate(-90, 90, "Latitude"),
  longitude: coordinate(-180, 180, "Longitude"),
  remarks: z.string().trim().max(300).optional().transform((value) => value || undefined),
});

/** Sales Setup nodes the employee is assigned to, with every node below them. */
async function coveredNodes(employeeId: string) {
  const assigned = await db().salesTerritoryEmployee.findMany({ where: { employeeId, node: { isActive: true } }, select: { nodeId: true, node: { select: { businessUnitId: true } } } });
  if (assigned.length === 0) return [];
  const units = [...new Set(assigned.map((a) => a.node.businessUnitId))];
  const nodes = await db().salesTerritoryNode.findMany({ where: { businessUnitId: { in: units }, isActive: true }, select: { id: true, parentId: true } });
  const children = new Map<string, string[]>();
  for (const n of nodes) if (n.parentId) children.set(n.parentId, [...(children.get(n.parentId) ?? []), n.id]);
  const all = new Set<string>();
  const stack = assigned.map((a) => a.nodeId);
  while (stack.length) {
    const id = stack.pop()!;
    if (all.has(id)) continue;
    all.add(id);
    stack.push(...(children.get(id) ?? []));
  }
  return [...all];
}

/** Approved, active outlets in the employee's own area (what they may visit). */
async function myOutlets(employeeId: string) {
  const nodes = await coveredNodes(employeeId);
  if (nodes.length === 0) return [];
  const rows = await db().rtmOutlet.findMany({
    where: { isActive: true, approvalStatus: "APPROVED", areas: { some: { nodeId: { in: nodes } } } },
    select: { id: true, code: true, name: true, address: true, latitude: true, longitude: true },
    orderBy: { name: "asc" },
    take: 3000,
  });
  return rows.map((o) => ({ id: o.id, code: o.code, name: o.name, address: o.address, latitude: o.latitude === null ? null : num(o.latitude), longitude: o.longitude === null ? null : num(o.longitude) }));
}

/** Today's check-in, visits and check-out of the signed-in employee, and the outlets they cover. */
export async function myFieldDay(actor: Actor) {
  const self = await findSelf(actor);
  if (!self) return { employee: null, inSalesForce: false, date: dhakaDay(), checkIn: null, checkOut: null, visits: [], outlets: [] };
  const date = dhakaDay();
  const [events, outlets, assigned] = await Promise.all([
    db().rtmVisit.findMany({
      where: { employeeId: self.id, visitedAt: dhakaDayBounds(date) },
      orderBy: { visitedAt: "asc" },
      select: { id: true, kind: true, visitedAt: true, latitude: true, longitude: true, remarks: true, outlet: { select: { code: true, name: true } } },
    }),
    myOutlets(self.id),
    db().salesTerritoryEmployee.count({ where: { employeeId: self.id, node: { isActive: true } } }),
  ]);
  const at = (kind: string) => events.find((e) => e.kind === kind)?.visitedAt.toISOString() ?? null;
  return {
    employee: { id: self.id, code: self.code, name: self.name, designation: self.designation },
    inSalesForce: assigned > 0,
    date,
    checkIn: at("CHECK_IN"),
    checkOut: at("CHECK_OUT"),
    visits: events
      .filter((e) => e.kind === "VISIT")
      .map((e) => ({ id: e.id, at: e.visitedAt.toISOString(), outlet: e.outlet ? `${e.outlet.code} · ${e.outlet.name}` : null, remarks: e.remarks })),
    outlets,
  };
}

/**
 * Records a Check In, Outlet Visit or Check Out for the signed-in employee, at the
 * phone's position. Check In once a day and before anything else; nothing after Check Out.
 */
export async function recordMyFieldVisit(actor: Actor, raw: unknown) {
  const self = await requireActiveSelf(actor);
  const input = fieldVisitSchema.parse(raw);
  const today = await db().rtmVisit.findMany({ where: { employeeId: self.id, visitedAt: dhakaDayBounds(dhakaDay()) }, select: { kind: true } });
  const checkedIn = today.some((v) => v.kind === "CHECK_IN");
  if (today.some((v) => v.kind === "CHECK_OUT")) throw badRequest("You have already checked out today.");
  if (input.kind === "CHECK_IN" && checkedIn) throw badRequest("You have already checked in today.");
  if (input.kind !== "CHECK_IN" && !checkedIn) throw badRequest("Check in first.");
  let outletId: string | null = null;
  if (input.kind === "VISIT") {
    if (!input.outletId) throw badRequest("Choose the outlet you are visiting.");
    const outlet = (await myOutlets(self.id)).find((o) => o.id === input.outletId);
    if (!outlet) throw badRequest("The outlet is not in your area.");
    outletId = outlet.id;
  }
  await db().rtmVisit.create({
    data: {
      businessUnitId: self.businessUnitId,
      employeeId: self.id,
      outletId,
      kind: input.kind,
      visitedAt: new Date(),
      latitude: input.latitude,
      longitude: input.longitude,
      remarks: input.remarks ?? null,
      createdBy: actorName(actor),
    },
  });
  return myFieldDay(actor);
}

/**
 * A retail order or No Order made by the sales rep themselves, from the field:
 * logged as their visit to that outlet at the phone's position (an office user
 * entering it for someone else is not a visit, so nothing is logged then).
 */
export async function logOrderVisit(actor: Actor, f: { srId?: string; outletId: string; latitude?: number; longitude?: number; remarks: string }) {
  if (f.latitude === undefined || f.longitude === undefined || !f.srId) return;
  const self = await findSelf(actor);
  if (!self || self.id !== f.srId) return;
  const outlet = await db().rtmOutlet.findUnique({ where: { id: f.outletId }, select: { businessUnitId: true } });
  if (!outlet) return;
  await db().rtmVisit.create({
    data: {
      businessUnitId: outlet.businessUnitId,
      employeeId: self.id,
      outletId: f.outletId,
      kind: "VISIT",
      visitedAt: new Date(),
      latitude: f.latitude,
      longitude: f.longitude,
      remarks: f.remarks.slice(0, 300),
      createdBy: actorName(actor),
    },
  });
}
