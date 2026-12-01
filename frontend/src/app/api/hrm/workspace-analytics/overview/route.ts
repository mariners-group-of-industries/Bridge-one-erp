import { apiHandler, ok } from "@/lib/api/handler";
import { requireHr } from "@/features/hrm/shared/hr-access";
import { analyticsQuery, dayStatus, payrollSummary } from "@/features/hrm/workspace-analytics/server/analytics.server";
import { db } from "@/lib/prisma/client";

export const GET = apiHandler("employees:read", async (req, _ctx, actor) => {
  requireHr(actor);
  const q = analyticsQuery(req, actor);

  const [totalEmployees, activeEmployees, withoutCalendar, pendingLeave, pendingMovement, pendingAttendanceCorrections, status, payroll] = await Promise.all([
    db().employee.count({ where: q.employeeWhere }),
    db().employee.count({ where: q.activeWhere }),
    db().employee.count({ where: { ...q.activeWhere, calendarDays: { none: {} } } }),
    db().leaveApplication.count({ where: { status: "Pending", employee: q.employeeWhere } }),
    db().movementApplication.count({ where: { status: "Pending", employee: q.employeeWhere } }),
    db().attendanceAdjustment.count({ where: { status: "Pending", employee: q.employeeWhere } }),
    dayStatus(q),
    payrollSummary(q, q.toDate.slice(0, 7), 1),
  ]);

  const present = status.present.size;
  const onLeave = status.onLeave.size;
  const onMovement = status.onMovement.size;
  const latest = payroll.latest;

  return ok({
    totalEmployees,
    activeEmployees,
    calendarAssigned: activeEmployees - withoutCalendar,
    presentEmployees: present,
    onLeave,
    onMovement,
    absent: Math.max(0, activeEmployees - present - onLeave - onMovement),
    pendingLeave,
    pendingMovement,
    pendingAttendanceCorrections,
    attendanceRate: activeEmployees > 0 ? Math.round((present / activeEmployees) * 100) : null,
    totalMonthlySalary: latest && latest.gross > 0 ? latest.gross : null,
    averageSalary: latest && latest.employees > 0 ? latest.gross / latest.employees : null,
    payrollMonth: payroll.month,
    fromDate: q.fromDate,
    toDate: q.toDate,
    days: q.days,
  });
});
