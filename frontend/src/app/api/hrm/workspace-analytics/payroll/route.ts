import { apiHandler, ok } from "@/lib/api/handler";
import { requireHr } from "@/features/hrm/shared/hr-access";
import { analyticsQuery, payrollSummary } from "@/features/hrm/workspace-analytics/server/analytics.server";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export const GET = apiHandler("employees:read", async (req, _ctx, actor) => {
  requireHr(actor);
  const q = analyticsQuery(req, actor);
  const requested = new URL(req.url).searchParams.get("month");
  const month = requested && MONTH.test(requested) ? requested : q.toDate.slice(0, 7);

  const payroll = await payrollSummary(q, month, 6);
  const latest = payroll.latest;

  return ok({
    month: payroll.month,
    totalGross: latest?.gross ?? 0,
    totalNet: latest?.net ?? 0,
    totalDeductions: latest?.deductions ?? 0,
    totalEmployees: latest?.employees ?? 0,
    averageGross: latest && latest.employees > 0 ? latest.gross / latest.employees : null,
    byOffice: payroll.byOffice,
    trend: payroll.trend,
  });
});
