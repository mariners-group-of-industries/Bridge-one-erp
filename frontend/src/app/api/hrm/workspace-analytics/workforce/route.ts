import { apiHandler, ok } from "@/lib/api/handler";
import { requireHr } from "@/features/hrm/shared/hr-access";
import { analyticsQuery } from "@/features/hrm/workspace-analytics/server/analytics.server";
import { db } from "@/lib/prisma/client";

/** First day (YYYY-MM-01) of the month `back` months before the current one, in UTC. */
function monthStart(back: number) {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
}

export const GET = apiHandler("employees:read", async (req, _ctx, actor) => {
  requireHr(actor);
  const q = analyticsQuery(req, actor);
  const active = q.activeWhere;
  const since = monthStart(11);

  const [total, activeCount, byGender, byDept, byOffice, byType, withoutDept, withoutCalendar, offices, joinings] = await Promise.all([
    db().employee.count({ where: q.employeeWhere }),
    db().employee.count({ where: active }),
    db().employee.groupBy({ by: ["gender"], where: active, _count: { id: true } }),
    db().employee.groupBy({ by: ["department"], where: active, _count: { id: true } }),
    db().employee.groupBy({ by: ["officeId"], where: active, _count: { id: true } }),
    db().employee.groupBy({ by: ["employeeType"], where: active, _count: { id: true } }),
    db().employee.count({ where: { ...active, OR: [{ department: null }, { department: "" }] } }),
    db().employee.count({ where: { ...active, calendarDays: { none: {} } } }),
    db().office.findMany({ where: q.officeWhere, select: { id: true, name: true } }),
    db().employee.findMany({ where: { ...q.employeeWhere, joiningDate: { gte: since } }, select: { joiningDate: true } }),
  ]);

  const officeName = new Map(offices.map((o) => [o.id, o.name]));

  // Every one of the last 12 months, including months with no joinings.
  const joiningByMonth = new Map<string, number>();
  for (let back = 11; back >= 0; back--) joiningByMonth.set(monthStart(back).toISOString().slice(0, 7), 0);
  for (const e of joinings) {
    const m = e.joiningDate.toISOString().slice(0, 7);
    if (joiningByMonth.has(m)) joiningByMonth.set(m, joiningByMonth.get(m)! + 1);
  }

  // Merge null and blank departments into one "Unassigned" row.
  const deptCounts = new Map<string, number>();
  for (const r of byDept) {
    const name = r.department?.trim() || "Unassigned";
    deptCounts.set(name, (deptCounts.get(name) ?? 0) + r._count.id);
  }

  return ok({
    total,
    active: activeCount,
    inactive: total - activeCount,
    byGender: byGender.map((r) => ({ gender: r.gender?.trim() || "Not specified", count: r._count.id })),
    byDepartment: [...deptCounts.entries()].map(([department, count]) => ({ department, count })).sort((a, b) => b.count - a.count),
    byOffice: byOffice.map((r) => ({ office: officeName.get(r.officeId) ?? r.officeId, count: r._count.id })).sort((a, b) => b.count - a.count),
    byType: byType.map((r) => ({ type: r.employeeType?.trim() || "Not specified", count: r._count.id })),
    withoutDepartment: withoutDept,
    withoutCalendar,
    joiningTrend: [...joiningByMonth.entries()].map(([month, count]) => ({ month, count })),
  });
});
