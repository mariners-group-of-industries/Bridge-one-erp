import { apiHandler, ok } from "@/lib/api/handler";
import { requireHr } from "@/features/hrm/shared/hr-access";
import { analyticsQuery } from "@/features/hrm/workspace-analytics/server/analytics.server";
import { db } from "@/lib/prisma/client";

export const GET = apiHandler("employees:read", async (req, _ctx, actor) => {
  requireHr(actor);
  const q = analyticsQuery(req, actor);
  const inRange = { fromDate: { lte: q.dateTo }, toDate: { gte: q.dateFrom }, employee: q.employeeWhere };
  // Pending requests are open work, so they are counted regardless of the date range.
  const open = { status: "Pending", employee: q.employeeWhere };

  const [approvedLeave, pendingLeave, rejectedLeave, approvedMovement, pendingMovement, rejectedMovement, leaveByType] = await Promise.all([
    db().leaveApplication.count({ where: { ...inRange, status: "Approved" } }),
    db().leaveApplication.count({ where: open }),
    db().leaveApplication.count({ where: { ...inRange, status: "Rejected" } }),
    db().movementApplication.count({ where: { ...inRange, status: "Approved" } }),
    db().movementApplication.count({ where: open }),
    db().movementApplication.count({ where: { ...inRange, status: "Rejected" } }),
    db().leaveApplication.groupBy({ by: ["leaveType"], where: { ...inRange, status: "Approved" }, _count: { id: true } }),
  ]);

  return ok({
    leave: { approved: approvedLeave, pending: pendingLeave, rejected: rejectedLeave },
    movement: { approved: approvedMovement, pending: pendingMovement, rejected: rejectedMovement },
    byType: leaveByType.map((r) => ({ type: r.leaveType || "Unknown", count: r._count.id })).sort((a, b) => b.count - a.count),
    fromDate: q.fromDate,
    toDate: q.toDate,
  });
});
