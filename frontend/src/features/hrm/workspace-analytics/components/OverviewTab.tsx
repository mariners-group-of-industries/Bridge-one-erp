"use client";

import {
  AlertTriangle,
  CalendarCheck,
  CalendarClock,
  CheckCircle2,
  CircleDot,
  Clock,
  Gauge,
  Route,
  Users,
  UserCheck,
  UserMinus,
  UserX,
  Wallet,
} from "lucide-react";
import type { ReactNode } from "react";
import { ErrorState, LoadingState } from "@/components/ui/section";
import { useResource } from "@/hooks/use-resource";
import { apiRequest } from "@/lib/api/client";
import { analyticsKey, analyticsUrl, type AnalyticsFilters } from "./AnalyticsFilterBar";

interface OverviewData {
  totalEmployees: number;
  activeEmployees: number;
  calendarAssigned: number;
  presentEmployees: number;
  onLeave: number;
  onMovement: number;
  absent: number;
  pendingLeave: number;
  pendingMovement: number;
  pendingAttendanceCorrections: number;
  attendanceRate: number | null;
  totalMonthlySalary: number | null;
  averageSalary: number | null;
  payrollMonth: string | null;
  fromDate: string;
  toDate: string;
  days: number;
}

const money = (v: number) => v.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
const share = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}% of active` : undefined);
const monthLabel = (m: string | null) =>
  m ? new Date(`${m}-01T00:00:00Z`).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) : null;

export function OverviewTab({ filters }: { filters: AnalyticsFilters }) {
  const url = analyticsUrl("overview", filters);
  const res = useResource(analyticsKey(url, filters), () => apiRequest<OverviewData>(url));

  if (res.error) return <ErrorState message={res.error.message} onRetry={res.reload} />;
  if (!res.data) return <LoadingState label="Loading overview…" />;

  const d = res.data;
  const inactive = d.totalEmployees - d.activeEmployees;
  const noCalendar = d.activeEmployees - d.calendarAssigned;
  const multiDay = d.days > 1;
  // Each employee counts once, in the first bucket that applies: punched, leave, movement, else absent.
  const rangeNote = multiDay ? ` at any time in the ${d.days}-day range` : "";

  return (
    <div className="flex flex-col gap-5 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-ink-faint">
          Showing data for <span className="font-medium text-ink">{d.fromDate}</span>
          {multiDay && (
            <>
              {" "}→ <span className="font-medium text-ink">{d.toDate}</span> ({d.days} days)
            </>
          )}
        </p>
        {d.payrollMonth && (
          <p className="text-xs text-ink-faint">
            Payroll: <span className="font-medium text-ink">{monthLabel(d.payrollMonth)}</span>
          </p>
        )}
      </div>

      <Section title="Workforce">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <KpiCard icon={<Users />} label="Total Employees" value={d.totalEmployees} tooltip="All employee records matching the filters, active or not." />
          <KpiCard icon={<UserCheck />} label="Active Employees" value={d.activeEmployees} sub={inactive > 0 ? `${inactive} inactive` : undefined} tone="success" tooltip="Currently employed and active." />
          <KpiCard icon={<UserX />} label="Inactive / Terminated" value={inactive} tone={inactive > 0 ? "warning" : "neutral"} tooltip="Employees who are inactive or have left." />
          <KpiCard
            icon={<CalendarCheck />}
            label="Calendar Assigned"
            value={d.calendarAssigned}
            sub={noCalendar > 0 ? `${noCalendar} without a calendar` : share(d.calendarAssigned, d.activeEmployees)}
            tone={noCalendar > 0 ? "warning" : "success"}
            tooltip="Active employees who have at least one day assigned in Calendar Assign."
          />
        </div>
      </Section>

      <Section title={multiDay ? `Attendance (${d.days}-day range)` : "Attendance"}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <KpiCard icon={<CheckCircle2 />} label={multiDay ? "Present (any day)" : "Present"} value={d.presentEmployees} sub={share(d.presentEmployees, d.activeEmployees)} tone="success" tooltip={`Active employees with at least one punch${rangeNote}.`} />
          <KpiCard icon={<CalendarClock />} label="On Leave" value={d.onLeave} sub={share(d.onLeave, d.activeEmployees)} tone="warning" tooltip={`Active employees with approved leave${rangeNote} and no punch.`} />
          <KpiCard icon={<CircleDot />} label="On Movement" value={d.onMovement} sub={share(d.onMovement, d.activeEmployees)} tone="warning" tooltip={`Active employees with approved movement${rangeNote}, no punch and no leave.`} />
          <KpiCard icon={<UserMinus />} label={multiDay ? "Absent (every day)" : "Absent"} value={d.absent} sub={share(d.absent, d.activeEmployees)} tone={d.absent > 0 ? "danger" : "success"} tooltip={`Active employees with no punch, leave or movement${rangeNote}.`} />
        </div>
      </Section>

      <Section title="Performance & Pending Actions">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <KpiCard
            icon={<Gauge />}
            label="Attendance Rate"
            value={d.attendanceRate !== null ? `${d.attendanceRate}%` : "N/A"}
            tone={d.attendanceRate === null ? "neutral" : d.attendanceRate >= 90 ? "success" : d.attendanceRate >= 75 ? "warning" : "danger"}
            tooltip={`Present ÷ active employees × 100${multiDay ? " — over a range this is the share who came in at least once, not an average daily rate" : ""}.`}
          />
          <KpiCard icon={<AlertTriangle />} label="Pending Leave" value={d.pendingLeave} tone={d.pendingLeave > 0 ? "warning" : "success"} tooltip="Leave applications awaiting approval (any date)." />
          <KpiCard icon={<Route />} label="Pending Movement" value={d.pendingMovement} tone={d.pendingMovement > 0 ? "warning" : "success"} tooltip="Movement applications awaiting approval (any date)." />
          <KpiCard icon={<Clock />} label="Pending Corrections" value={d.pendingAttendanceCorrections} tone={d.pendingAttendanceCorrections > 0 ? "warning" : "success"} tooltip="Attendance adjustment requests awaiting HR decision." />
          <KpiCard
            icon={<Wallet />}
            label="Monthly Gross Salary"
            value={d.totalMonthlySalary !== null ? `৳${money(d.totalMonthlySalary)}` : "N/A"}
            sub={d.averageSalary !== null ? `Avg ৳${money(d.averageSalary)} per paid employee` : undefined}
            tooltip={d.payrollMonth ? `Gross salary from the ${monthLabel(d.payrollMonth)} payroll run.` : "No payroll has been processed up to this month."}
          />
        </div>
      </Section>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">{title}</h3>
      {children}
    </section>
  );
}

type Tone = "neutral" | "success" | "warning" | "danger";

const TONE_ICON: Record<Tone, string> = { neutral: "text-ink-muted", success: "text-success", warning: "text-warning", danger: "text-danger" };
const TONE_VALUE: Record<Tone, string> = { neutral: "text-ink", success: "text-success", warning: "text-warning", danger: "text-danger" };

function KpiCard({ icon, label, value, sub, tone = "neutral", tooltip }: { icon: ReactNode; label: string; value: string | number; sub?: string; tone?: Tone; tooltip?: string }) {
  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-line bg-surface p-3 shadow-xs transition-shadow hover:shadow-sm" title={tooltip}>
      <div className={`flex items-center gap-1.5 [&_svg]:size-4 ${TONE_ICON[tone]}`}>
        {icon}
        <span className="text-xs font-medium text-ink-muted">{label}</span>
      </div>
      <span className={`text-2xl font-semibold tabular-nums ${TONE_VALUE[tone]}`}>{value}</span>
      {sub && <span className="text-xs text-ink-faint">{sub}</span>}
    </div>
  );
}
