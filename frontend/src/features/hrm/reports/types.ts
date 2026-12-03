/**
 * HRM › Payroll Report: the report types (iPOS "View By" list) and the report
 * shape. Shared by the API and the page, so it holds no server code.
 */

/** Which filters a report reads. range = From/To dates, date = one day (To), none = no dates. */
export type PayrollReportPeriod = "range" | "date" | "none";

export interface PayrollReportType {
  id: string;
  label: string;
  period: PayrollReportPeriod;
  /** Printed as one document per employee (certificates, letters). */
  document?: boolean;
  /** Needs one employee (documents). */
  needsEmployee?: boolean;
}

export const PAYROLL_REPORT_TYPES = [
  { id: "EMPLOYEE", label: "Employee", period: "none" },
  { id: "DAILY_ATTENDANCE", label: "Daily Attendance", period: "range" },
  { id: "ATTENDANCE_SUMMARY", label: "Attendance Summary", period: "range" },
  { id: "LEAVE", label: "Leave", period: "range" },
  { id: "MOVEMENT", label: "Movement", period: "range" },
  { id: "OVERTIME", label: "Overtime", period: "range" },
  { id: "MONTHLY_PAYROLL", label: "Monthly Payroll", period: "range" },
  { id: "ROSTER", label: "Roster", period: "range" },
  { id: "SALARY_CERTIFICATE", label: "Salary Certificate", period: "none", document: true, needsEmployee: true },
  { id: "SALARY_TAX_CERTIFICATE", label: "Salary Tax Certificate", period: "range", document: true, needsEmployee: true },
  { id: "EARLY_IN_OUT", label: "Early In/Out", period: "range" },
  { id: "BREAK_IN_OUT", label: "Break In/Out", period: "range" },
  { id: "LEAVE_LEDGER", label: "Leave Ledger", period: "date" },
  { id: "PF_STATEMENT", label: "PF Statement", period: "range" },
  { id: "GENERATED_CALENDAR", label: "Generated Calendar", period: "range" },
  { id: "JOINING_INFORMATION", label: "Joining Information", period: "range" },
  { id: "ATTENDANCE_REGISTER", label: "Attendance Register", period: "range" },
  { id: "EMPLOYEE_BONUS", label: "Employee Bonus", period: "range" },
  { id: "APPOINTMENT_LETTER", label: "Appointment Letter", period: "none", document: true, needsEmployee: true },
  { id: "SHORT_SALARY_REPORT", label: "Short Salary Report", period: "range" },
  { id: "APPOINTMENT_LETTER_2", label: "Appointment Letter 2", period: "none", document: true, needsEmployee: true },
  { id: "COMPENSATION_INCENTIVE", label: "Compensation & Incentive", period: "range" },
  { id: "ATTENDANCE_WITH_CALENDAR", label: "Attendance Report With Calendar", period: "range" },
  { id: "ADVANCED_REPORT", label: "Advanced Report", period: "none" },
  { id: "PF_REPORT", label: "PF Report", period: "range" },
  { id: "DAILY_ATTENDANCE_REPORT", label: "Daily Attendance Report", period: "date" },
  { id: "JOB_CARD", label: "Job Card", period: "range" },
  { id: "INCREMENT_HISTORY", label: "Increment History", period: "range" },
  { id: "MONTHLY_SALARY_SHEET", label: "Monthly Salary Sheet", period: "range" },
  { id: "VISIT_REPORT", label: "Visit Report", period: "range" },
  { id: "PERIODIC_ATTENDANCE", label: "Periodic Attendance Report", period: "range" },
  { id: "BREAK_TIME_REPORT", label: "Break Time Report", period: "range" },
  { id: "EMPLOYEE_ENTRY_RECORD", label: "Employee Entry Record", period: "range" },
] as const satisfies readonly PayrollReportType[];

export type PayrollReportTypeId = (typeof PAYROLL_REPORT_TYPES)[number]["id"];
export const PAYROLL_REPORT_IDS = PAYROLL_REPORT_TYPES.map((t) => t.id) as PayrollReportTypeId[];

export type HrColumnKind = "text" | "number" | "money" | "percent";
export interface HrReportColumn {
  key: string;
  label: string;
  kind: HrColumnKind;
  noTotal?: boolean;
}
export type HrReportRow = Record<string, string | number>;

/** A printable letter or certificate for one employee. */
export interface HrDocument {
  id: string;
  title: string;
  reference: string;
  date: string;
  recipient: string[];
  subject: string;
  salutation: string;
  paragraphs: string[];
  tables: { heading: string; rows: [string, string][] }[];
  closing: string[];
}

export interface HrReportResult {
  columns: HrReportColumn[];
  rows: HrReportRow[];
  totals: Record<string, number>;
  note?: string;
  documents?: HrDocument[];
}

export interface PayrollReportQuery {
  type: PayrollReportTypeId;
  from: string;
  to: string;
  officeId?: string;
  employeeId?: string;
  department?: string;
}
