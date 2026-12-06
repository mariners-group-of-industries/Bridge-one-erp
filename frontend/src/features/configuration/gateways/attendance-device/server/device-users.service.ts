import type { Prisma } from "@/generated/prisma/client";
import { conflict } from "@/lib/api/errors";
import { db } from "@/lib/prisma/client";

// Employees on ZKTeco push (ADMS) devices: the ERP gives each employee an
// Attendance ID (the device user number, PIN) and queues an "add/update user"
// command for the devices; the device picks it up on its next poll.

type Tx = Prisma.TransactionClient;

/** Commands handed to a device per poll (it runs them in order). */
const COMMANDS_PER_POLL = 10;
/** A command sent but not confirmed within this time is sent again. */
const RESEND_AFTER_MS = 10 * 60_000;
/** Give up on a command after this many sends. */
const MAX_ATTEMPTS = 5;
/** ZKTeco user names hold 24 characters. */
const DEVICE_NAME_MAX = 24;

/**
 * The next free Attendance ID: one more than the highest numeric Attendance ID
 * in use. Call inside the transaction that saves it: an advisory lock makes two
 * employees created at the same moment get different numbers.
 */
export async function nextAttendanceId(tx: Tx): Promise<string> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('employee-attendance-id'))`;
  const [row] = await tx.$queryRaw<{ max: bigint | null }[]>`
    SELECT MAX(CAST("attendanceId" AS BIGINT)) AS max
    FROM employees
    WHERE "attendanceId" ~ '^[0-9]{1,18}$'`;
  return String((row?.max ?? BigInt(0)) + BigInt(1));
}

/** Refuses an Attendance ID another employee already has (their punches would merge). */
export async function assertAttendanceIdFree(tx: Tx | ReturnType<typeof db>, attendanceId: string, exceptEmployeeId?: string) {
  const taken = await tx.employee.findFirst({
    where: { attendanceId, ...(exceptEmployeeId ? { NOT: { id: exceptEmployeeId } } : {}) },
    select: { name: true, employeeCode: true },
  });
  if (taken) throw conflict(`Attendance ID ${attendanceId} already belongs to ${taken.name} (${taken.employeeCode}).`);
}

/** Device text fields cannot hold tabs or line breaks (they separate fields and commands). */
const clean = (value: string) => value.replace(/[\t\r\n]+/g, " ").trim();

/** The ADMS command that adds the user, or updates their name if the PIN exists. */
export function userInfoCommand(pin: string, name: string): string {
  return `DATA UPDATE USERINFO PIN=${clean(pin)}\tName=${clean(name).slice(0, DEVICE_NAME_MAX)}\tPri=0\tPasswd=\tCard=\tGrp=1\tTZ=0000000000000000\tVerify=0`;
}

/**
 * Queues "add/update user" for the employee on the push devices of their office,
 * or on every active push device when their office has none. Returns how many
 * devices it was queued for (0 without an Attendance ID or devices).
 */
export async function queueEmployeeOnDevices(employeeId: string, tx: Tx | ReturnType<typeof db> = db()): Promise<number> {
  const employee = await tx.employee.findUnique({ where: { id: employeeId }, select: { name: true, attendanceId: true, officeId: true } });
  const pin = employee?.attendanceId?.trim();
  if (!employee || !pin) return 0;
  const active = { isActive: true, serialNumber: { not: null } } as const;
  let devices = await tx.attendanceDevice.findMany({ where: { ...active, officeId: employee.officeId }, select: { id: true } });
  if (devices.length === 0) devices = await tx.attendanceDevice.findMany({ where: active, select: { id: true } });
  if (devices.length === 0) return 0;
  const command = userInfoCommand(pin, employee.name);
  // A newer command for the same employee replaces one still waiting.
  await tx.attendanceDeviceCommand.deleteMany({ where: { employeeId, status: "PENDING", deviceId: { in: devices.map((d) => d.id) } } });
  await tx.attendanceDeviceCommand.createMany({ data: devices.map((d) => ({ deviceId: d.id, employeeId, command })) });
  return devices.length;
}

/**
 * Commands for the device's poll, as "C:<seq>:<command>" lines; "OK" when none.
 * Waiting commands, and sent ones never confirmed (resent a few times).
 */
export async function commandsForPoll(deviceId: string): Promise<string> {
  const staleBefore = new Date(Date.now() - RESEND_AFTER_MS);
  const due = await db().attendanceDeviceCommand.findMany({
    where: { deviceId, OR: [{ status: "PENDING" }, { status: "SENT", sentAt: { lt: staleBefore }, attempts: { lt: MAX_ATTEMPTS } }] },
    orderBy: { seq: "asc" },
    take: COMMANDS_PER_POLL,
    select: { id: true, seq: true, command: true },
  });
  if (due.length === 0) return "OK";
  await db().attendanceDeviceCommand.updateMany({
    where: { id: { in: due.map((c) => c.id) } },
    data: { status: "SENT", sentAt: new Date(), attempts: { increment: 1 } },
  });
  return due.map((c) => `C:${c.seq}:${c.command}`).join("\n");
}

/**
 * Results the device posts to /iclock/devicecmd, one per line:
 * "ID=12&Return=0&CMD=DATA". Return 0 is success.
 */
export function parseCommandResults(body: string): { seq: number; returnCode: number }[] {
  return body
    .split(/\r?\n/)
    .map((line) => new URLSearchParams(line.trim()))
    .flatMap((params) => {
      const seq = Number(params.get("ID"));
      const returnCode = Number(params.get("Return"));
      return Number.isInteger(seq) && seq > 0 && Number.isFinite(returnCode) ? [{ seq, returnCode }] : [];
    });
}

/** Records the device's results for its own commands. */
export async function recordCommandResults(deviceId: string, body: string): Promise<number> {
  const results = parseCommandResults(body);
  for (const { seq, returnCode } of results) {
    await db().attendanceDeviceCommand.updateMany({
      where: { deviceId, seq },
      data: { status: returnCode === 0 ? "DONE" : "FAILED", returnCode, doneAt: new Date() },
    });
  }
  return results.length;
}
