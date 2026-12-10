import { randomUUID } from "node:crypto";
import { z } from "zod";
import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { findSelf, requireActiveSelf } from "@/features/ess/server/identity";
import { db } from "@/lib/prisma/client";
import { getStorage } from "@/lib/storage";
import type { AttendanceConfigRow } from "../lib/attendance-config";
import { attendanceConfigFor } from "./attendance-config.service";
import { actorName, num } from "./common";

/**
 * My Field Day: the signed-in sales person records their own field day from the
 * phone — Check In, each Outlet Visit and Check Out — with the phone's GPS
 * position. These are the records Employee Tracking and Outlet Tracking show.
 *
 * The employee is always the one linked to the login (never from the request),
 * and a position is required, so a record is a real place and time.
 *
 * The SR Attendance Config that applies to the employee (RTM › Configuration) adds
 * rules: a GPS accuracy limit, a check-in place (a fixed point or near an outlet of
 * the area) with a radius that blocks or marks a check-in outside it, and a selfie
 * at check-in / check-out. Each check-in / check-out keeps its accuracy, distance,
 * out-of-area mark and selfie.
 */

/** Bangladesh keeps +06:00 all year: a calendar day is a fixed window. */
export const dhakaDay = (at: Date = new Date()) => new Date(at.getTime() + 6 * 3_600_000).toISOString().slice(0, 10);
export const dhakaDayBounds = (date: string) => {
  const start = new Date(`${date}T00:00:00.000+06:00`);
  return { gte: start, lt: new Date(start.getTime() + 86_400_000) };
};

const blankToUndefined = (v: unknown) => (v === "" || v === null ? undefined : v);
const coordinate = (min: number, max: number, label: string) => z.coerce.number({ error: `${label} is missing. Allow location access and try again.` }).min(min).max(max);

const fieldVisitSchema = z.object({
  kind: z.enum(["CHECK_IN", "VISIT", "CHECK_OUT"]),
  outletId: z.preprocess(blankToUndefined, z.guid().optional()),
  latitude: coordinate(-90, 90, "Latitude"),
  longitude: coordinate(-180, 180, "Longitude"),
  /** Meters, as the phone reports it. */
  accuracy: z.preprocess(blankToUndefined, z.coerce.number().min(0).max(1_000_000).optional()),
  remarks: z.string().trim().max(300).optional().transform((value) => value || undefined),
});

/** A selfie sent with a check-in / check-out (the browser sends it as a JPEG). */
export interface FieldPhoto {
  type: string;
  size: number;
  bytes: Uint8Array;
}
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const JPEG = [0xff, 0xd8, 0xff];
const PNG = [0x89, 0x50, 0x4e, 0x47];
const WEBP = [0x52, 0x49, 0x46, 0x46];

/** The picture's real type from its first bytes (never the client's word), or null when it is not a picture. */
function imageType(bytes: Uint8Array) {
  const starts = (sig: number[]) => sig.every((b, i) => bytes[i] === b);
  return starts(JPEG) ? "image/jpeg" : starts(PNG) ? "image/png" : starts(WEBP) ? "image/webp" : null;
}

