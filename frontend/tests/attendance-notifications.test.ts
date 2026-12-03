import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: testPrisma };
});

import { createBusinessUnit } from "@/features/configuration/business-config/company-profile/server/business-unit.service";
import { saveCompany } from "@/features/configuration/business-config/company-profile/server/company.service";
import { createOffice } from "@/features/configuration/business-config/company-profile/server/office.service";
import { createDevice, uploadPunches } from "@/features/configuration/gateways/attendance-device/server/attendance-device.service";
import {
  expireStaleNotifications,
  formatAttendanceMessage,
  formatLateDuration,
  processPendingAttendanceNotificationsDetailed,
  recordGatewayDeliveryAck,
  resolveTargetGroup,
  saveNotificationSettings,
} from "@/features/configuration/gateways/attendance-notifications/server/attendance-notification.service";
import { dayKey } from "@/features/hrm/attendance/services/attendance.service";
import { adminActor, businessUnitInput, companyInput, officeInput } from "./helpers/fixtures";
import { resetTestDb, startTestDb, stopTestDb, testPrisma } from "./helpers/test-db";

let deviceId: string;
let officeId: string;
let employeeId: string;

function mockGatewayFetch(opts: {
  connected: boolean;
  qrPending?: boolean;
  sendMessageId?: string;
  sendStatus?: number;
  sendError?: string;
}) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith("/health") || url.endsWith("/status")) {
      return new Response(
        JSON.stringify({
          connected: opts.connected,
          authenticated: opts.connected,
          state: opts.connected ? "CONNECTED" : opts.qrPending ? "QR_REQUIRED" : "DISCONNECTED",
          phone: opts.connected ? "8801325088126" : null,
          qrPending: Boolean(opts.qrPending) && !opts.connected,
          sessionPersisted: true,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url.endsWith("/send")) {
      if (!opts.connected || (opts.sendStatus && opts.sendStatus >= 400)) {
        return new Response(JSON.stringify({ error: opts.sendError || "WhatsApp offline" }), {
          status: opts.sendStatus || 503,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          accepted: true,
          messageId: opts.sendMessageId || "wamid-123",
          deliveryStatus: "SUBMITTED",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
  });
}

beforeAll(async () => {
  await startTestDb();
});

afterAll(async () => {
  await stopTestDb();
});

beforeEach(async () => {
  await resetTestDb();
  await saveCompany(adminActor, companyInput);
  const bu = await createBusinessUnit(adminActor, businessUnitInput);
  const office = await createOffice(adminActor, bu.id, officeInput);
  officeId = office.id;
  const dev = await createDevice(adminActor, {
    name: "Main Gate MB460",
    ipAddress: "192.168.0.119",
    port: 4370,
    officeId: office.id,
    isActive: true,
  });
  deviceId = dev.id;

  const emp = await testPrisma().employee.create({
    data: {
      officeId: office.id,
      employeeCode: "EMP-101",
      attendanceId: "101",
      name: "Md. Mizanur Rahman",
      designation: "Assistant Manager, Supply Chain Management",
      department: "Supply Chain",
      joiningDate: new Date("2024-01-01"),
      isActive: true,
    },
  });
  employeeId = emp.id;

  delete process.env.WHATSAPP_GATEWAY_URL;
  delete process.env.WHATSAPP_GATEWAY_TOKEN;
  delete process.env.WASENDER_API_KEY;
  delete process.env.WHATSAPP_PROVIDER;
});

describe("attendance whatsapp notifications", () => {
  it("formats all attendance template variables including office, shift, and late duration", () => {
    expect(formatLateDuration(0)).toBe("0 min");
    expect(formatLateDuration(24)).toBe("24 min");
    expect(formatLateDuration(65)).toBe("1h 05m");

    const msg = formatAttendanceMessage(
      "Assalamualaikum Sir,\nName: {employee_name} (ID: {employee_id})\nDesig: {designation}\nDept: {department} | Office: {office}\nShift: {shift}\nIn-Time: {date} at {time} ({status} by {late_duration})",
      {
        employeeName: "Md. Mizanur Rahman",
        employeeCode: "EMP-101",
        designation: "Assistant Manager, Supply Chain Management",
        department: "Supply Chain",
        office: "MBB_PLC-HO",
        shift: "General Shift (GS)",
        date: "2026-11-18",
        time: "09:49 AM",
        status: "Late",
        lateMinutes: 24,
      },
    );
    expect(msg).toBe(
      "Assalamualaikum Sir,\nName: Md. Mizanur Rahman (ID: EMP-101)\nDesig: Assistant Manager, Supply Chain Management\nDept: Supply Chain | Office: MBB_PLC-HO\nShift: General Shift (GS)\nIn-Time: 18-11-2026 at 09:49 AM (Late by 24 min)",
    );
  });

  it("resolves office-wise and department-wise routing with deterministic precedence", () => {
    const defaults = { whatsappGroupId: "default@g.us", whatsappGroupName: "Default" };
    const routes = [
      { officeId: "off-1", department: null, whatsappGroupId: "office1@g.us", whatsappGroupName: "Office 1", isActive: true },
      { officeId: null, department: "Supply Chain", whatsappGroupId: "dept-sc@g.us", whatsappGroupName: "SC Dept", isActive: true },
      { officeId: "off-1", department: "Supply Chain", whatsappGroupId: "off1-sc@g.us", whatsappGroupName: "Office 1 SC", isActive: true },
    ];

    expect(resolveTargetGroup(defaults, routes, "off-1", "Supply Chain")?.groupId).toBe("off1-sc@g.us");
    expect(resolveTargetGroup(defaults, routes, "off-2", "Supply Chain")?.groupId).toBe("dept-sc@g.us");
    expect(resolveTargetGroup(defaults, routes, "off-1", "HR")?.groupId).toBe("office1@g.us");
    expect(resolveTargetGroup(defaults, routes, "off-2", "HR")?.groupId).toBe("default@g.us");
  });

  it("enqueues one idempotent outbox entry per employee/day using Late template and upgrades to DELIVERED on ACK", async () => {
    process.env.WHATSAPP_GATEWAY_URL = "http://127.0.0.1:3100";
    process.env.WHATSAPP_GATEWAY_TOKEN = "secret-token";

    const fetchSpy = mockGatewayFetch({ connected: true, sendMessageId: "wamid-123" });

    await saveNotificationSettings(adminActor, {
      enabled: true,
      notifyCheckIn: true,
      notifyLate: true,
      notifyCheckOut: false,
      whatsappGroupId: "120363012345678901@g.us",
      whatsappGroupName: "Attendance Alerts",
      departmentFilter: null,
      maxNotificationAgeMinutes: 1440,
      messageTemplate: "Check-In: {employee_name} at {time}",
      checkInTemplate: "Check-In: {employee_name} ({office}) at {time}",
      lateTemplate: "LATE: {employee_name} ({employee_id}) at {time} — late by {late_duration} [{office}/{department}]",
      routes: [
        {
          officeId,
          department: "Supply Chain",
          whatsappGroupId: "120363099999999999@g.us",
          whatsappGroupName: "HO Supply Chain Group",
          isActive: true,
        },
      ],
    });

    const today = dayKey.format(new Date());
    // 10:30 AM Asia/Dhaka (+06:00) is 65 min late against default 09:25 AM rule.
    const punchIso = `${today}T10:30:00+06:00`;
    const first = await uploadPunches(adminActor, deviceId, {
      punches: [{ userId: "101", time: punchIso }],
    });
    expect(first.inserted).toBe(1);

    const outbox = await testPrisma().attendanceNotificationOutbox.findMany({ where: { employeeId } });
    expect(outbox).toHaveLength(1);
    expect(outbox[0].status).toBe("SENT");
    expect(outbox[0].attendanceStatus).toBe("Late");
    expect(outbox[0].lateMinutes).toBe(65);
    expect(outbox[0].groupId).toBe("120363099999999999@g.us");
    expect(outbox[0].groupName).toBe("HO Supply Chain Group");
    expect(outbox[0].gatewayMessageId).toBe("wamid-123");
    expect(outbox[0].messageText).toContain("LATE: Md. Mizanur Rahman (EMP-101)");
    expect(outbox[0].messageText).toContain("1h 05m");

    // Delivery ACK upgrades SENT -> DELIVERED
    expect(await recordGatewayDeliveryAck("wamid-123", 2)).toBe(1);
    const afterAck = await testPrisma().attendanceNotificationOutbox.findUniqueOrThrow({ where: { id: outbox[0].id } });
    expect(afterAck.status).toBe("DELIVERED");
    expect(afterAck.deliveredAt).not.toBeNull();

    // Re-punching later the same day must NOT create a duplicate notification.
    const sendsBefore = fetchSpy.mock.calls.filter(([u]) => String(u).endsWith("/send")).length;
    await uploadPunches(adminActor, deviceId, {
      punches: [{ userId: "101", time: `${today}T10:35:00+06:00` }],
    });
    const outboxAfter = await testPrisma().attendanceNotificationOutbox.findMany({ where: { employeeId } });
    expect(outboxAfter).toHaveLength(1);
    expect(fetchSpy.mock.calls.filter(([u]) => String(u).endsWith("/send")).length).toBe(sendsBefore);

    fetchSpy.mockRestore();
  });

  it("sends Check-Out notification using dedicated checkOutTemplate when enabled", async () => {
    process.env.WHATSAPP_GATEWAY_URL = "http://127.0.0.1:3100";
    process.env.WHATSAPP_GATEWAY_TOKEN = "secret-token";

    const fetchSpy = mockGatewayFetch({ connected: true, sendMessageId: "wamid-out" });

    await saveNotificationSettings(adminActor, {
      enabled: true,
      notifyCheckIn: true,
      notifyLate: true,
      notifyCheckOut: true,
      whatsappGroupId: "120363012345678901@g.us",
      whatsappGroupName: "Attendance Alerts",
      departmentFilter: null,
      maxNotificationAgeMinutes: 1440,
      messageTemplate: "In: {employee_name} at {time}",
      checkInTemplate: "In: {employee_name} at {time}",
      checkOutTemplate: "Out-Time: {employee_name} ({office}) departed at {time} ({status})",
    });

    const today = dayKey.format(new Date());
    await uploadPunches(adminActor, deviceId, {
      punches: [{ userId: "101", time: `${today}T09:00:00+06:00` }],
    });
    await uploadPunches(adminActor, deviceId, {
      punches: [{ userId: "101", time: `${today}T17:50:00+06:00` }],
    });

    const outbox = await testPrisma().attendanceNotificationOutbox.findMany({
      where: { employeeId },
      orderBy: { createdAt: "asc" },
    });
    expect(outbox).toHaveLength(2);
    expect(outbox[0].eventType).toBe("CHECK_IN");
    expect(outbox[1].eventType).toBe("CHECK_OUT");
    expect(outbox[1].messageText).toContain("Out-Time: Md. Mizanur Rahman");
    expect(outbox[1].messageText).toContain("(Checked Out)");

    fetchSpy.mockRestore();
  });

  it("pauses queue without burning retries when gateway is offline, resumes today's alerts on reconnect, and expires historical alerts", async () => {
    process.env.WHATSAPP_GATEWAY_URL = "http://127.0.0.1:3100";
    process.env.WHATSAPP_GATEWAY_TOKEN = "secret-token";

    const offlineSpy = mockGatewayFetch({ connected: false, qrPending: true });

    await saveNotificationSettings(adminActor, {
      enabled: true,
      notifyCheckIn: true,
      notifyLate: true,
      notifyCheckOut: false,
      whatsappGroupId: "120363012345678901@g.us",
      whatsappGroupName: "Attendance Alerts",
      departmentFilter: null,
      maxNotificationAgeMinutes: 1440,
      messageTemplate: "In: {employee_name} ({status})",
    });

    // Seed a historical stuck PENDING notification from an earlier date
    await testPrisma().attendanceNotificationOutbox.create({
      data: {
        employeeId,
        employeeCode: "EMP-101",
        employeeName: "Md. Mizanur Rahman",
        attendanceDate: "2026-11-28",
        eventType: "CHECK_IN",
        attendanceStatus: "Present",
        punchTime: new Date("2026-11-28T03:00:00Z"),
        groupId: "120363012345678901@g.us",
        messageText: "Old historical message",
        status: "PENDING",
      },
    });

    const today = dayKey.format(new Date());
    const result = await uploadPunches(adminActor, deviceId, {
      punches: [{ userId: "101", time: `${today}T09:00:00+06:00` }],
    });
    // Attendance recording MUST succeed even when gateway is offline
    expect(result.inserted).toBe(1);

    const rowsWhileOffline = await testPrisma().attendanceNotificationOutbox.findMany({
      where: { employeeId },
      orderBy: { attendanceDate: "asc" },
    });
    expect(rowsWhileOffline).toHaveLength(2);
    // Historical row was automatically expired
    expect(rowsWhileOffline[0].attendanceDate).toBe("2026-11-28");
    expect(rowsWhileOffline[0].status).toBe("EXPIRED");
    // Today's row stayed safely PENDING with 0 attempts burned
    expect(rowsWhileOffline[1].attendanceDate).toBe(today);
    expect(rowsWhileOffline[1].status).toBe("PENDING");
    expect(rowsWhileOffline[1].attempts).toBe(0);
    expect(offlineSpy.mock.calls.filter(([u]) => String(u).endsWith("/send"))).toHaveLength(0);
    offlineSpy.mockRestore();

    // Now gateway reconnects: today's PENDING row delivers, historical EXPIRED row is NOT sent!
    const onlineSpy = mockGatewayFetch({ connected: true, sendMessageId: "wamid-resumed" });
    const resume = await processPendingAttendanceNotificationsDetailed(10);
    expect(resume.paused).toBe(false);
    expect(resume.sent).toBe(1);
    expect(await expireStaleNotifications()).toBe(0);

    const rowsAfterReconnect = await testPrisma().attendanceNotificationOutbox.findMany({
      where: { employeeId },
      orderBy: { attendanceDate: "asc" },
    });
    expect(rowsAfterReconnect[0].status).toBe("EXPIRED");
    expect(rowsAfterReconnect[1].status).toBe("SENT");
    expect(rowsAfterReconnect[1].gatewayMessageId).toBe("wamid-resumed");

    onlineSpy.mockRestore();
  });

  it("skips all Check-In and Check-Out notifications for excluded employee IDs (10000, 10025, 10041, 10023)", async () => {
    process.env.WHATSAPP_GATEWAY_URL = "http://127.0.0.1:3100";
    process.env.WHATSAPP_GATEWAY_TOKEN = "secret-token";
    const fetchSpy = mockGatewayFetch({ connected: true, sendMessageId: "wamid-should-not-send" });

    await saveNotificationSettings(adminActor, {
      enabled: true,
      notifyCheckIn: true,
      notifyLate: true,
      notifyCheckOut: true,
      whatsappGroupId: "120363012345678901@g.us",
      whatsappGroupName: "Attendance Alerts",
      departmentFilter: null,
      maxNotificationAgeMinutes: 1440,
      messageTemplate: "In: {employee_name} at {time}",
      checkInTemplate: "In: {employee_name} at {time}",
      checkOutTemplate: "Out: {employee_name} at {time}",
    });

    const excludedCodes = ["10000", "10025", "10041", "10023"];
    const today = dayKey.format(new Date());

    for (const code of excludedCodes) {
      await testPrisma().employee.create({
        data: {
          officeId,
          employeeCode: code,
          attendanceId: code,
          name: `Excluded ${code}`,
          joiningDate: new Date("2024-01-01"),
          isActive: true,
        },
      });
      await uploadPunches(adminActor, deviceId, {
        punches: [
          { userId: code, time: `${today}T09:00:00+06:00` },
          { userId: code, time: `${today}T17:45:00+06:00` },
        ],
      });
    }

    const outbox = await testPrisma().attendanceNotificationOutbox.findMany({
      where: { employeeCode: { in: excludedCodes } },
    });
    expect(outbox).toHaveLength(0);
    expect(fetchSpy.mock.calls.filter(([u]) => String(u).endsWith("/send"))).toHaveLength(0);

    fetchSpy.mockRestore();
  });

  it("holds pre-17:50 Check-Out until 20:00 Dhaka and sends immediately once a >= 17:50 punch arrives", async () => {
    process.env.WHATSAPP_GATEWAY_URL = "http://127.0.0.1:3100";
    process.env.WHATSAPP_GATEWAY_TOKEN = "secret-token";

    const today = dayKey.format(new Date());
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${today}T17:41:00+06:00`));

    const fetchSpy = mockGatewayFetch({ connected: true, sendMessageId: "wamid-co-release" });
    try {
      await saveNotificationSettings(adminActor, {
        enabled: true,
        notifyCheckIn: true,
        notifyLate: true,
        notifyCheckOut: true,
        whatsappGroupId: "120363012345678901@g.us",
        whatsappGroupName: "Attendance Alerts",
        departmentFilter: null,
        maxNotificationAgeMinutes: 1440,
        messageTemplate: "In: {employee_name} at {time}",
        checkInTemplate: "In: {employee_name} at {time}",
        checkOutTemplate: "Out: {employee_name} at {time}",
      });

      // 09:00 Check-In -> sent immediately
      await uploadPunches(adminActor, deviceId, {
        punches: [{ userId: "101", time: `${today}T09:00:00+06:00` }],
      });
      // 17:40 Check-Out (before 17:50) -> held until 20:00 Dhaka
      await uploadPunches(adminActor, deviceId, {
        punches: [{ userId: "101", time: `${today}T17:40:00+06:00` }],
      });

      const held = await testPrisma().attendanceNotificationOutbox.findFirst({
        where: { employeeId, eventType: "CHECK_OUT" },
      });
      expect(held).not.toBeNull();
      expect(held!.status).toBe("PENDING");
      expect(held!.nextRetryAt?.toISOString()).toBe(
        new Date(`${today}T20:00:00+06:00`).toISOString(),
      );

      // 17:55 Check-Out (>= 17:50) -> updates the held row and sends immediately
      vi.setSystemTime(new Date(`${today}T17:56:00+06:00`));
      await uploadPunches(adminActor, deviceId, {
        punches: [{ userId: "101", time: `${today}T17:55:00+06:00` }],
      });

      const released = await testPrisma().attendanceNotificationOutbox.findFirst({
        where: { employeeId, eventType: "CHECK_OUT" },
      });
      expect(released!.status).toBe("SENT");
      expect(released!.nextRetryAt).toBeNull();
      expect(released!.messageText).toContain("05:55 PM");
    } finally {
      vi.useRealTimers();
      fetchSpy.mockRestore();
    }
  });
});
