import { Prisma } from "@/generated/prisma/client";
import { badRequest, conflict, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { deviceInputSchema, punchUploadSchema, type DeviceFormOptions, type DeviceInput, type DeviceRow, type PunchUpload, type PunchUploadResult } from "../schemas/attendance-device.schema";
import { handleNewAttendancePunches } from "@/features/configuration/gateways/attendance-notifications/server/attendance-notification.service";
import { logPunchesToGoogleSheet, type PunchSheetEntry } from "./punch-sheet-logger";

// ─── Scoping ──────────────────────────────────────────────────────────────────

function officeScope(actor: Actor): Prisma.OfficeWhereInput {
  return actor.companyScope === "ALL" ? {} : { businessUnit: { companyId: { in: [...actor.companyScope] } } };
}

/** Devices without an office, or with an office the actor can see. */
function deviceScope(actor: Actor): Prisma.AttendanceDeviceWhereInput {
  return actor.companyScope === "ALL" ? {} : { OR: [{ officeId: null }, { office: officeScope(actor) }] };
}

async function loadDevice(actor: Actor, id: string) {
  const device = await db().attendanceDevice.findFirst({ where: { id, ...deviceScope(actor) }, include: { office: { select: { businessUnitId: true } } } });
  if (!device) throw notFound("Attendance device");
  return device;
}

const orNull = (value: string) => (value === "" ? null : value);

// ─── Devices ──────────────────────────────────────────────────────────────────

export async function listDevices(actor: Actor): Promise<DeviceRow[]> {
  const devices = await db().attendanceDevice.findMany({
    where: deviceScope(actor),
    orderBy: { name: "asc" },
    include: { office: { select: { name: true } }, _count: { select: { punches: true } } },
  });
  if (devices.length === 0) return [];
  const ids = devices.map((d) => d.id);
  const [latest, unmatched] = await Promise.all([
    db().attendancePunch.groupBy({ by: ["deviceId"], where: { deviceId: { in: ids } }, _max: { punchTime: true } }),
    db().attendancePunch.groupBy({ by: ["deviceId"], where: { deviceId: { in: ids }, employeeId: null }, _count: { _all: true } }),
  ]);
  const latestOf = new Map(latest.map((r) => [r.deviceId, r._max.punchTime]));
  const unmatchedOf = new Map(unmatched.map((r) => [r.deviceId, r._count._all]));
  return devices.map((d) => ({
    id: d.id,
    name: d.name,
    ipAddress: d.ipAddress,
    port: d.port,
    serialNumber: d.serialNumber ?? "",
    officeId: d.officeId ?? "",
    officeName: d.office?.name ?? null,
    isActive: d.isActive,
    lastSyncAt: d.lastSyncAt?.toISOString() ?? null,
    lastSyncCount: d.lastSyncCount,
    lastError: d.lastError,
    lastPunchAt: latestOf.get(d.id)?.toISOString() ?? null,
    punchCount: d._count.punches,
    unmatchedCount: unmatchedOf.get(d.id) ?? 0,
  }));
}

export async function deviceFormOptions(actor: Actor): Promise<DeviceFormOptions> {
  return { offices: await db().office.findMany({ where: officeScope(actor), orderBy: { name: "asc" }, select: { id: true, name: true } }) };
}

async function toData(actor: Actor, input: DeviceInput, id?: string) {
  const data = deviceInputSchema.parse(input);
  if (data.officeId && !(await db().office.findFirst({ where: { id: data.officeId, ...officeScope(actor) }, select: { id: true } }))) {
    throw badRequest("Select an office you can access.");
  }
  // A device pushing to the ERP (ADMS) is known only by its serial number, so it must be unique.
  if (
    data.serialNumber &&
    (await db().attendanceDevice.findFirst({ where: { serialNumber: { equals: data.serialNumber, mode: "insensitive" }, ...(id ? { id: { not: id } } : {}) }, select: { id: true } }))
  ) {
    throw conflict(`Another device already has serial number ${data.serialNumber}.`);
  }
  return { name: data.name, ipAddress: data.ipAddress, port: data.port, serialNumber: orNull(data.serialNumber), officeId: orNull(data.officeId), isActive: data.isActive };
}

const duplicate = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002" ? conflict("Another device already uses this IP address and port.") : error;

export async function createDevice(actor: Actor, input: DeviceInput) {
  const data = await toData(actor, input);
  try {
    return await db().attendanceDevice.create({ data, select: { id: true } });
  } catch (error) {
    throw duplicate(error);
  }
}

export async function updateDevice(actor: Actor, id: string, input: DeviceInput) {
  const before = await loadDevice(actor, id);
  const data = await toData(actor, input, id);
  try {
    await db().attendanceDevice.update({ where: { id }, data });
  } catch (error) {
    throw duplicate(error);
  }
  // A new office changes which employees the device's punches belong to.
  if (before.officeId !== data.officeId) await rematch(id);
  return { id };
}

/** Only devices without punches can be deleted (attendance history is kept); deactivate the others. */
export async function deleteDevice(actor: Actor, id: string) {
  await loadDevice(actor, id);
  if (await db().attendancePunch.count({ where: { deviceId: id } })) {
    throw badRequest("This device has attendance punches. Deactivate it instead, so its history is kept.");
  }
  await db().attendanceDevice.delete({ where: { id } });
}

// ─── Punches ──────────────────────────────────────────────────────────────────

/**
 * Device user number → employee id, by Attendance ID first, then Employee ID.
 * Attendance IDs are matched in every business unit, since one office's device is also used by staff of
 * other units (e.g. MOHS Group staff punching on the Head Office device); when two employees share one,
 * the device's own business unit wins, then active employees. Employee IDs repeat between units, so they
 * are only matched within the device's business unit, and only for employees without an Attendance ID:
 * one who has one punches with that number, so another device user whose number equals their Employee ID
 * is someone else.
 */
async function employeeMap(device: { office: { businessUnitId: string } | null }, userIds: string[]) {
  if (userIds.length === 0) return new Map<string, string>();
  const unitId = device.office?.businessUnitId;
  const select = { id: true, attendanceId: true, employeeCode: true, isActive: true, office: { select: { businessUnitId: true } } } as const;
  const [byAttendance, byCode] = await Promise.all([
    db().employee.findMany({ where: { attendanceId: { in: userIds } }, select }),
    db().employee.findMany({
      where: { employeeCode: { in: userIds }, OR: [{ attendanceId: null }, { attendanceId: "" }], ...(unitId ? { office: { businessUnitId: unitId } } : {}) },
      select,
      orderBy: { isActive: "desc" },
    }),
  ]);
  const map = new Map<string, string>();
  for (const e of byCode) if (e.employeeCode && !map.has(e.employeeCode)) map.set(e.employeeCode, e.id);
  // Attendance ID wins over Employee ID; among employees sharing one, the device's unit, then active, come first.
  const rank = (e: (typeof byAttendance)[number]) => (e.office.businessUnitId === unitId ? 2 : 0) + (e.isActive ? 1 : 0);
  for (const e of [...byAttendance].sort((a, b) => rank(a) - rank(b))) if (e.attendanceId) map.set(e.attendanceId, e.id);
  return map;
}

/**
 * Re-links the device's punches to employees. `unmatchedOnly` (after each upload)
 * links punches that had no employee yet, e.g. because the Attendance ID was set
 * later; otherwise (the device's office changed) every punch is re-linked.
 */
async function rematch(deviceId: string, unmatchedOnly = false) {
  const device = await db().attendanceDevice.findUniqueOrThrow({ where: { id: deviceId }, include: { office: { select: { businessUnitId: true } } } });
  const scope = { deviceId, ...(unmatchedOnly ? { employeeId: null } : {}) };
  const pending = await db().attendancePunch.findMany({ where: scope, distinct: ["deviceUserId"], select: { deviceUserId: true } });
  const map = await employeeMap(device, pending.map((p) => p.deviceUserId));
  for (const { deviceUserId } of pending) {
    const employeeId = map.get(deviceUserId) ?? null;
    // Unknown users stay unmatched; there is nothing to write for them.
    if (unmatchedOnly && !employeeId) continue;
    // Only rows that change (in SQL, NULL <> x is not true, so empty rows are listed explicitly).
    const changes: Prisma.AttendancePunchWhereInput = employeeId ? { OR: [{ employeeId: null }, { employeeId: { not: employeeId } }] } : { employeeId: { not: null } };
    await db().attendancePunch.updateMany({ where: { ...scope, deviceUserId, ...changes }, data: { employeeId } });
  }
}

/**
 * Stores punches uploaded by the attendance agent. Re-uploading the same punches
 * is harmless (they are stored once). With `error`, only the device's sync status
 * is updated.
 */
export async function uploadPunches(actor: Actor, deviceId: string, input: PunchUpload): Promise<PunchUploadResult> {
  const data = punchUploadSchema.parse(input);
  const device = await loadDevice(actor, deviceId);
  if (!device.isActive) throw badRequest("This device is inactive. Activate it in Attendance Devices first.");
  const punches = data.punches.map((p) => ({ userId: p.userId, time: new Date(p.time), state: p.state ?? null }));
  return storePunches(device, punches, { error: data.error, serialNumber: data.serialNumber });
}

export interface DevicePunch {
  userId: string;
  time: Date;
  state: number | null;
}

/** Devices whose punches record attendance normally without triggering WhatsApp group alerts. */
export function isSilentNotificationDevice(device: { name?: string | null; serialNumber?: string | null }): boolean {
  const name = device.name?.trim().toLowerCase() ?? "";
  const sn = device.serialNumber?.trim().toLowerCase() ?? "";
  return name.includes("mg-68") || name.includes("mg68") || sn.includes("mg-68") || sn.includes("mg68");
}

/**
 * Stores punches of a device (from the agent upload or the device's own push),
 * once each, links them to employees, updates the device's sync status and
 * sends the attendance notifications for new ones.
 */
export async function storePunches(
  device: { id: string; name?: string | null; serialNumber: string | null; lastSyncCount: number | null; office: { businessUnitId: string } | null },
  punches: DevicePunch[],
  status: { error?: string; serialNumber?: string } = {},
): Promise<PunchUploadResult> {
  const deviceId = device.id;
  const deviceLabel = device.name?.trim() || device.serialNumber?.trim() || "Punch Device";
  const trackSheet = Boolean(process.env.ATTENDANCE_SHEET_WEBHOOK_URL?.trim() && process.env.ATTENDANCE_SHEET_WEBHOOK_SECRET?.trim());
  let inserted = 0;
  const mappedPunches: Array<{ employeeId: string | null; punchTime: Date }> = [];
  const newSheetPunches: PunchSheetEntry[] = [];
  if (punches.length) {
    const map = await employeeMap(device, [...new Set(punches.map((p) => p.userId))]);
    for (let i = 0; i < punches.length; i += 1000) {
      const rows = punches.slice(i, i + 1000).map((p) => ({ deviceId, deviceUserId: p.userId, employeeId: map.get(p.userId) ?? null, punchTime: p.time, punchState: p.state }));
      let existingKeys: Set<string> | null = null;
      if (trackSheet) {
        const times = rows.map((r) => r.punchTime);
        const existing = await db().attendancePunch.findMany({
          where: { deviceId, punchTime: { in: times } },
          select: { deviceUserId: true, punchTime: true },
        });
        existingKeys = new Set(existing.map((e) => `${e.deviceUserId}|${e.punchTime.getTime()}`));
      }
      const { count } = await db().attendancePunch.createMany({ data: rows, skipDuplicates: true });
      inserted += count;
      if (count > 0) {
        for (const r of rows) {
          mappedPunches.push({ employeeId: r.employeeId, punchTime: r.punchTime });
          if (existingKeys) {
            const key = `${r.deviceUserId}|${r.punchTime.getTime()}`;
            if (!existingKeys.has(key)) {
              existingKeys.add(key);
              newSheetPunches.push({ deviceUserId: r.deviceUserId, employeeId: r.employeeId, punchTime: r.punchTime, deviceName: deviceLabel });
            }
          }
        }
      }
    }
  }
  // Earlier punches may belong to employees whose Attendance ID was set since.
  if (!status.error && (await db().attendancePunch.count({ where: { deviceId, employeeId: null } }))) await rematch(deviceId, true);

  await db().attendanceDevice.update({
    where: { id: deviceId },
    data: {
      lastSyncAt: new Date(),
      lastSyncCount: status.error ? device.lastSyncCount : inserted,
      lastError: status.error ?? null,
      ...(status.serialNumber && !device.serialNumber ? { serialNumber: status.serialNumber } : {}),
    },
  });
  if (newSheetPunches.length > 0) {
    await logPunchesToGoogleSheet(newSheetPunches);
  }
  if (inserted > 0 && mappedPunches.length > 0 && !isSilentNotificationDevice(device)) {
    await handleNewAttendancePunches(mappedPunches);
  }
  const unmatched = await db().attendancePunch.count({ where: { deviceId, employeeId: null } });
  return { received: punches.length, inserted, duplicates: punches.length - inserted, unmatched };
}
