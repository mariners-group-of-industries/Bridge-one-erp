import { apiHandler, ok } from "@/lib/api/handler";
import { requireHr } from "@/features/hrm/shared/hr-access";
import { analyticsQuery, dayStatus } from "@/features/hrm/workspace-analytics/server/analytics.server";
import { db } from "@/lib/prisma/client";

export const GET = apiHandler("employees:read", async (req, _ctx, actor) => {
  requireHr(actor);
  const q = analyticsQuery(req, actor);

  const [employees, status] = await Promise.all([
    db().employee.findMany({
      where: q.activeWhere,
      select: { id: true, department: true, officeId: true, office: { select: { name: true } } },
    }),
    dayStatus(q),
  ]);

  type Bucket = { total: number; present: number; onLeave: number; onMovement: number; absent: number };
  const empty = (): Bucket => ({ total: 0, present: 0, onLeave: 0, onMovement: 0, absent: 0 });
  const tally = (bucket: Bucket, id: string) => {
    bucket.total += 1;
    if (status.present.has(id)) bucket.present += 1;
    else if (status.onLeave.has(id)) bucket.onLeave += 1;
    else if (status.onMovement.has(id)) bucket.onMovement += 1;
    else bucket.absent += 1;
  };

  const overall = empty();
  const byDept = new Map<string, Bucket>();
  const byOffice = new Map<string, Bucket & { office: string }>();
  for (const e of employees) {
    tally(overall, e.id);
    const dept = e.department?.trim() || "Unassigned";
    if (!byDept.has(dept)) byDept.set(dept, empty());
    tally(byDept.get(dept)!, e.id);
    if (!byOffice.has(e.officeId)) byOffice.set(e.officeId, { ...empty(), office: e.office.name });
    tally(byOffice.get(e.officeId)!, e.id);
  }

  return ok({
    distribution: { present: overall.present, onLeave: overall.onLeave, onMovement: overall.onMovement, absent: overall.absent, total: overall.total },
    byDepartment: [...byDept.entries()].map(([department, b]) => ({ department, ...b })).sort((a, b) => b.total - a.total),
    byOffice: [...byOffice.entries()].map(([officeId, b]) => ({ officeId, ...b })).sort((a, b) => b.total - a.total),
    fromDate: q.fromDate,
    toDate: q.toDate,
    days: q.days,
  });
});