/** Great-circle distance in meters. */
function metersBetween(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 6_371_000 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The check-in rules shown on My Field Day (from the SR Attendance Config that applies). */
export interface FieldDayRules {
  inTime: string;
  outTime: string;
  checkInPlace: AttendanceConfigRow["checkInPlace"];
  radiusM: number | null;
  outsideAction: AttendanceConfigRow["outsideAction"];
  maxAccuracyM: number | null;
  selfieOnCheckIn: boolean;
  selfieOnCheckOut: boolean;
}

const rulesOf = (c: AttendanceConfigRow | null): FieldDayRules | null =>
  c && {
    inTime: c.inTime,
    outTime: c.outTime,
    checkInPlace: c.checkInPlace,
    radiusM: c.radiusM,
    outsideAction: c.outsideAction,
    maxAccuracyM: c.maxAccuracyM,
    selfieOnCheckIn: c.selfieOnCheckIn,
    selfieOnCheckOut: c.selfieOnCheckOut,
  };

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

/**
 * Distance (m) from the config's check-in place: its fixed point, or the nearest
 * located outlet of the SR's area. Null when there is no place rule, or no outlet
 * of the area has a location.
 */
function distanceFromPlace(config: AttendanceConfigRow, outlets: { latitude: number | null; longitude: number | null }[], at: { latitude: number; longitude: number }) {
  if (config.checkInPlace === "FIXED_POINT" && config.latitude !== null && config.longitude !== null) {
    return Math.round(metersBetween(at, { latitude: config.latitude, longitude: config.longitude }));
  }
  if (config.checkInPlace === "NEAR_OUTLET") {
    const located = outlets.filter((o) => o.latitude !== null && o.longitude !== null);
    if (!located.length) return null;
    return Math.round(Math.min(...located.map((o) => metersBetween(at, { latitude: o.latitude!, longitude: o.longitude! }))));
  }
  return null;
}

/** Today's check-in, visits and check-out of the signed-in employee, the outlets they cover and the check-in rules. */
export async function myFieldDay(actor: Actor) {
  const self = await findSelf(actor);
  if (!self) return { employee: null, inSalesForce: false, date: dhakaDay(), checkIn: null, checkOut: null, checkInProof: null, punches: [], visits: [], outlets: [], rules: null };
  const date = dhakaDay();
  const [events, outlets, assigned, config] = await Promise.all([
    db().rtmVisit.findMany({
      where: { employeeId: self.id, visitedAt: dhakaDayBounds(date) },
      orderBy: { visitedAt: "asc" },
      select: { id: true, kind: true, visitedAt: true, latitude: true, longitude: true, remarks: true, distanceM: true, outOfArea: true, outlet: { select: { code: true, name: true } } },
    }),
    myOutlets(self.id),
    db().salesTerritoryEmployee.count({ where: { employeeId: self.id, node: { isActive: true } } }),
    attendanceConfigFor(self),
  ]);
  const at = (kind: string) => events.find((e) => e.kind === kind)?.visitedAt.toISOString() ?? null;
  const checkIn = events.find((e) => e.kind === "CHECK_IN");
  return {
    employee: { id: self.id, code: self.code, name: self.name, designation: self.designation },
    inSalesForce: assigned > 0,
    date,
    checkIn: at("CHECK_IN"),
    checkOut: at("CHECK_OUT"),
    checkInProof: checkIn ? { distanceM: checkIn.distanceM, outOfArea: checkIn.outOfArea } : null,
    /** Today's check-in and check-out with where they were made (for the mobile app's punch list). */
    punches: events
      .filter((e) => e.kind !== "VISIT")
      .map((e) => ({
        id: e.id,
        kind: e.kind,
        at: e.visitedAt.toISOString(),
        latitude: e.latitude === null ? null : num(e.latitude),
        longitude: e.longitude === null ? null : num(e.longitude),
        distanceM: e.distanceM,
        outOfArea: e.outOfArea,
      })),
    visits: events
      .filter((e) => e.kind === "VISIT")
      .map((e) => ({ id: e.id, at: e.visitedAt.toISOString(), outlet: e.outlet ? `${e.outlet.code} · ${e.outlet.name}` : null, remarks: e.remarks })),
    outlets: outlets.map(({ id, code, name }) => ({ id, code, name })),
    rules: rulesOf(config),
  };
}

/**
 * Records a Check In, Outlet Visit or Check Out for the signed-in employee, at the
 * phone's position. Check In once a day and before anything else; nothing after Check Out.
 * The SR Attendance Config's accuracy limit, check-in place and selfie rules apply.
 */
export async function recordMyFieldVisit(actor: Actor, raw: unknown, photo?: FieldPhoto) {
  const self = await requireActiveSelf(actor);
  const input = fieldVisitSchema.parse(raw);
  const today = await db().rtmVisit.findMany({ where: { employeeId: self.id, visitedAt: dhakaDayBounds(dhakaDay()) }, select: { kind: true } });
  const checkedIn = today.some((v) => v.kind === "CHECK_IN");
  if (today.some((v) => v.kind === "CHECK_OUT")) throw badRequest("You have already checked out today.");
  if (input.kind === "CHECK_IN" && checkedIn) throw badRequest("You have already checked in today.");
  if (input.kind !== "CHECK_IN" && !checkedIn) throw badRequest("Check in first.");

  const [config, outlets] = await Promise.all([attendanceConfigFor(self), myOutlets(self.id)]);
  let outletId: string | null = null;
  if (input.kind === "VISIT") {
    if (!input.outletId) throw badRequest("Choose the outlet you are visiting.");
    const outlet = outlets.find((o) => o.id === input.outletId);
    if (!outlet) throw badRequest("The outlet is not in your area.");
    outletId = outlet.id;
  }

  const day = input.kind !== "VISIT";
  const accuracyM = input.accuracy === undefined ? null : Math.round(input.accuracy);
  let distanceM: number | null = null;
  let outOfArea = false;
  if (config && day) {
    // GPS accuracy: a rough position cannot prove where the SR is.
    if (config.maxAccuracyM !== null) {
      if (accuracyM === null) throw badRequest("Your phone did not report how accurate its location is. Update the browser and try again.");
      if (accuracyM > config.maxAccuracyM) throw badRequest(`Your location is only accurate to about ${accuracyM} m; at most ${config.maxAccuracyM} m is allowed. Move to open sky, wait a moment and try again.`);
    }
    // Check-in place: blocked or marked outside the radius (check-out keeps its distance only).
    if (config.checkInPlace !== "ANYWHERE" && config.radiusM !== null) {
      distanceM = distanceFromPlace(config, outlets, input);
      const where = config.checkInPlace === "FIXED_POINT" ? "the check-in point" : "the nearest outlet of your area";
      if (input.kind === "CHECK_IN") {
        if (distanceM === null) {
          if (config.outsideAction === "BLOCK") throw badRequest("No outlet of your area has a location yet, so your check-in place cannot be checked. Ask your supervisor.");
          outOfArea = true;
        } else if (distanceM > config.radiusM) {
          if (config.outsideAction === "BLOCK") throw badRequest(`You are ${distanceM.toLocaleString("en-US")} m from ${where}; check in within ${config.radiusM} m.`);
          outOfArea = true;
        }
      }
    }
    const selfie = input.kind === "CHECK_IN" ? config.selfieOnCheckIn : config.selfieOnCheckOut;
    if (selfie && !photo) throw badRequest(`Take a selfie to ${input.kind === "CHECK_IN" ? "check in" : "check out"}.`);
  }

  // The selfie (kept only for a check-in / check-out).
  let photoKey: string | null = null;
  if (photo && day) {
    if (photo.size === 0) throw badRequest("The selfie is empty. Take it again.");
    if (photo.size > MAX_PHOTO_BYTES) throw badRequest("The selfie is larger than 5 MB. Take it again.");
    if (!imageType(photo.bytes)) throw badRequest("The selfie must be a JPEG, PNG or WebP picture.");
    photoKey = `rtm-visits/${self.id}/${randomUUID()}`;
    await getStorage().put(photoKey, photo.bytes);
  }

  try {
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
        accuracyM,
        distanceM,
        outOfArea,
        photoKey,
        createdBy: actorName(actor),
      },
    });
  } catch (error) {
    if (photoKey) await getStorage().delete(photoKey).catch(() => undefined);
    throw error;
  }
  return myFieldDay(actor);
}

/** The selfie of a check-in / check-out, for those who may see the employee's tracking. */
export async function visitPhoto(visitId: string, units: string[]) {
  const visit = await db().rtmVisit.findFirst({ where: { id: visitId, businessUnitId: { in: units }, photoKey: { not: null } }, select: { photoKey: true } });
  if (!visit?.photoKey) return null;
  const bytes = await getStorage().get(visit.photoKey);
  if (!bytes) return null;
  return { bytes, mimeType: imageType(bytes) ?? "application/octet-stream" };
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
