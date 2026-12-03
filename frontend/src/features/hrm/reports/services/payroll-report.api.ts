import { apiRequest } from "@/lib/api/client";
import type { HrOptions } from "@/features/hrm/shared/hr-access";
import type { HrReportResult, PayrollReportQuery } from "../types";

export interface PayrollReportOptions extends HrOptions {
  departments: string[];
}
export interface PayrollReportEmployee {
  id: string;
  code: string;
  name: string;
  designation: string;
  active: boolean;
}

const query = (q: object) =>
  new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== "") as [string, string][]).toString();

export const payrollReportApi = {
  options: () => apiRequest<PayrollReportOptions>("/api/hrm/payroll-report/options"),
  employees: (q: string, officeId?: string) => apiRequest<PayrollReportEmployee[]>(`/api/hrm/payroll-report/employees?${query({ q, officeId })}`),
  run: (q: PayrollReportQuery) => apiRequest<HrReportResult>(`/api/hrm/payroll-report?${query(q)}`),
};
