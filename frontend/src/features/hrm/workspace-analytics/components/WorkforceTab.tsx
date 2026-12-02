"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AlertTriangle } from "lucide-react";
import { ErrorState, LoadingState } from "@/components/ui/section";
import { useResource } from "@/hooks/use-resource";
import { apiRequest } from "@/lib/api/client";
import { analyticsKey, analyticsUrl, type AnalyticsFilters } from "./AnalyticsFilterBar";

interface WorkforceData {
  total: number;
  active: number;
  inactive: number;
  byGender: { gender: string; count: number }[];
  byDepartment: { department: string; count: number }[];
  byOffice: { office: string; count: number }[];
  byType: { type: string; count: number }[];
  withoutDepartment: number;
  withoutCalendar: number;
  joiningTrend: { month: string; count: number }[];
}

const C = {
  active: "var(--color-success)",
  inactive: "var(--color-danger)",
  accent: "var(--color-accent-strong)",
  accentSoft: "var(--color-accent)",
  warning: "var(--color-warning)",
  grid: "var(--color-line)",
  ink: "var(--color-ink-muted)",
};

const GENDER_COLORS: Record<string, string> = {
  Male: "var(--color-accent-strong)",
  Female: "var(--color-warning)",
  Other: "var(--color-accent)",
  "Not specified": "var(--color-ink-muted)",
};

const PALETTE = [
  "var(--color-accent-strong)",
  "var(--color-success)",
  "var(--color-warning)",
  "var(--color-accent)",
  "var(--color-danger)",
  "var(--color-ink-muted)",
];

const axis = { tick: { fill: C.ink, fontSize: 11 }, axisLine: false, tickLine: false } as const;

const shortMonth = (m: string) =>
  new Date(`${m}-01T00:00:00Z`).toLocaleString("en-US", {
    month: "short",
    year: "2-digit",
    timeZone: "UTC",
  });

/** Plain number for chart tooltips (Recharts passes an untyped value). */
const employeesTip = (v: unknown): [number, string] => [Number(v), "Employees"];

