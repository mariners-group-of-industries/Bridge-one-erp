import { hrOptions } from "@/features/hrm/shared/hr-access";
import { payrollReportDepartments } from "@/features/hrm/reports/server/payroll-report.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** GET: offices and departments for the Payroll Report filters (HR only). */
export const GET = apiHandler("employees:read", async (_request, _context, actor) => {
  const [options, departments] = await Promise.all([hrOptions(actor), payrollReportDepartments(actor)]);
  return ok({ ...options, departments });
});
