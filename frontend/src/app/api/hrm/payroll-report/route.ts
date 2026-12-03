import { PAYROLL_REPORT_IDS, PAYROLL_REPORT_TYPES, type PayrollReportTypeId } from "@/features/hrm/reports/types";
import { runPayrollReport } from "@/features/hrm/reports/server/payroll-report.service";
import { apiHandler, ok } from "@/lib/api/handler";
import { badRequest } from "@/lib/api/errors";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** GET ?type&from&to[&officeId][&employeeId][&department]: one Payroll Report (HR only). */
export const GET = apiHandler("employees:read", async (request, _context, actor) => {
  const q = new URL(request.url).searchParams;
  const type = q.get("type") ?? "";
  if (!(PAYROLL_REPORT_IDS as string[]).includes(type)) throw badRequest("Choose a report.");
  const info = PAYROLL_REPORT_TYPES.find((t) => t.id === type)!;
  const today = new Date().toISOString().slice(0, 10);
  const from = q.get("from") || today;
  const to = q.get("to") || today;
  if (!DATE.test(from) || !DATE.test(to) || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to)) || from > to) throw badRequest("Choose a valid date range.");
  if (Date.parse(to) - Date.parse(from) > 366 * 86400000) throw badRequest("Choose a period of at most one year.");
  const officeId = q.get("officeId") || undefined;
  const employeeId = q.get("employeeId") || undefined;
  if ((officeId && !UUID.test(officeId)) || (employeeId && !UUID.test(employeeId))) throw badRequest("Invalid filter.");
  if ("needsEmployee" in info && info.needsEmployee && !employeeId) throw badRequest("Select an employee for this document.");
  const department = (q.get("department") || "").slice(0, 100) || undefined;
  return ok(await runPayrollReport(actor, { type: type as PayrollReportTypeId, from, to, officeId, employeeId, department }));
});
