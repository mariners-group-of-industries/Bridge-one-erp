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

interface LeaveData {
  leave: { approved: number; pending: number; rejected: number };
  movement: { approved: number; pending: number; rejected: number };
  byType: { type: string; count: number }[];
  fromDate: string;
  toDate: string;
}

const C = {
  approved: "var(--color-success)",
  pending: "var(--color-warning)",
  rejected: "var(--color-danger)",
  movement: "var(--color-accent-strong)",
  grid: "var(--color-line)",
  ink: "var(--color-ink-muted)",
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

export function LeaveMovementTab({ filters }: { filters: AnalyticsFilters }) {
  const url = analyticsUrl("leave", filters);
  const res = useResource(analyticsKey(url, filters), () => apiRequest<LeaveData>(url));

  if (res.error) return <ErrorState message={res.error.message} onRetry={res.reload} />;
  if (!res.data) return <LoadingState label="Loading leave & movement…" />;

  const d = res.data;
  const leaveTotal = d.leave.approved + d.leave.pending + d.leave.rejected;
  const leaveStatusData = [
    { name: "Approved", value: d.leave.approved, fill: C.approved },
    { name: "Pending", value: d.leave.pending, fill: C.pending },
    { name: "Rejected", value: d.leave.rejected, fill: C.rejected },
  ].filter((x) => x.value > 0);

  const movementTotal = d.movement.approved + d.movement.pending + d.movement.rejected;
  const typeData = [...d.byType]
    .sort((a, b) => b.count - a.count)
    .slice(0, 10)
    .map((t, i) => ({ ...t, fill: PALETTE[i % PALETTE.length] }));

  return (
    <div className="flex flex-col gap-6 p-4">
      {/* Summary cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <StatCard label="Approved Leave" value={d.leave.approved} tone="success" />
        <StatCard label="Pending Leave" value={d.leave.pending} tone="warning" note="Awaiting HR approval" />
        <StatCard label="Rejected Leave" value={d.leave.rejected} tone="danger" />
        <StatCard label="Approved Movement" value={d.movement.approved} tone="success" />
        <StatCard label="Pending Movement" value={d.movement.pending} tone="warning" note="Awaiting approval" />
        <StatCard label="Rejected Movement" value={d.movement.rejected} tone="danger" />
      </div>
      <p className="-mt-3 text-xs text-ink-faint">Approved and rejected counts are applications overlapping the selected range; pending counts include every open request.</p>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Leave status donut */}
        <Card title="Leave Status Distribution" subtitle={`${leaveTotal} total applications`}>
          {leaveStatusData.length === 0 ? (
            <Empty text="No leave applications for this range." />
          ) : (
            <div className="flex flex-col items-center gap-4">
              <div className="relative h-48 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={leaveStatusData}
                      cx="50%"
                      cy="50%"
                      innerRadius="50%"
                      outerRadius="75%"
                      dataKey="value"
                      paddingAngle={2}
                    >
                      {leaveStatusData.map((entry, i) => (
                        <Cell key={i} fill={entry.fill} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(v, n) => [
                        `${Number(v)} (${leaveTotal > 0 ? Math.round((Number(v) / leaveTotal) * 100) : 0}%)`,
                        String(n),
                      ]}
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-2xl font-bold text-ink">{leaveTotal}</span>
                  <span className="text-xs text-ink-muted">total</span>
                </div>
              </div>
              <Legend data={leaveStatusData} total={leaveTotal} />
            </div>
          )}
        </Card>

        {/* Leave by type */}
        <Card title="Leave by Type" subtitle="Approved applications in selected range">
          {typeData.length === 0 ? (
            <Empty text="No approved leave by type." />
          ) : (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={typeData} layout="vertical" margin={{ left: 4, right: 16 }}>
                  <CartesianGrid horizontal={false} stroke={C.grid} strokeDasharray="3 3" />
                  <XAxis type="number" {...axis} allowDecimals={false} />
                  <YAxis type="category" dataKey="type" width={110} {...axis} />
                  <Tooltip formatter={(v) => [Number(v), "Applications"]} />
                  <Bar dataKey="count" name="Applications" radius={[0, 3, 3, 0]}>
                    {typeData.map((entry, i) => (
                      <Cell key={i} fill={entry.fill} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </div>

      {/* Details table */}
      <Card title="Leave & Movement Summary Table">
        <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line">
              <th className="pb-2 text-left font-semibold text-ink-muted">Category</th>
              <th className="pb-2 text-right font-semibold text-ink-muted">Approved</th>
              <th className="pb-2 text-right font-semibold text-ink-muted">Pending</th>
              <th className="pb-2 text-right font-semibold text-ink-muted">Rejected</th>
              <th className="pb-2 text-right font-semibold text-ink-muted">Total</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            <tr className="hover:bg-grid-hover">
              <td className="py-2 font-medium">Leave</td>
              <td className="py-2 text-right tabular-nums text-success">{d.leave.approved}</td>
              <td className="py-2 text-right tabular-nums text-warning">{d.leave.pending}</td>
              <td className="py-2 text-right tabular-nums text-danger">{d.leave.rejected}</td>
              <td className="py-2 text-right tabular-nums font-semibold">{leaveTotal}</td>
            </tr>
            <tr className="hover:bg-grid-hover">
              <td className="py-2 font-medium">Movement</td>
              <td className="py-2 text-right tabular-nums text-success">{d.movement.approved}</td>
              <td className="py-2 text-right tabular-nums text-warning">{d.movement.pending}</td>
              <td className="py-2 text-right tabular-nums text-danger">{d.movement.rejected}</td>
              <td className="py-2 text-right tabular-nums font-semibold">{movementTotal}</td>
            </tr>
          </tbody>
        </table>
        </div>
      </Card>
    </div>
  );
}

// ─── Shared sub-components ────────────────────────────────────────────────────

function StatCard({
  label,
  value,
  tone,
  note,
}: {
  label: string;
  value: number;
  tone: "success" | "warning" | "danger" | "neutral";
  note?: string;
}) {
  const cls = {
    success: "text-success",
    warning: "text-warning",
    danger: "text-danger",
    neutral: "text-ink",
  }[tone];

  return (
    <div className="rounded-md border border-line bg-surface p-3 shadow-xs">
      <p className="text-xs font-medium text-ink-muted">{label}</p>
      <p className={`mt-1 text-2xl font-bold tabular-nums ${cls}`}>{value}</p>
      {note && <p className="text-xs text-ink-faint">{note}</p>}
    </div>
  );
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

function Legend({
  data,
  total,
}: {
  data: { name: string; value: number; fill: string }[];
  total: number;
}) {
  return (
    <div className="flex flex-wrap justify-center gap-3">
      {data.map((item) => (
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
  );
}
