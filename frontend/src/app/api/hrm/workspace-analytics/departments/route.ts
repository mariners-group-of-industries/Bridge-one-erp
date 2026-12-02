import { apiHandler, ok } from "@/lib/api/handler";
import { requireHr } from "@/features/hrm/shared/hr-access";
import { analyticsQuery, dayStatus } from "@/features/hrm/workspace-analytics/server/analytics.server";
import { db } from "@/lib/prisma/client";

function salaryOf(s: { salaryOption: string; grossOnly: unknown; structGross: unknown; sgGross: unknown } | null) {
  if (!s) return 0;
  return s.salaryOption === "gross" ? Number(s.grossOnly ?? 0) : Number(s.structGross ?? 0) || Number(s.sgGross ?? 0);
}

export const GET = apiHandler("employees:read", async (req, _ctx, actor) => {
  requireHr(actor);
  const q = analyticsQuery(req, actor);
  const sp = new URL(req.url).searchParams;
  const search = (sp.get("search") ?? "").trim().toLowerCase();
  const page = Math.max(1, Math.floor(Number(sp.get("page")) || 1));
  const pageSize = Math.min(100, Math.max(10, Math.floor(Number(sp.get("pageSize")) || 20)));

  const [employees, status] = await Promise.all([
    db().employee.findMany({
      where: q.activeWhere,
      select: {
        id: true,
        department: true,
        office: { select: { name: true } },
        salary: { select: { grossOnly: true, structGross: true, sgGross: true, salaryOption: true } },
      },
    }),
    dayStatus(q),
  ]);

  type Bucket = { department: string; offices: Set<string>; total: number; present: number; onLeave: number; onMovement: number; absent: number; totalSalary: number };
  const byDept = new Map<string, Bucket>();
  for (const e of employees) {
    const department = e.department?.trim() || "Unassigned";
    let b = byDept.get(department);
    if (!b) byDept.set(department, (b = { department, offices: new Set(), total: 0, present: 0, onLeave: 0, onMovement: 0, absent: 0, totalSalary: 0 }));
    b.offices.add(e.office.name);
    b.total += 1;
    b.totalSalary += salaryOf(e.salary);
    if (status.present.has(e.id)) b.present += 1;
    else if (status.onLeave.has(e.id)) b.onLeave += 1;
    else if (status.onMovement.has(e.id)) b.onMovement += 1;
    else b.absent += 1;
  }

  const all = [...byDept.values()]
    .filter((d) => !search || d.department.toLowerCase().includes(search))
    .sort((a, b) => a.department.localeCompare(b.department));

  const toRow = (d: Bucket) => ({
    department: d.department,
    offices: [...d.offices].sort().join(", "),
    total: d.total,
    present: d.present,
    onLeave: d.onLeave,
    onMovement: d.onMovement,
    absent: d.absent,
    attendanceRate: d.total > 0 ? Math.round((d.present / d.total) * 100) : null,
    totalSalary: d.totalSalary,
    avgSalary: d.total > 0 ? d.totalSalary / d.total : 0,
  });

  // Totals cover every matching department, not just the current page.
  const totals = all.reduce(
    (t, d) => ({ total: t.total + d.total, present: t.present + d.present, onLeave: t.onLeave + d.onLeave, onMovement: t.onMovement + d.onMovement, absent: t.absent + d.absent, totalSalary: t.totalSalary + d.totalSalary }),
    { total: 0, present: 0, onLeave: 0, onMovement: 0, absent: 0, totalSalary: 0 },
  );

  return ok({
    rows: all.slice((page - 1) * pageSize, page * pageSize).map(toRow),
    totals: { ...totals, attendanceRate: totals.total > 0 ? Math.round((totals.present / totals.total) * 100) : null, avgSalary: totals.total > 0 ? totals.totalSalary / totals.total : 0 },
    total: all.length,
    page,
    pageSize,
    fromDate: q.fromDate,
    toDate: q.toDate,
    days: q.days,
  });
});
