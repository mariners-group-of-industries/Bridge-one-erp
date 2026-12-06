import { Prisma } from "@/generated/prisma/client";
import { badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import {
  attendanceRules,
  dayKey,
  employeeAttendance,
  ruleFor,
  TIME_ZONE,
} from "@/features/hrm/attendance/services/attendance.service";
import { isOvernight, minutesOf, type DayPlan } from "@/features/hrm/attendance/services/day-plan.service";
import {
  DEFAULT_ATTENDANCE_MESSAGE_TEMPLATE,
  DEFAULT_CHECK_IN_TEMPLATE,
  DEFAULT_CHECK_OUT_TEMPLATE,
  DEFAULT_LATE_TEMPLATE,
  notificationSettingSchema,
  outboxFilterSchema,
  type NotificationRouteInput,
  type NotificationSettingInput,
  type OutboxFilterInput,
} from "../schemas/attendance-notification.schema";
import {
  GatewayOfflineError,
  GatewayRateLimitError,
  getGatewayAcks,
  getGatewayHealth,
  listGatewayGroups,
  sendGatewayMessage,
  type GatewayGroup,
  type GatewayHealth,
} from "./whatsapp-gateway.client";

const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_MAX_AGE_MINUTES = 360;
const RETRY_DELAYS_MS = [60_000, 3 * 60_000, 10 * 60_000, 30 * 60_000, 60 * 60_000];
const PROCESSING_STALE_MS = 2 * 60_000;

/** Employee codes permanently excluded from attendance WhatsApp In/Out alerts. */
export const EXCLUDED_NOTIFICATION_EMPLOYEE_CODES = new Set(["10000", "10025", "10041", "10023", "MG-68"]);
/** Check-out punches at or after 17:50 (5:50 PM Asia/Dhaka) send immediately; earlier check-outs wait until 22:00 (10:00 PM). */
export const CHECK_OUT_IMMEDIATE_MINUTES = 17 * 60 + 50;
export const CHECK_OUT_DELAYED_TIME_DHAKA = "22:00:00+06:00";

export function isExcludedNotificationEmployee(employeeCode: string | null | undefined): boolean {
  return Boolean(employeeCode && EXCLUDED_NOTIFICATION_EMPLOYEE_CODES.has(employeeCode.trim()));
}

/** Returns null for immediate check-out (>= 17:50 Dhaka) or 22:00 Dhaka (10:00 PM) for earlier check-out punches. */
export function resolveCheckOutReleaseAt(punchTime: Date, attendanceDate: string): Date | null {
  const mins = minutesOf(hhmmClock.format(punchTime));
  if (mins >= CHECK_OUT_IMMEDIATE_MINUTES) return null;
  return new Date(`${attendanceDate}T${CHECK_OUT_DELAYED_TIME_DHAKA}`);
}

const displayDate = (ymd: string) => {
  const [y, m, d] = ymd.split("-");
  return y && m && d ? `${d}-${m}-${y}` : ymd;
};

const displayClock = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

const hhmmClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function formatLateDuration(minutes: number): string {
  const mins = Math.max(0, Math.round(minutes));
  if (mins === 0) return "0 min";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m} min`;
  if (m === 0) return `${h}h`;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

export function computeLateMinutes(
  punchTime: Date,
  plan: DayPlan | undefined,
  rule: { lateAfter: string },
): number {
  const cutoff = plan?.kind === "work" ? (plan.calendar.graceTime ?? rule.lateAfter) : rule.lateAfter;
  const overnight = plan?.kind === "work" && isOvernight(plan.calendar);
  const base = overnight && plan?.kind === "work" ? (minutesOf(plan.calendar.startTime) - 240 + 1440) % 1440 : 0;
  const rel = (m: number) => (m - base + 1440) % 1440;
  const punchMins = rel(minutesOf(hhmmClock.format(punchTime)));
  const cutoffMins = rel(minutesOf(cutoff));
  return Math.max(0, punchMins - cutoffMins);
}

export function formatAttendanceMessage(
  template: string,
  vars: {
    employeeName: string;
    employeeCode: string;
    designation: string;
    department: string;
    office?: string;
    shift?: string;
    date: string;
    time: string;
    status: string;
    lateMinutes?: number;
    lateDuration?: string;
  },
): string {
  const ddmmyyyy = displayDate(vars.date);
  const lateDuration = vars.lateDuration ?? formatLateDuration(vars.lateMinutes ?? 0);
  return template
    .replaceAll("{employee_name}", vars.employeeName)
    .replaceAll("{name}", vars.employeeName)
    .replaceAll("{employee_id}", vars.employeeCode)
    .replaceAll("{id}", vars.employeeCode)
    .replaceAll("{designation}", vars.designation || "—")
    .replaceAll("{department}", vars.department || "—")
    .replaceAll("{office}", vars.office || "—")
    .replaceAll("{shift}", vars.shift || "General")
    .replaceAll("{date}", ddmmyyyy)
    .replaceAll("{time}", vars.time)
    .replaceAll("{attendance_time}", vars.time)
    .replaceAll("{datetime}", `${ddmmyyyy} at ${vars.time}`)
    .replaceAll("{status}", vars.status)
    .replaceAll("{late_duration}", lateDuration);
}

export interface RouteLike {
  officeId: string | null;
  department: string | null;
  whatsappGroupId: string;
  whatsappGroupName: string | null;
  isActive: boolean;
}

/**
 * Resolves the target WhatsApp group using deterministic 4-tier routing precedence:
 * 1. Exact (officeId + department)
 * 2. Department-wide (officeId = null + department)
 * 3. Office-wide (officeId + department = null)
 * 4. Default global WhatsApp group
 */
export function resolveTargetGroup(
  settings: { whatsappGroupId: string | null; whatsappGroupName: string | null },
  routes: ReadonlyArray<RouteLike>,
  officeId: string | null,
  department: string | null,
): { groupId: string; groupName: string | null } | null {
  const active = routes.filter((r) => r.isActive && r.whatsappGroupId.endsWith("@g.us"));
  const dept = (department || "").trim().toLowerCase();

  if (officeId && dept) {
    const exact = active.find((r) => r.officeId === officeId && (r.department || "").trim().toLowerCase() === dept);
    if (exact) return { groupId: exact.whatsappGroupId, groupName: exact.whatsappGroupName };
  }
  if (dept) {
    const byDept = active.find((r) => !r.officeId && (r.department || "").trim().toLowerCase() === dept);
    if (byDept) return { groupId: byDept.whatsappGroupId, groupName: byDept.whatsappGroupName };
  }
  if (officeId) {
    const byOffice = active.find((r) => r.officeId === officeId && !(r.department || "").trim());
    if (byOffice) return { groupId: byOffice.whatsappGroupId, groupName: byOffice.whatsappGroupName };
  }
  if (settings.whatsappGroupId && settings.whatsappGroupId.endsWith("@g.us")) {
    return { groupId: settings.whatsappGroupId, groupName: settings.whatsappGroupName };
  }
  return null;
}

function deriveCheckOutTemplate(fallbackTemplate: string): string {
  if (fallbackTemplate === DEFAULT_ATTENDANCE_MESSAGE_TEMPLATE || fallbackTemplate === DEFAULT_CHECK_IN_TEMPLATE) {
    return DEFAULT_CHECK_OUT_TEMPLATE;
  }
  return fallbackTemplate
    .replace(/In[\s-]*Time:/gi, "Out-Time:")
    .replace(/\(\{status\}[^)]*\)/gi, "(Checked Out)");
}

export async function getNotificationSettings() {
  const existing = await db().attendanceNotificationSetting.findFirst({
    orderBy: { createdAt: "asc" },
    include: {
      routes: {
        orderBy: { createdAt: "asc" },
        include: { office: { select: { id: true, name: true } } },
      },
    },
  });

  if (existing) {
    const checkInTemplate = existing.checkInTemplate || existing.messageTemplate || DEFAULT_CHECK_IN_TEMPLATE;
    return {
      id: existing.id,
      enabled: existing.enabled,
      notifyCheckIn: existing.notifyCheckIn,
      notifyLate: existing.notifyLate,
      notifyCheckOut: existing.notifyCheckOut,
      whatsappGroupId: existing.whatsappGroupId,
      whatsappGroupName: existing.whatsappGroupName,
      departmentFilter: existing.departmentFilter,
      messageTemplate: existing.messageTemplate || checkInTemplate,
      checkInTemplate,
      lateTemplate: existing.lateTemplate || DEFAULT_LATE_TEMPLATE,
      checkOutTemplate: existing.checkOutTemplate || DEFAULT_CHECK_OUT_TEMPLATE,
      maxRetryAttempts: existing.maxRetryAttempts || DEFAULT_MAX_ATTEMPTS,
      maxNotificationAgeMinutes: existing.maxNotificationAgeMinutes || DEFAULT_MAX_AGE_MINUTES,
      updatedBy: existing.updatedBy,
      updatedAt: existing.updatedAt,
      routes: existing.routes.map((r) => ({
        id: r.id,
        officeId: r.officeId,
        officeName: r.office?.name ?? null,
        department: r.department,
        whatsappGroupId: r.whatsappGroupId,
        whatsappGroupName: r.whatsappGroupName,
        isActive: r.isActive,
      })),
    };
  }

  return {
    id: null,
    enabled: false,
    notifyCheckIn: true,
    notifyLate: true,
    notifyCheckOut: false,
    whatsappGroupId: null,
    whatsappGroupName: null,
    departmentFilter: null,
    messageTemplate: DEFAULT_ATTENDANCE_MESSAGE_TEMPLATE,
    checkInTemplate: DEFAULT_CHECK_IN_TEMPLATE,
    lateTemplate: DEFAULT_LATE_TEMPLATE,
    checkOutTemplate: DEFAULT_CHECK_OUT_TEMPLATE,
    maxRetryAttempts: DEFAULT_MAX_ATTEMPTS,
    maxNotificationAgeMinutes: DEFAULT_MAX_AGE_MINUTES,
    updatedBy: null,
    updatedAt: null,
    routes: [] as Array<{
      id: string;
      officeId: string | null;
      officeName: string | null;
      department: string | null;
      whatsappGroupId: string;
      whatsappGroupName: string | null;
      isActive: boolean;
    }>,
  };
}

export async function saveNotificationSettings(actor: Actor, raw: unknown) {
  const input: NotificationSettingInput = notificationSettingSchema.parse(raw);
  const activeRoutes = (input.routes ?? []).filter((r) => r.isActive);
  if (input.enabled && !input.whatsappGroupId && activeRoutes.length === 0) {
    throw badRequest("Select a default WhatsApp Group or add at least one active routing rule before enabling notifications.");
  }

  const existing = await db().attendanceNotificationSetting.findFirst({
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });

  const checkInTpl = input.checkInTemplate?.trim() || input.messageTemplate;
  const lateTpl = input.lateTemplate?.trim() || null;
  const checkOutTpl = input.checkOutTemplate?.trim() || null;

  const data = {
    enabled: input.enabled,
    notifyCheckIn: input.notifyCheckIn,
    notifyLate: input.notifyLate,
    notifyCheckOut: input.notifyCheckOut,
    whatsappGroupId: input.whatsappGroupId || null,
    whatsappGroupName: input.whatsappGroupName || null,
    departmentFilter: input.departmentFilter || null,
    messageTemplate: checkInTpl,
    checkInTemplate: checkInTpl,
    lateTemplate: lateTpl,
    checkOutTemplate: checkOutTpl,
    maxRetryAttempts: input.maxRetryAttempts ?? DEFAULT_MAX_ATTEMPTS,
    maxNotificationAgeMinutes: input.maxNotificationAgeMinutes ?? DEFAULT_MAX_AGE_MINUTES,
    updatedBy: actor.name || actor.id || "Admin",
  };

  const saved = existing
    ? await db().attendanceNotificationSetting.update({ where: { id: existing.id }, data })
    : await db().attendanceNotificationSetting.create({ data });

  if (input.routes !== undefined) {
    await db().$transaction(async (tx) => {
      await tx.attendanceNotificationRoute.deleteMany({ where: { settingId: saved.id } });
      if (input.routes && input.routes.length > 0) {
        await tx.attendanceNotificationRoute.createMany({
          data: input.routes.map((r: NotificationRouteInput) => ({
            settingId: saved.id,
            officeId: r.officeId || null,
            department: r.department?.trim() || null,
            whatsappGroupId: r.whatsappGroupId.trim(),
            whatsappGroupName: r.whatsappGroupName?.trim() || null,
            isActive: r.isActive,
          })),
        });
      }
    });
  }

  if (!input.notifyCheckOut) {
    await db().attendanceNotificationOutbox.updateMany({
      where: { eventType: "CHECK_OUT", status: { in: ["PENDING", "FAILED"] } },
      data: {
        status: "SKIPPED",
        lastError: "Skipped: Check-Out notifications disabled",
        nextRetryAt: null,
      },
    });
  }

  return getNotificationSettings();
}

/**
 * Transitions historical (prior date) or expired (`expiresAt <= now`) PENDING/FAILED rows
 * to EXPIRED so reconnection NEVER spams old attendance messages.
 */
export async function expireStaleNotifications(): Promise<number> {
  const now = new Date();
  const today = dayKey.format(now);
  const { count } = await db().attendanceNotificationOutbox.updateMany({
    where: {
      status: { in: ["PENDING", "FAILED"] },
      OR: [
        { attendanceDate: { lt: today } },
        { expiresAt: { lte: now } },
      ],
    },
    data: {
      status: "EXPIRED",
      lastError: "Expired: historical or past delivery window (not auto-resent)",
      expiredAt: now,
      nextRetryAt: null,
      processingStartedAt: null,
    },
  });
  return count;
}

/** Reclaims any PROCESSING row stranded by an unexpected server restart. */
async function reclaimStuckProcessing(): Promise<number> {
  const staleBefore = new Date(Date.now() - PROCESSING_STALE_MS);
  const { count } = await db().attendanceNotificationOutbox.updateMany({
    where: {
      status: "PROCESSING",
      OR: [{ processingStartedAt: null }, { processingStartedAt: { lt: staleBefore } }],
    },
    data: {
      status: "PENDING",
      processingStartedAt: null,
    },
  });
  return count;
}

/** Upgrades recent SENT rows to DELIVERED when the gateway reports ACK >= 2. */
export async function syncDeliveryAcks(): Promise<number> {
  const today = dayKey.format(new Date());
  const sentRows = await db().attendanceNotificationOutbox.findMany({
    where: {
      attendanceDate: today,
      status: "SENT",
      gatewayMessageId: { not: null },
    },
    select: { id: true, gatewayMessageId: true },
    orderBy: { sentAt: "desc" },
    take: 50,
  });
  const ids = sentRows.map((r) => r.gatewayMessageId).filter((v): v is string => Boolean(v));
  if (ids.length === 0) return 0;

  const acks = await getGatewayAcks(ids);
  let delivered = 0;
  for (const row of sentRows) {
    if (!row.gatewayMessageId) continue;
    const info = acks[row.gatewayMessageId];
    if (info && info.ack >= 2) {
      await db().attendanceNotificationOutbox.update({
        where: { id: row.id },
        data: { status: "DELIVERED", deliveredAt: new Date(info.updatedAt || Date.now()) },
      });
      delivered += 1;
    }
  }
  return delivered;
}

export async function recordGatewayDeliveryAck(messageId: string, ack: number): Promise<number> {
  if (!messageId || ack < 2) return 0;
  const { count } = await db().attendanceNotificationOutbox.updateMany({
    where: { gatewayMessageId: messageId, status: "SENT" },
    data: { status: "DELIVERED", deliveredAt: new Date() },
  });
  return count;
}

export async function getNotificationDashboard(rawFilters: Partial<OutboxFilterInput> = {}) {
  const filters = outboxFilterSchema.parse(rawFilters);

  // Keep queue state clean & accurate when viewing dashboard
  await expireStaleNotifications().catch(() => 0);

  const where: Prisma.AttendanceNotificationOutboxWhereInput = {};
  if (filters.dateFrom || filters.dateTo) {
    where.attendanceDate = {
      ...(filters.dateFrom ? { gte: filters.dateFrom } : {}),
      ...(filters.dateTo ? { lte: filters.dateTo } : {}),
    };
  }
  if (filters.officeId) where.officeId = filters.officeId;
  if (filters.department) where.department = { equals: filters.department, mode: "insensitive" };
  if (filters.status) where.status = filters.status;
  if (filters.eventType) where.eventType = filters.eventType;
  if (filters.search) {
    where.OR = [
      { employeeName: { contains: filters.search, mode: "insensitive" } },
      { employeeCode: { contains: filters.search, mode: "insensitive" } },
      { lastError: { contains: filters.search, mode: "insensitive" } },
      { groupName: { contains: filters.search, mode: "insensitive" } },
      { groupId: { contains: filters.search, mode: "insensitive" } },
    ];
  }

  const today = dayKey.format(new Date());

  const [settings, gateway, totalLogs, logs, counts, todayPendingCount, offices, deptRows] = await Promise.all([
    getNotificationSettings(),
    getGatewayHealth(true),
    db().attendanceNotificationOutbox.count({ where }),
    db().attendanceNotificationOutbox.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (filters.page - 1) * filters.pageSize,
      take: filters.pageSize,
    }),
    db().attendanceNotificationOutbox.groupBy({
      by: ["status"],
      _count: { _all: true },
    }),
    db().attendanceNotificationOutbox.count({
      where: { attendanceDate: today, status: { in: ["PENDING", "PROCESSING"] } },
    }),
    db().office.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db().employee.findMany({
      where: { isActive: true, department: { not: null } },
      distinct: ["department"],
      select: { department: true },
      orderBy: { department: "asc" },
    }),
  ]);

  let groups: GatewayGroup[] = [];
  if (gateway.connected) {
    groups = await listGatewayGroups(false).catch(() => []);
    await syncDeliveryAcks().catch(() => 0);
  }

  const summary = {
    pending: 0,
    processing: 0,
    sent: 0,
    delivered: 0,
    failed: 0,
    expired: 0,
    skipped: 0,
    todayPending: todayPendingCount,
  };
  for (const row of counts) {
    if (row.status === "PENDING") summary.pending = row._count._all;
    else if (row.status === "PROCESSING") summary.processing = row._count._all;
    else if (row.status === "SENT") summary.sent = row._count._all;
    else if (row.status === "DELIVERED") summary.delivered = row._count._all;
    else if (row.status === "FAILED") summary.failed = row._count._all;
    else if (row.status === "EXPIRED") summary.expired = row._count._all;
    else if (row.status === "SKIPPED") summary.skipped = row._count._all;
  }

  const departments = deptRows
    .map((d) => (d.department || "").trim())
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));

  return {
    settings,
    gateway,
    groups,
    summary,
    logs,
    pagination: {
      page: filters.page,
      pageSize: filters.pageSize,
      total: totalLogs,
      totalPages: Math.max(1, Math.ceil(totalLogs / filters.pageSize)),
    },
    filterOptions: { offices, departments },
  };
}

/**
 * Enqueues WhatsApp notifications for newly persisted punches that fall on
 * today's local date (`Asia/Dhaka`), using the ERP's authoritative attendance
 * calculation (`employeeAttendance`) for status, shift, and late duration.
 * Never throws so attendance recording always succeeds.
 */
export async function handleNewAttendancePunches(
  punches: ReadonlyArray<{ employeeId: string | null; punchTime: Date }>,
): Promise<{ enqueued: number; sent: number; paused?: boolean }> {
  try {
    const settings = await db().attendanceNotificationSetting.findFirst({
      orderBy: { createdAt: "asc" },
      include: { routes: true },
    });
    if (!settings || !settings.enabled) {
      return { enqueued: 0, sent: 0 };
    }

    const today = dayKey.format(new Date());
    const earliestPunchByEmp = new Map<string, Date>();
    const latestPunchByEmp = new Map<string, Date>();
    for (const p of punches) {
      if (!p.employeeId) continue;
      if (dayKey.format(p.punchTime) !== today) continue;
      const prevMin = earliestPunchByEmp.get(p.employeeId);
      if (!prevMin || p.punchTime < prevMin) earliestPunchByEmp.set(p.employeeId, p.punchTime);
      const prevMax = latestPunchByEmp.get(p.employeeId);
      if (!prevMax || p.punchTime > prevMax) latestPunchByEmp.set(p.employeeId, p.punchTime);
    }

    if (earliestPunchByEmp.size === 0) return { enqueued: 0, sent: 0 };

    const [employees, rules] = await Promise.all([
      db().employee.findMany({
        where: { id: { in: [...earliestPunchByEmp.keys()] }, isActive: true },
        select: {
          id: true,
          employeeCode: true,
          name: true,
          designation: true,
          department: true,
          departmentSection: true,
          officeId: true,
          office: { select: { name: true } },
        },
      }),
      attendanceRules(today),
    ]);

    const deptSet = settings.departmentFilter
      ? new Set(
          settings.departmentFilter
            .split(",")
            .map((d) => d.trim().toLowerCase())
            .filter(Boolean),
        )
      : null;

    const maxAgeMins = settings.maxNotificationAgeMinutes || DEFAULT_MAX_AGE_MINUTES;
    const baseTemplate = settings.checkInTemplate || settings.messageTemplate || DEFAULT_CHECK_IN_TEMPLATE;
    const lateTemplate = settings.lateTemplate || baseTemplate;
    const checkOutTemplate = settings.checkOutTemplate || deriveCheckOutTemplate(baseTemplate);

    const outboxRows: Prisma.AttendanceNotificationOutboxCreateManyInput[] = [];
    const pendingCheckOutUpdates: Array<{
      employeeId: string;
      attendanceDate: string;
      punchTime: Date;
      messageText: string;
      nextRetryAt: Date | null;
      expiresAt: Date;
    }> = [];

    for (const emp of employees) {
      if (isExcludedNotificationEmployee(emp.employeeCode)) {
        continue;
      }
      if (deptSet && deptSet.size > 0 && !deptSet.has((emp.department || "").trim().toLowerCase())) {
        continue;
      }

      const targetGroup = resolveTargetGroup(settings, settings.routes, emp.officeId, emp.department);
      if (!targetGroup) continue;

      const { rows, plans } = await employeeAttendance(
        {
          id: emp.id,
          employeeCode: emp.employeeCode,
          name: emp.name,
          designation: emp.designation || "",
          department: emp.department || "",
          departmentSection: emp.departmentSection || "",
          officeId: emp.officeId,
          officeName: emp.office?.name || "",
        },
        today,
        today,
      );

      const record = rows[0];
      const plan = plans.get(`${emp.id}:${today}`);
      const shiftName = record?.calendarName || "General";
      const officeName = emp.office?.name || "—";
      const rawStatus = record?.actualAttendance || "Present";
      // A punch is never reported as Absent in WhatsApp; late arrivals after cutoff are Late.
      const calculatedStatus = rawStatus === "Absent" ? "Late" : rawStatus;
      const punchTime = earliestPunchByEmp.get(emp.id)!;
      const timeStr = record?.inTime || displayClock.format(punchTime);
      const lateMinutes =
        calculatedStatus === "Late"
          ? computeLateMinutes(punchTime, plan, ruleFor(rules, emp.officeId, today))
          : 0;
      const expiresAt = new Date(punchTime.getTime() + maxAgeMins * 60_000);

      const shouldNotifyCheckIn =
        (calculatedStatus === "Late" && settings.notifyLate) ||
        (calculatedStatus === "Present" && settings.notifyCheckIn) ||
        ((calculatedStatus === "Offday" || calculatedStatus === "Holiday") && settings.notifyCheckIn);

      if (shouldNotifyCheckIn) {
        const chosenTpl = calculatedStatus === "Late" ? lateTemplate : baseTemplate;
        const messageText = formatAttendanceMessage(chosenTpl, {
          employeeName: emp.name,
          employeeCode: emp.employeeCode,
          designation: emp.designation || "—",
          department: emp.department || "—",
          office: officeName,
          shift: shiftName,
          date: today,
          time: timeStr,
          status: calculatedStatus,
          lateMinutes,
        });

        outboxRows.push({
          employeeId: emp.id,
          employeeCode: emp.employeeCode,
          employeeName: emp.name,
          designation: emp.designation || null,
          department: emp.department || null,
          officeId: emp.officeId,
          officeName,
          shiftName,
          lateMinutes,
          attendanceDate: today,
          eventType: "CHECK_IN",
          attendanceStatus: calculatedStatus,
          punchTime,
          groupId: targetGroup.groupId,
          groupName: targetGroup.groupName,
          messageText,
          status: "PENDING",
          expiresAt,
        });
      }

      if (settings.notifyCheckOut && record?.outTime && record.outTime !== record.inTime) {
        const outTimeStamp = latestPunchByEmp.get(emp.id) ?? punchTime;
        const releaseAt = resolveCheckOutReleaseAt(outTimeStamp, today);
        const expiryBaseMs = releaseAt ? Math.max(outTimeStamp.getTime(), releaseAt.getTime()) : outTimeStamp.getTime();
        const outExpiresAt = new Date(expiryBaseMs + maxAgeMins * 60_000);
        const outMessage = formatAttendanceMessage(checkOutTemplate, {
          employeeName: emp.name,
          employeeCode: emp.employeeCode,
          designation: emp.designation || "—",
          department: emp.department || "—",
          office: officeName,
          shift: shiftName,
          date: today,
          time: record.outTime,
          status: "Checked Out",
          lateMinutes: 0,
        });

        outboxRows.push({
          employeeId: emp.id,
          employeeCode: emp.employeeCode,
          employeeName: emp.name,
          designation: emp.designation || null,
          department: emp.department || null,
          officeId: emp.officeId,
          officeName,
          shiftName,
          lateMinutes: 0,
          attendanceDate: today,
          eventType: "CHECK_OUT",
          attendanceStatus: "Checked Out",
          punchTime: outTimeStamp,
          groupId: targetGroup.groupId,
          groupName: targetGroup.groupName,
          messageText: outMessage,
          status: "PENDING",
          nextRetryAt: releaseAt,
          expiresAt: outExpiresAt,
        });

        pendingCheckOutUpdates.push({
          employeeId: emp.id,
          attendanceDate: today,
          punchTime: outTimeStamp,
          messageText: outMessage,
          nextRetryAt: releaseAt,
          expiresAt: outExpiresAt,
        });
      }
    }

    if (outboxRows.length === 0) return { enqueued: 0, sent: 0 };

    const { count } = await db().attendanceNotificationOutbox.createMany({
      data: outboxRows,
      skipDuplicates: true,
    });

    // If a pre-5:30 PM CHECK_OUT is still PENDING (scheduled for 8:00 PM), refresh it with the
    // latest punch time and release immediately when the new punch is at or after 5:30 PM.
    for (const upd of pendingCheckOutUpdates) {
      await db().attendanceNotificationOutbox.updateMany({
        where: {
          employeeId: upd.employeeId,
          attendanceDate: upd.attendanceDate,
          eventType: "CHECK_OUT",
          status: "PENDING",
        },
        data: {
          punchTime: upd.punchTime,
          messageText: upd.messageText,
          nextRetryAt: upd.nextRetryAt,
          expiresAt: upd.expiresAt,
        },
      });
    }

    const result = await processPendingAttendanceNotificationsDetailed(25);
    return { enqueued: count, sent: result.sent, paused: result.paused };
  } catch (err) {
    console.error("[attendance-notifications] failed to enqueue punches:", err);
    return { enqueued: 0, sent: 0 };
  }
}

export interface ProcessQueueResult {
  sent: number;
  failed: number;
  expired: number;
  paused: boolean;
  reason?: string;
}

/**
 * Durable queue worker:
 * 1. Expires historical / past-window entries so old attendance is never auto-resent.
 * 2. Checks live WhatsApp gateway health and PAUSES without burning retries when disconnected.
 * 3. Atomically claims eligible today rows (`PENDING` / retryable `FAILED` -> `PROCESSING`)
 *    so concurrent callers never send duplicate WhatsApp messages.
 */
export async function processPendingAttendanceNotificationsDetailed(limit = 25): Promise<ProcessQueueResult> {
  const expired = await expireStaleNotifications();
  await reclaimStuckProcessing();

  const settings = await db().attendanceNotificationSetting.findFirst({
    orderBy: { createdAt: "asc" },
    select: { maxRetryAttempts: true, enabled: true, notifyCheckOut: true },
  });
  if (settings && !settings.notifyCheckOut) {
    await db().attendanceNotificationOutbox.updateMany({
      where: { eventType: "CHECK_OUT", status: { in: ["PENDING", "FAILED"] } },
      data: {
        status: "SKIPPED",
        lastError: "Skipped: Check-Out notifications disabled",
        nextRetryAt: null,
        processingStartedAt: null,
      },
    });
  }
  await db().attendanceNotificationOutbox.updateMany({
    where: {
      employeeCode: { in: [...EXCLUDED_NOTIFICATION_EMPLOYEE_CODES] },
      status: { in: ["PENDING", "FAILED"] },
    },
    data: {
      status: "SKIPPED",
      lastError: "Skipped: employee excluded from attendance notifications",
      nextRetryAt: null,
      processingStartedAt: null,
    },
  });
  const maxAttempts = settings?.maxRetryAttempts || DEFAULT_MAX_ATTEMPTS;

  const now = new Date();
  const today = dayKey.format(now);
  const candidates = await db().attendanceNotificationOutbox.findMany({
    where: {
      attendanceDate: today,
      employeeCode: { notIn: [...EXCLUDED_NOTIFICATION_EMPLOYEE_CODES] },
      AND: [
        { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        {
          OR: [
            { status: "PENDING", OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }] },
            { status: "FAILED", attempts: { lt: maxAttempts }, nextRetryAt: { lte: now } },
          ],
        },
      ],
    },
    orderBy: { createdAt: "asc" },
    take: limit,
  });

  if (candidates.length === 0) {
    return { sent: 0, failed: 0, expired, paused: false };
  }

  const health: GatewayHealth = await getGatewayHealth(false);
  if (!health.configured || !health.connected) {
    const reason = !health.configured
      ? "WhatsApp gateway is not configured"
      : health.qrPending
        ? "Paused: QR scan required to connect WhatsApp"
        : `Paused: ${health.error || `WhatsApp gateway is ${health.state.toLowerCase()}`}`;
    return { sent: 0, failed: 0, expired, paused: true, reason };
  }

  let sent = 0;
  let failed = 0;

  for (const row of candidates) {
    // Atomic claim prevents duplicate delivery across parallel triggers/workers
    const claimed = await db().attendanceNotificationOutbox.updateMany({
      where: { id: row.id, status: { in: ["PENDING", "FAILED"] } },
      data: { status: "PROCESSING", processingStartedAt: new Date() },
    });
    if (claimed.count === 0) continue;

    try {
      const res = await sendGatewayMessage(row.groupId, row.messageText);
      const sentAt = new Date();
      await db().attendanceNotificationOutbox.update({
        where: { id: row.id },
        data: {
          status: res.deliveryStatus === "DELIVERED" ? "DELIVERED" : "SENT",
          attempts: row.attempts + 1,
          gatewayMessageId: res.messageId,
          lastError: null,
          nextRetryAt: null,
          processingStartedAt: null,
          sentAt,
          ...(res.deliveryStatus === "DELIVERED" ? { deliveredAt: sentAt } : {}),
        },
      });
      sent += 1;
    } catch (err) {
      if (err instanceof GatewayOfflineError) {
        // Gateway dropped mid-batch: return row safely to PENDING without burning attempts & pause batch
        await db().attendanceNotificationOutbox.update({
          where: { id: row.id },
          data: {
            status: row.attempts === 0 ? "PENDING" : "FAILED",
            processingStartedAt: null,
            lastError: `Paused: ${err.message}`.slice(0, 500),
            ...(row.attempts > 0 ? { nextRetryAt: new Date(Date.now() + 60_000) } : {}),
          },
        });
        return { sent, failed, expired, paused: true, reason: err.message };
      }

      if (err instanceof GatewayRateLimitError) {
        // Rate limited (e.g. trial 1 req/min): keep retryable after retryAfterSec without burning attempt count
        await db().attendanceNotificationOutbox.update({
          where: { id: row.id },
          data: {
            status: "FAILED",
            processingStartedAt: null,
            lastError: err.message.slice(0, 500),
            nextRetryAt: new Date(Date.now() + err.retryAfterSec * 1000),
          },
        });
        return { sent, failed, expired, paused: true, reason: err.message };
      }

      const nextAttempt = row.attempts + 1;
      const delayMs = RETRY_DELAYS_MS[Math.min(nextAttempt - 1, RETRY_DELAYS_MS.length - 1)];
      await db().attendanceNotificationOutbox.update({
        where: { id: row.id },
        data: {
          status: "FAILED",
          attempts: nextAttempt,
          processingStartedAt: null,
          lastError: (err instanceof Error ? err.message : "Send failed").slice(0, 500),
          nextRetryAt: nextAttempt < maxAttempts ? new Date(Date.now() + delayMs) : null,
        },
      });
      failed += 1;
    }
  }

  return { sent, failed, expired, paused: false };
}

/** Backwards-compatible wrapper returning sent count. */
export async function processPendingAttendanceNotifications(limit = 25): Promise<number> {
  const res = await processPendingAttendanceNotificationsDetailed(limit);
  return res.sent;
}

export async function retryNotificationOutboxItem(id: string, opts: { force?: boolean } = {}) {
  const row = await db().attendanceNotificationOutbox.findUnique({ where: { id } });
  if (!row) throw notFound("Notification outbox entry");
  if (row.status === "SENT" || row.status === "DELIVERED") return row;

  const today = dayKey.format(new Date());
  if ((row.status === "EXPIRED" || row.attendanceDate < today) && !opts.force) {
    throw badRequest("This notification is from a historical attendance date or has expired. Confirm force-retry if you explicitly want to resend it.");
  }

  const health = await getGatewayHealth(false);
  if (!health.configured || !health.connected) {
    throw badRequest(
      health.qrPending
        ? "WhatsApp gateway requires QR scan before retrying messages."
        : health.error || "WhatsApp gateway is disconnected. Reconnect before retrying.",
    );
  }

  const claimed = await db().attendanceNotificationOutbox.updateMany({
    where: { id, status: { in: ["PENDING", "FAILED", "EXPIRED", "SKIPPED"] } },
    data: { status: "PROCESSING", processingStartedAt: new Date() },
  });
  if (claimed.count === 0) {
    return db().attendanceNotificationOutbox.findUniqueOrThrow({ where: { id } });
  }

  try {
    const res = await sendGatewayMessage(row.groupId, row.messageText);
    const sentAt = new Date();
    return db().attendanceNotificationOutbox.update({
      where: { id },
      data: {
        status: res.deliveryStatus === "DELIVERED" ? "DELIVERED" : "SENT",
        attempts: row.attempts + 1,
        gatewayMessageId: res.messageId,
        lastError: null,
        nextRetryAt: null,
        processingStartedAt: null,
        expiredAt: null,
        sentAt,
        ...(res.deliveryStatus === "DELIVERED" ? { deliveredAt: sentAt } : {}),
      },
    });
  } catch (err) {
    return db().attendanceNotificationOutbox.update({
      where: { id },
      data: {
        status: "FAILED",
        attempts: row.attempts + 1,
        processingStartedAt: null,
        lastError: (err instanceof Error ? err.message : "Send failed").slice(0, 500),
      },
    });
  }
}

export async function sendTestAttendanceNotification(
  actor: Actor,
  input: { groupId?: string | null; eventType?: "CHECK_IN" | "LATE" | "CHECK_OUT"; message?: string },
) {
  const settings = await getNotificationSettings();
  const groupId = (input.groupId || settings.whatsappGroupId || "").trim();
  if (!groupId || !groupId.endsWith("@g.us")) {
    throw badRequest("Select or enter a valid WhatsApp Group ID (@g.us) first.");
  }

  const health = await getGatewayHealth(false);
  if (!health.configured || !health.connected) {
    throw badRequest(
      health.qrPending
        ? "WhatsApp gateway requires QR scan. Scan the QR code in the Gateway panel first."
        : health.error || "WhatsApp gateway is currently disconnected.",
    );
  }

  const now = new Date();
  const today = dayKey.format(now);
  const ev = input.eventType || "LATE";
  const tpl =
    ev === "CHECK_OUT"
      ? settings.checkOutTemplate
      : ev === "CHECK_IN"
        ? settings.checkInTemplate
        : settings.lateTemplate;

  const msg =
    input.message?.trim() ||
    formatAttendanceMessage(tpl, {
      employeeName: actor.name || "Test Employee",
      employeeCode: "TEST-001",
      designation: "Assistant Manager, Supply Chain Management",
      department: "Supply Chain",
      office: "MBB_PLC-HO",
      shift: "General Shift (GS)",
      date: today,
      time: displayClock.format(now),
      status: ev === "CHECK_OUT" ? "Checked Out" : ev === "CHECK_IN" ? "Present" : "Late",
      lateMinutes: ev === "LATE" ? 18 : 0,
    });

  return sendGatewayMessage(groupId, msg);
}
