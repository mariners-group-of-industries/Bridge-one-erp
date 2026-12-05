/**
 * HR & Payroll demo for "BridgeOne Demo": salaries, HR policies, attendance
 * devices, calendars and punches (last month + this month so far), leave,
 * overtime, and last month's payroll (Head Office approved, factory in draft).
 */
import { createPayrollBatch, decidePayrollBatch, getPayrollBatch, submitPayrollBatch } from "@/features/hrm/payroll/server/payroll-batch.service";
import { ALL_PERMISSIONS, type Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import type { DemoMaster } from "./master";

const HR_NAME = "Demo HR Manager";
const hr: Actor = { id: "demo-hr", name: HR_NAME, role: "ADMINISTRATOR", isMaster: true, permissions: new Set(ALL_PERMISSIONS), companyScope: "ALL" };

/** Monthly gross by designation (Tk). */
const GROSS: [RegExp, number][] = [
  [/Managing Director/, 350000], [/Head of|National Sales/, 180000], [/Manager/, 95000], [/Engineer|Senior/, 65000],
  [/Supervisor|Officer|Executive|In-Charge/, 42000], [/Sales Representative/, 22000], [/Operator|Store Keeper|Driver/, 18000],
  [/Helper|Security/, 14000],
];
const grossFor = (designation: string) => GROSS.find(([re]) => re.test(designation))?.[1] ?? 25000;

const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (s: string) => new Date(`${s}T00:00:00Z`);
const dhaka = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+06:00`);
/** Minutes after midnight → "HH:MM". */
const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

export async function seedDemoHr(master: DemoMaster, today: string, log: (line: string) => void) {
  const prisma = db();
  const employees = await prisma.employee.findMany({
    where: { office: { businessUnitId: master.businessUnitId } },
    select: { id: true, employeeCode: true, name: true, designation: true, employeeType: true, officeId: true, attendanceId: true },
    orderBy: { employeeCode: "asc" },
  });

  // ── Salaries ──
  for (const [i, e] of employees.entries()) {
    const gross = grossFor(e.designation ?? "");
    const dayBasis = e.employeeType === "Day Basis";
    const basic = Math.round(gross * 0.6);
    await prisma.employeeSalary.create({
      data: dayBasis
        ? { employeeId: e.id, salaryType: "day-basis", salaryOption: "gross", grossOnly: 650, disbursementMode: "cash" }
        : {
            employeeId: e.id, salaryType: "regular", salaryOption: "structure-gross", structGross: gross,
            sgGross: gross, sgBasic: basic, sgHouseRent: Math.round(gross * 0.25), sgMedical: Math.round(gross * 0.08), sgConveyance: gross - basic - Math.round(gross * 0.25) - Math.round(gross * 0.08),
            disbursementMode: i % 5 === 4 ? "mfs" : "bank",
            bankName: i % 5 === 4 ? null : "Demo Bank Ltd", branchName: i % 5 === 4 ? null : "Gulshan Branch", bankAccountName: e.name,
            bankAccountNo: i % 5 === 4 ? null : `0000-77${String(1000 + i)}`,
            mfsProvider: i % 5 === 4 ? "bKash" : null, mfsNumber: i % 5 === 4 ? `0171${String(5000001 + i)}` : null,
            eligibleOT: /Operator|Helper|Driver|Store Keeper/.test(e.designation ?? ""), eligiblePF: gross >= 40000,
          },
    });
  }

  // ── HR policies (effective from the start of last year) ──
  const effectiveFrom = utc(`${Number(today.slice(0, 4)) - 1}-01-01`);
  const policies: [string, Record<string, unknown>][] = [
    ["attendance-process", { dayStart: "08:00", lateAfter: "09:15", absentAfter: "12:00" }],
    ["late-punishment", { latesAllowed: 3, deductionDays: 1, deductFrom: "Salary", halfDayCounts: false }],
    ["payroll-rules", { periodStartDay: 1, dayRateBasis: "Calendar days of the month", deductAbsentDays: false, deductUnrecordedDays: false, unpaidLeaveTypes: "Leave Without Pay" }],
  ];
  for (const [tab, data] of policies) await prisma.hrPolicyRecord.create({ data: { tab, data: data as never, effectiveFrom } });

  // ── Devices, calendars, punches ──
  const devices: Record<string, string> = {};
  for (const [key, o] of Object.entries(master.offices)) {
    devices[o.id] = (await prisma.attendanceDevice.create({
      data: { name: `${o.name} Gate`, ipAddress: `10.10.${Object.keys(devices).length + 1}.20`, serialNumber: `DEMO${key.toUpperCase()}01`, officeId: o.id, lastSyncAt: new Date() },
    })).id;
  }
  const monthStart = utc(`${today.slice(0, 7)}-01`);
  const lastMonthStart = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() - 1, 1));
  const lastMonth = iso(lastMonthStart).slice(0, 7);
  const days: string[] = [];
  for (let d = new Date(lastMonthStart); iso(d) < today; d.setUTCDate(d.getUTCDate() + 1)) days.push(iso(d));
  const isFriday = (s: string) => utc(s).getUTCDay() === 5;

  const calendar = [];
  const punches = [];
  for (const [i, e] of employees.entries()) {
    for (const [n, date] of days.entries()) {
      calendar.push({ employeeId: e.id, date: utc(date), code: isFriday(date) ? "OFF" : "G" });
      if (isFriday(date)) continue;
      // A few misses and lates, spread so every report has something to show.
      if ((i * 7 + n) % 23 === 0) continue;
      const late = (i + n) % 11 === 0;
      const inMin = late ? 25 + ((i + n) % 30) : (i * 3 + n) % 14;
      const outMin = (i * 5 + n) % 40;
      const userId = e.attendanceId ?? e.employeeCode;
      punches.push({ deviceId: devices[e.officeId], deviceUserId: userId, employeeId: e.id, punchTime: dhaka(date, clock(9 * 60 + inMin)) });
      punches.push({ deviceId: devices[e.officeId], deviceUserId: userId, employeeId: e.id, punchTime: dhaka(date, clock(18 * 60 + outMin)) });
    }
  }
  await prisma.employeeCalendarDay.createMany({ data: calendar });
  await prisma.attendancePunch.createMany({ data: punches });
  log(`Attendance: ${Object.keys(devices).length} devices, ${punches.length} punches over ${days.length} days.`);

  // ── Leave & overtime ──
  const pickEmp = (i: number) => employees[i % employees.length];
  const workday = (offset: number) => {
    const d = new Date(lastMonthStart);
    d.setUTCDate(d.getUTCDate() + offset);
    while (d.getUTCDay() === 5) d.setUTCDate(d.getUTCDate() + 1);
    return d;
  };
  const leaves: { e: number; type: string; from: Date; days: number; status: string; reason: string }[] = [
    { e: 2, type: "Casual Leave", from: workday(5), days: 1, status: "Approved", reason: "Family program" },
    { e: 7, type: "Sick Leave", from: workday(12), days: 2, status: "Approved", reason: "Fever" },
    { e: 14, type: "Earned Leave", from: workday(18), days: 3, status: "Approved", reason: "Visiting home district" },
    { e: 27, type: "Casual Leave", from: utc(today), days: 1, status: "Pending", reason: "Personal work" },
    { e: 31, type: "Sick Leave", from: utc(today), days: 2, status: "Pending", reason: "Doctor's appointment" },
    { e: 20, type: "Leave Without Pay", from: workday(22), days: 1, status: "Rejected", reason: "Personal" },
  ];
  for (const l of leaves) {
    const to = new Date(l.from);
    to.setUTCDate(to.getUTCDate() + l.days - 1);
    await prisma.leaveApplication.create({
      data: { employeeId: pickEmp(l.e).id, leaveType: l.type, fromDate: l.from, toDate: to, days: l.days, reason: l.reason, status: l.status, decidedByName: l.status === "Pending" ? null : HR_NAME, decidedAt: l.status === "Pending" ? null : new Date() },
    });
  }
  const operators = employees.filter((e) => e.officeId === master.offices.factory.id && /Operator|Helper/.test(e.designation ?? ""));
  let ot = 0;
  for (const [i, e] of operators.entries()) {
    for (const offset of [3, 9, 16]) {
      const d = workday(offset + i);
      await prisma.overtimeEntry.create({
        data: { employeeId: e.id, officeId: master.offices.factory.id, date: d, minutes: 120 + (i % 3) * 30, source: "Manual", reason: "Festive season production target", status: offset === 16 && i % 2 ? "Pending" : "Approved", createdByName: "Factory Manager", decidedByName: offset === 16 && i % 2 ? null : HR_NAME, decidedAt: new Date() },
      });
      ot++;
    }
  }
  log(`Leave: ${leaves.length} applications; overtime: ${ot} entries.`);

  // ── Last month's payroll ──
  const payDate = `${today.slice(0, 7)}-05` <= today ? `${today.slice(0, 7)}-05` : today;
  const run = async (officeId: string, approve: boolean) => {
    const { id, reference } = await createPayrollBatch(hr, { officeId, month: lastMonth, salaryType: "Monthly", payrollDate: payDate, description: `Salary for ${lastMonth}` });
    if (approve) {
      let batch = await getPayrollBatch(hr, id);
      await submitPayrollBatch(hr, id, { version: batch.version });
      batch = await getPayrollBatch(hr, id);
      await decidePayrollBatch(hr, id, { decision: "approve", version: batch.version });
    }
    return reference;
  };
  const approved = await run(master.offices.head.id, true);
  const draft = await run(master.offices.factory.id, false);
  log(`Payroll ${lastMonth}: ${approved} (Head Office, approved), ${draft} (Gazipur Factory, draft).`);
}
