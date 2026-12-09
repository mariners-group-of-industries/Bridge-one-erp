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
import { ErrorState, LoadingState } from "@/components/ui/section";
import { useResource } from "@/hooks/use-resource";
import { apiRequest } from "@/lib/api/client";
import { analyticsKey, analyticsUrl, type AnalyticsFilters } from "./AnalyticsFilterBar";

interface AttendanceData {
  distribution: {
    present: number;
    onLeave: number;
    onMovement: number;
    absent: number;
    total: number;
  };
  byDepartment: { department: string; total: number }[];
  byOffice: { officeId: string; office: string; total: number }[];
  fromDate: string;
  toDate: string;
  days: number;
}

const C = {
  present: "var(--color-success)",
  leave: "var(--color-warning)",
  movement: "var(--color-accent)",
  absent: "var(--color-danger)",
  grid: "var(--color-line)",
  ink: "var(--color-ink-muted)",
};

const axis = {
  tick: { fill: C.ink, fontSize: 11 },
  axisLine: false,
  tickLine: false,
} as const;

export function AttendanceAnalyticsTab({ filters }: { filters: AnalyticsFilters }) {
  const url = analyticsUrl("attendance", filters);
  const res = useResource(analyticsKey(url, filters), () => apiRequest<AttendanceData>(url));

  if (res.error) return <ErrorState message={res.error.message} onRetry={res.reload} />;
  if (!res.data) return <LoadingState label="Loading attendance analytics…" />;

  const d = res.data;
  const { present, onLeave, onMovement, absent, total } = d.distribution;

  const pieData = [
    { name: "Present", value: present, fill: C.present },
    { name: "On Leave", value: onLeave, fill: C.leave },
    { name: "On Movement", value: onMovement, fill: C.movement },
    { name: "Absent", value: absent, fill: C.absent },
  ].filter((item) => item.value > 0);

  const deptData = d.byDepartment
    .slice(0, 15)
    .map((r) => ({ name: truncate(r.department, 20), total: r.total }));

  return (
    <div className="flex flex-col gap-6 p-4">
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Distribution donut */}
        <Card
          title="Attendance Distribution"
          subtitle={total > 0 ? `${total} active employees${d.days > 1 ? ` · ${d.days} days — present = punched at least once` : ""}` : undefined}
        >
          {pieData.length === 0 ? (
            <Empty text="No attendance data for this range." />
          ) : (
            <div className="flex flex-col items-center gap-4">
              <div className="relative h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={pieData}
                      cx="50%"
                      cy="50%"
                      innerRadius="55%"
                      outerRadius="80%"
                      dataKey="value"
                      paddingAngle={2}
                    >
                      {pieData.map((entry, i) => (
                        <Cell key={i} fill={entry.fill} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(value, name) => [
                        `${Number(value)} (${total > 0 ? Math.round((Number(value) / total) * 100) : 0}%)`,
                        String(name),
                      ]}
                    />
                  </PieChart>
                </ResponsiveContainer>
                {/* Centre label */}
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-2xl font-bold text-ink">{total}</span>
                  <span className="text-xs text-ink-muted">employees</span>
                </div>
              </div>
              <div className="flex flex-wrap justify-center gap-3">
                {pieData.map((item) => (
                  <div key={item.name} className="flex items-center gap-1.5">
                    <span className="size-2.5 rounded-full" style={{ background: item.fill }} />
                    <span className="text-xs text-ink-muted">
                      {item.name}:{" "}
                      <span className="font-medium text-ink">
                        {item.value} ({total > 0 ? Math.round((item.value / total) * 100) : 0}%)
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Card>

        {/* Summary table */}
        <Card title="Attendance Summary">
          <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line">
                <th className="pb-2 text-left font-semibold text-ink-muted">Status</th>
                <th className="pb-2 text-right font-semibold text-ink-muted">Employees</th>
                <th className="pb-2 text-right font-semibold text-ink-muted">Share</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {[
                { label: "Present", value: present, color: C.present },
                { label: "On Leave (Approved)", value: onLeave, color: C.leave },
                { label: "On Movement (Approved)", value: onMovement, color: C.movement },
                { label: "Absent", value: absent, color: C.absent },
              ].map((row) => (
                <tr key={row.label} className="hover:bg-grid-hover">
                  <td className="py-2">
                    <div className="flex items-center gap-2">
                      <span className="size-2 rounded-full" style={{ background: row.color }} />
                      {row.label}
                    </div>
                  </td>
                  <td className="py-2 text-right font-medium tabular-nums">{row.value}</td>
                  <td className="py-2 text-right text-ink-muted tabular-nums">
                    {total > 0 ? `${Math.round((row.value / total) * 100)}%` : "N/A"}
                  </td>
                </tr>
              ))}
              <tr className="font-semibold">
                <td className="py-2">Total Active</td>
                <td className="py-2 text-right tabular-nums">{total}</td>
                <td className="py-2 text-right">100%</td>
              </tr>
            </tbody>
          </table>
          </div>
        </Card>
      </div>

      {/* Department breakdown */}
      {deptData.length > 0 && (
        <Card title="Employees by Department" subtitle="Active headcount per department">
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={deptData} layout="vertical" margin={{ left: 8, right: 16 }}>
                <CartesianGrid horizontal={false} stroke={C.grid} strokeDasharray="3 3" />
                <XAxis type="number" {...axis} />
                <YAxis type="category" dataKey="name" width={120} {...axis} />
                <Tooltip />
                <Bar dataKey="total" name="Employees" fill="var(--color-accent-strong)" radius={[0, 3, 3, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      {/* Office breakdown */}
      {d.byOffice.length > 1 && (
        <Card title="Employees by Office">
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={d.byOffice.slice(0, 10)} margin={{ left: 8, right: 16 }}>
                <CartesianGrid vertical={false} stroke={C.grid} strokeDasharray="3 3" />
                <XAxis dataKey="office" {...axis} />
                <YAxis {...axis} />
                <Tooltip />
                <Bar dataKey="total" name="Employees" fill="var(--color-accent)" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}
    </div>
  );
}

function truncate(text: string, len: number) {
  return text.length > len ? `${text.slice(0, len)}…` : text;
}

function Card({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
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
