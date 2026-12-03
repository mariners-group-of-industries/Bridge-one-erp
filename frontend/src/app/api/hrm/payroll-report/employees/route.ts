import { payrollReportEmployees } from "@/features/hrm/reports/server/payroll-report.service";
import { apiHandler, ok } from "@/lib/api/handler";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** GET ?q[&officeId]: employees matching the search (HR only). */
export const GET = apiHandler("employees:read", async (request, _context, actor) => {
  const params = new URL(request.url).searchParams;
  const officeId = params.get("officeId") || undefined;
  return ok(await payrollReportEmployees(actor, params.get("q") ?? "", officeId && UUID.test(officeId) ? officeId : undefined));
});
