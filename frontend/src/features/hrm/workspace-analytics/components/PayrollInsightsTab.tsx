"use client";

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ErrorState, LoadingState } from "@/components/ui/section";
import { useResource } from "@/hooks/use-resource";
import { apiRequest } from "@/lib/api/client";
import { analyticsKey, analyticsUrl, type AnalyticsFilters } from "./AnalyticsFilterBar";

interface PayrollData {
  month: string | null;
  totalGross: number;
  totalNet: number;
  totalDeductions: number;
  totalEmployees: number;
  averageGross: number | null;
  byOffice: { officeId: string; office: string; businessUnit: string; gross: number; net: number; employees: number }[];
  trend: { month: string; gross: number; net: number; deductions: number; employees: number }[];
}

const C = {
  gross: "var(--color-accent-strong)",
  net: "var(--color-success)",
  deduction: "var(--color-danger)",
  grid: "var(--color-line)",
  ink: "var(--color-ink-muted)",
};

const axis = { tick: { fill: C.ink, fontSize: 11 }, axisLine: false, tickLine: false } as const;

const money = (v: number) =>
  v > 0 ? v.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 0 }) : "—";
const moneyK = (v: number) => {
  if (v >= 10_00_000) return `৳${(v / 10_00_000).toFixed(1)}M`;
  if (v >= 1000) return `৳${(v / 1000).toFixed(0)}K`;
  return `৳${v.toFixed(0)}`;
};

const shortMonth = (m: string) =>
  new Date(`${m}-01T00:00:00Z`).toLocaleString("en-US", {
    month: "short",
    year: "2-digit",
    timeZone: "UTC",
  });
const longMonth = (m: string | null) =>
  m
    ? new Date(`${m}-01T00:00:00Z`).toLocaleString("en-US", {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      })
    : "N/A";

const tipMoney = (v: unknown) => `৳${money(Number(v))}`;

export function PayrollInsightsTab({ filters }: { filters: AnalyticsFilters }) {
  // Latest processed payroll on or before the month the range ends in.
  const url = analyticsUrl("payroll", filters, { month: filters.toDate.slice(0, 7) });
  const res = useResource(analyticsKey(url, filters), () => apiRequest<PayrollData>(url));

  if (res.error) return <ErrorState message={res.error.message} onRetry={res.reload} />;
  if (!res.data) return <LoadingState label="Loading payroll insights…" />;

  const d = res.data;
  const trendData = d.trend.map((t) => ({ ...t, label: shortMonth(t.month) }));

  return (
    <div className="flex flex-col gap-6 p-4">
      {/* Period label */}
      <p className="text-xs text-ink-faint">
        Payroll data for{" "}
        <span className="font-medium text-ink">{longMonth(d.month)}</span>
        {!d.month && " — no payroll runs found for the selected filters."}
      </p>

      {/* KPI cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <PayKpi
          label="Total Gross Salary"
          value={d.totalGross > 0 ? `৳${money(d.totalGross)}` : "N/A"}
          sub={`${d.totalEmployees} employees`}
          tone="neutral"
        />
        <PayKpi
          label="Total Net Salary"
          value={d.totalNet > 0 ? `৳${money(d.totalNet)}` : "N/A"}
          tone="success"
        />
        <PayKpi
          label="Total Deductions"
          value={d.totalDeductions > 0 ? `৳${money(d.totalDeductions)}` : "N/A"}
          tone={d.totalDeductions > 0 ? "danger" : "neutral"}
        />
        <PayKpi
          label="Average Gross"
          value={d.averageGross !== null ? `৳${money(d.averageGross)}` : "N/A"}
          tone="neutral"
        />
      </div>

      {/* Monthly trend */}
      {trendData.length > 0 && (
        <Card title="Monthly Payroll Trend" subtitle={`Last ${trendData.length} processed month${trendData.length === 1 ? "" : "s"} — gross vs net`}>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trendData} margin={{ left: 8, right: 8 }}>
                <defs>
                  <linearGradient id="grossGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={C.gross} stopOpacity={0.15} />
                    <stop offset="95%" stopColor={C.gross} stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="netGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={C.net} stopOpacity={0.15} />
                    <stop offset="95%" stopColor={C.net} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke={C.grid} strokeDasharray="3 3" />
                <XAxis dataKey="label" {...axis} />
                <YAxis tickFormatter={moneyK} {...axis} />
                <Tooltip
                  formatter={(v, name) => [tipMoney(v), String(name)]}
                />
                <Area
                  type="monotone"
                  dataKey="gross"
                  name="Gross"
                  stroke={C.gross}
                  strokeWidth={2}
                  fill="url(#grossGrad)"
                />
                <Area
                  type="monotone"
                  dataKey="net"
                  name="Net"
                  stroke={C.net}
                  strokeWidth={2}
                  fill="url(#netGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      {/* Office breakdown */}
      {d.byOffice.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Gross Salary by Office">
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={d.byOffice.slice(0, 10)}
                  layout="vertical"
                  margin={{ left: 8, right: 16 }}
                >
                  <CartesianGrid horizontal={false} stroke={C.grid} strokeDasharray="3 3" />
                  <XAxis type="number" tickFormatter={moneyK} {...axis} />
                  <YAxis type="category" dataKey="office" width={110} {...axis} />
                  <Tooltip formatter={(v) => [tipMoney(v), "Gross"]} />
                  <Bar dataKey="gross" name="Gross" fill={C.gross} radius={[0, 3, 3, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          {/* Table */}
          <Card title="Office-wise Payroll Summary">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line">
                    <th className="pb-2 text-left font-semibold text-ink-muted">Office</th>
                    <th className="pb-2 text-right font-semibold text-ink-muted">Employees</th>
                    <th className="pb-2 text-right font-semibold text-ink-muted">Gross (৳)</th>
                    <th className="pb-2 text-right font-semibold text-ink-muted">Net (৳)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {d.byOffice.map((row) => (
                    <tr key={row.officeId} className="hover:bg-grid-hover">
                      <td className="py-1.5">{row.office}</td>
                      <td className="py-1.5 text-right tabular-nums">{row.employees}</td>
                      <td className="py-1.5 text-right tabular-nums font-medium">
                        {money(row.gross)}
                      </td>
                      <td className="py-1.5 text-right tabular-nums text-success">
                        {money(row.net)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="font-semibold">
                    <td className="py-1.5">Total</td>
                    <td className="py-1.5 text-right tabular-nums">{d.totalEmployees}</td>
                    <td className="py-1.5 text-right tabular-nums">{money(d.totalGross)}</td>
                    <td className="py-1.5 text-right tabular-nums text-success">
                      {money(d.totalNet)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

function PayKpi({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  tone: "neutral" | "success" | "danger";
}) {
  const cls = { neutral: "text-ink", success: "text-success", danger: "text-danger" }[tone];
  return (
    <div className="rounded-md border border-line bg-surface p-3 shadow-xs">
      <p className="text-xs font-medium text-ink-muted">{label}</p>
      <p className={`mt-1 text-xl font-bold tabular-nums ${cls}`}>{value}</p>
      {sub && <p className="text-xs text-ink-faint">{sub}</p>}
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