export function WorkforceTab({ filters }: { filters: AnalyticsFilters }) {
  const url = analyticsUrl("workforce", filters);
  const res = useResource(analyticsKey(url, filters), () => apiRequest<WorkforceData>(url));

  if (res.error) return <ErrorState message={res.error.message} onRetry={res.reload} />;
  if (!res.data) return <LoadingState label="Loading workforce analytics…" />;

  const d = res.data;
  const genderData = d.byGender.map((g) => ({
    ...g,
    fill: GENDER_COLORS[g.gender] ?? C.accentSoft,
  }));
  const typeData = d.byType.map((t, i) => ({ ...t, fill: PALETTE[i % PALETTE.length] }));
  const deptData = d.byDepartment.slice(0, 15);
  const joiningData = d.joiningTrend.map((t) => ({ ...t, label: shortMonth(t.month) }));

  return (
    <div className="flex flex-col gap-6 p-4">
      {/* Headline KPIs */}
      <div className="grid gap-3 sm:grid-cols-3">
        <KpiCard label="Total Employees" value={d.total} />
        <KpiCard label="Active" value={d.active} tone="success" />
        <KpiCard label="Inactive / Terminated" value={d.inactive} tone={d.inactive > 0 ? "danger" : "neutral"} />
      </div>

      {/* Alerts */}
      {(d.withoutDepartment > 0 || d.withoutCalendar > 0) && (
        <div className="rounded-md border border-warning/30 bg-warning/5 p-3">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
            <div className="flex flex-col gap-1 text-sm">
              {d.withoutDepartment > 0 && (
                <p><span className="font-medium">{d.withoutDepartment}</span> active employee(s) have no department assigned.</p>
              )}
              {d.withoutCalendar > 0 && (
                <p><span className="font-medium">{d.withoutCalendar}</span> active employee(s) have no attendance calendar assigned.</p>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Gender distribution */}
        <Card title="Gender Distribution" subtitle={`${d.active} active employees`}>
          {genderData.length === 0 ? (
            <Empty text="No gender data available." />
          ) : (
            <div className="flex flex-col items-center gap-4">
              <div className="relative h-44 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={genderData} cx="50%" cy="50%" innerRadius="45%" outerRadius="70%" dataKey="count" paddingAngle={2}>
                      {genderData.map((entry, i) => <Cell key={i} fill={entry.fill} />)}
                    </Pie>
                    <Tooltip formatter={employeesTip} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="flex flex-wrap justify-center gap-3">
                {genderData.map((item) => (
                  <div key={item.gender} className="flex items-center gap-1.5">
                    <span className="size-2.5 rounded-full" style={{ background: item.fill }} />
                    <span className="text-xs text-ink-muted">
                      {item.gender}: <span className="font-medium text-ink">{item.count}</span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Card>

        {/* Employee type distribution */}
        <Card title="Employment Type" subtitle="Active employees by type">
          {typeData.length === 0 ? (
            <Empty text="No employment type data." />
          ) : (
            <div className="h-48">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={typeData} margin={{ left: 8, right: 8 }}>
                  <CartesianGrid vertical={false} stroke={C.grid} strokeDasharray="3 3" />
                  <XAxis dataKey="type" {...axis} />
                  <YAxis {...axis} allowDecimals={false} />
                  <Tooltip formatter={employeesTip} />
                  <Bar dataKey="count" name="Employees" radius={[3, 3, 0, 0]}>
                    {typeData.map((entry, i) => <Cell key={i} fill={entry.fill} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </div>

      {/* Department distribution */}
      {deptData.length > 0 && (
        <Card title="Headcount by Department" subtitle="Top departments by active employee count">
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={deptData} layout="vertical" margin={{ left: 8, right: 16 }}>
                <CartesianGrid horizontal={false} stroke={C.grid} strokeDasharray="3 3" />
                <XAxis type="number" {...axis} allowDecimals={false} />
                <YAxis type="category" dataKey="department" width={130} {...axis} />
                <Tooltip formatter={employeesTip} />
                <Bar dataKey="count" name="Employees" fill={C.accent} radius={[0, 3, 3, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      {/* Joining trend */}
      {joiningData.length > 0 && (
        <Card title="Monthly Joinings (Last 12 Months)" subtitle="New employees joined per month">
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={joiningData} margin={{ left: 8, right: 8 }}>
                <CartesianGrid vertical={false} stroke={C.grid} strokeDasharray="3 3" />
                <XAxis dataKey="label" {...axis} />
                <YAxis {...axis} allowDecimals={false} />
                <Tooltip labelFormatter={(l) => `Month: ${l}`} formatter={(v) => [Number(v), "New joinings"]} />
                <Bar dataKey="count" name="Joinings" fill={C.accentSoft} radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      {/* Office distribution */}
      {d.byOffice.length > 1 && (
        <Card title="Headcount by Office">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line">
                  <th className="pb-2 text-left font-semibold text-ink-muted">Office</th>
                  <th className="pb-2 text-right font-semibold text-ink-muted">Active Employees</th>
                  <th className="pb-2 text-right font-semibold text-ink-muted">Share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {d.byOffice.map((row) => (
                  <tr key={row.office} className="hover:bg-grid-hover">
                    <td className="py-1.5">{row.office}</td>
                    <td className="py-1.5 text-right tabular-nums font-medium">{row.count}</td>
                    <td className="py-1.5 text-right tabular-nums text-ink-muted">
                      {d.active > 0 ? `${Math.round((row.count / d.active) * 100)}%` : "N/A"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}

function KpiCard({ label, value, tone = "neutral" }: { label: string; value: number; tone?: "neutral" | "success" | "danger" }) {
  const cls = { neutral: "text-ink", success: "text-success", danger: "text-danger" }[tone];
  return (
    <div className="rounded-md border border-line bg-surface p-3 shadow-xs">
      <p className="text-xs font-medium text-ink-muted">{label}</p>
      <p className={`mt-1 text-2xl font-bold tabular-nums ${cls}`}>{value}</p>
    </div>
  );
}

function Card({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <div className="rounded-md border border-line bg-surface p-4 shadow-xs">
      <div className="mb-3">
        <h4 className="text-sm font-semibold text-ink">{title}</h4>
        {subtitle && <p className="text-xs text-ink-faint">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="py-8 text-center text-sm text-ink-faint">{text}</p>;
}
