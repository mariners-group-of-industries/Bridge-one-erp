"use client";

import { ArrowDownRight, ArrowUpRight, Boxes, Info, PieChart as PieIcon, ReceiptText, TrendingUp, Wallet, WalletCards } from "lucide-react";
import { useState, type ReactNode } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ErrorState } from "@/components/ui/section";
import { useResource } from "@/hooks/use-resource";
import { apiRequest } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import type { HomeFinance as Finance, HomeFinancePeriod } from "./finance.types";

// ─── Formatting ───────────────────────────────────────────────────────────────

const exact = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** "৳ 9,840,377.13"; negatives as "−৳ 1,507,825.87". */
const taka = (value: number) => `${value < 0 ? "−" : ""}৳ ${exact.format(Math.abs(value))}`;
const pct = (part: number, whole: number) => (whole ? (part / whole) * 100 : 0);
const pctText = (value: number) => `${Math.abs(value) >= 100 ? value.toFixed(0) : value.toFixed(1)}%`;
/** Short South Asian units for chart ticks: "10k", "1 lakh", "1 cr". */
function shortUnits(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1e7) return `${+(value / 1e7).toFixed(2)} cr`;
  if (abs >= 1e5) return `${+(value / 1e5).toFixed(2)} lakh`;
  if (abs >= 1e3) return `${+(value / 1e3).toFixed(1)}k`;
  return `${value}`;
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-05" → "May '26". */
const monthShort = (key: string) => `${MONTHS[Number(key.slice(5, 7)) - 1]} '${key.slice(2, 4)}`;
/** "2026-05" → "May 2026". */
const monthLong = (key: string) => `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;

const PERIODS: { key: HomeFinancePeriod; label: string }[] = [
  { key: "month", label: "This month" },
  { key: "year", label: "This year" },
];

// Series colours come from .home-viz (globals.css), validated for both themes.
const VIOLET = "var(--viz-violet)";
const ORANGE = "var(--viz-orange)";
const TEAL = "var(--viz-teal)";

const CARD = "rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgb(0_0_0/0.04)]";

// ─── Section ──────────────────────────────────────────────────────────────────

/** Home page finance: profit and loss cards, stability, most expense and the 12-month trend. */
export function HomeFinance() {
  const [period, setPeriod] = useState<HomeFinancePeriod>("month");
  const finance = useResource(`home-finance-${period}`, () => apiRequest<Finance>(`/api/home/finance?period=${period}`));
  const d = finance.data;

  return (
    <div className="home-viz flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ink-muted">
          Profit and loss for <span className="font-medium text-ink">{periodLabel(d, period)}</span>; balances as on today.
        </p>
        <PeriodSwitch value={period} onChange={setPeriod} />
      </div>

      {finance.error ? (
        <ErrorState message={finance.error.message} onRetry={finance.reload} />
      ) : !d ? (
        <FinanceSkeleton />
      ) : (
        <>
          <ProfitCards pl={d.profitAndLoss} />
          <Stability balance={d.balance} account={d.account} />
          <MostExpense rows={d.topExpenses} label={periodLabel(d, period)} />
          <TrendChart trend={d.trend} />
        </>
      )}
    </div>
  );
}

function periodLabel(d: Finance | undefined, period: HomeFinancePeriod): string {
  const today = new Date();
  const month = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
  if (period === "year") return `${d?.period.from.slice(0, 4) ?? today.getFullYear()} (year to date)`;
  return monthLong(d?.period.from.slice(0, 7) ?? month);
}

function PeriodSwitch({ value, onChange }: { value: HomeFinancePeriod; onChange: (value: HomeFinancePeriod) => void }) {
  return (
    <div role="group" aria-label="Period" className="inline-flex rounded-md border border-line bg-surface p-0.5">
      {PERIODS.map((p) => (
        <button
          key={p.key}
          type="button"
          aria-pressed={value === p.key}
          onClick={() => onChange(p.key)}
          className={cn(
            "min-h-8 rounded px-3 text-[13px] font-medium transition-colors focus-visible:outline-2",
            value === p.key ? "bg-accent-strong text-white" : "text-ink-muted hover:bg-control hover:text-ink",
          )}
        >
          {p.label}
        </button>
      ))}
    </div>
  );
}

// ─── Profit and loss cards ────────────────────────────────────────────────────

function ProfitCards({ pl }: { pl: Finance["profitAndLoss"] }) {
  const gross = pl.revenue - pl.costOfSales;
  const net = gross - pl.expense;
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
      <StatCard icon={<TrendingUp />} tone="teal" label="Revenue" value={pl.revenue} note="Total income this period" />
      <StatCard icon={<Boxes />} tone="orange" label="Cost Of Sales" value={pl.costOfSales} note="of revenue" share={pct(pl.costOfSales, pl.revenue)} />
      <StatCard icon={<PieIcon />} tone="violet" label="Gross Profit" value={gross} note="Gross margin" share={pct(gross, pl.revenue)} trend />
      <StatCard icon={<ReceiptText />} tone="blue" label="Expense" value={pl.expense} note="of revenue" share={pct(pl.expense, pl.revenue)} />
      <StatCard icon={<WalletCards />} tone="violet" label="Net Profit" value={net} note="Net margin" share={pct(net, pl.revenue)} trend />
    </div>
  );
}

const TILE = {
  teal: "bg-success/10 text-success",
  orange: "bg-warning/10 text-warning",
  violet: "bg-[color-mix(in_srgb,var(--viz-violet)_12%,transparent)] text-(--viz-violet)",
  blue: "bg-accent-soft text-accent-strong dark:text-accent",
} as const;

function StatCard({ icon, tone, label, value, note, share, trend }: { icon: ReactNode; tone: keyof typeof TILE; label: string; value: number; note: string; share?: number; trend?: boolean }) {
  const negative = value < 0;
  return (
    <section className={cn(CARD, "flex flex-col gap-3 p-5")}>
      <div className="flex items-center gap-3">
        <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-lg [&>svg]:size-[18px]", TILE[tone])} aria-hidden="true">
          {icon}
        </span>
        <h3 className="text-[15px] font-semibold text-ink-muted">{label}</h3>
      </div>
      <p className={cn("truncate text-xl font-bold tracking-tight tabular-nums", negative ? "text-danger" : "text-ink")} title={taka(value)}>
        {taka(value)}
      </p>
      <div className="flex min-h-6 items-center justify-between gap-2 text-[13px] text-ink-muted">
        <span>{note}</span>
        {share !== undefined && (
          <span className="flex items-center gap-1">
            {trend && (share < 0 ? <ArrowDownRight aria-label="negative" className="size-3.5 text-danger" /> : <ArrowUpRight aria-label="positive" className="size-3.5 text-success" />)}
            <span
              className={cn(
                "rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums",
                trend ? (share < 0 ? "bg-danger/10 text-danger" : "bg-success/10 text-success") : "bg-control text-ink",
              )}
            >
              {pctText(share)}
            </span>
          </span>
        )}
      </div>
    </section>
  );
}

// ─── Stability ────────────────────────────────────────────────────────────────

function Stability({ balance, account }: { balance: Finance["balance"]; account: Finance["account"] }) {
  const total = balance.cash + balance.bank + balance.inventory;
  const position = account.receivable - account.payable;
  return (
    <section className={cn(CARD, "flex flex-col gap-4 p-5")}>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-ink">Stability</h2>
          <p className="text-[13px] text-ink-muted">Current ledger balance</p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-success/10 px-2.5 py-1 text-xs font-semibold text-success">
          <span className="size-1.5 rounded-full bg-current" aria-hidden="true" /> As on till date
        </span>
      </header>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel icon={<Wallet />} title="Balance" subtitle="Cash, bank & stock" figureLabel="Total balance" figure={total}>
          <SplitBar
            label="Balance split"
            parts={[
              { name: "Cash", value: balance.cash, color: TEAL },
              { name: "Bank", value: balance.bank, color: VIOLET },
              { name: "Inventory", value: balance.inventory, color: ORANGE },
            ]}
          />
        </Panel>
        <Panel icon={<ArrowUpRight />} title="Account" subtitle="Receivable vs payable" figureLabel="Net position (Receivable − Payable)" figure={position} signed>
          <SplitBar
            label="Receivable and payable"
            parts={[
              { name: "Receivable", value: account.receivable, color: "var(--success)" },
              { name: "Payable", value: account.payable, color: "var(--danger)" },
            ]}
          />
        </Panel>
      </div>
    </section>
  );
}

function Panel({ icon, title, subtitle, figureLabel, figure, signed, children }: { icon: ReactNode; title: string; subtitle: string; figureLabel: string; figure: number; signed?: boolean; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-line bg-canvas/60 p-4">
      <div className="flex items-center gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-strong dark:text-accent [&>svg]:size-4" aria-hidden="true">
          {icon}
        </span>
        <div>
          <h3 className="text-sm font-semibold text-ink">{title}</h3>
          <p className="text-[13px] text-ink-muted">{subtitle}</p>
        </div>
      </div>
      <div>
        <p className="text-[13px] text-ink-muted">{figureLabel}</p>
        <p className={cn("text-xl font-bold tracking-tight tabular-nums", signed && figure < 0 ? "text-danger" : "text-ink")}>{taka(figure)}</p>
      </div>
      {children}
    </div>
  );
}

/**
 * A 100% bar split into parts (2px gaps), then one row per part: name, share and amount.
 * Shares use absolute amounts, so a credit balance (e.g. a negative receivable) still adds up.
 */
function SplitBar({ label, parts }: { label: string; parts: { name: string; value: number; color: string }[] }) {
  const sum = parts.reduce((s, p) => s + Math.abs(p.value), 0);
  const shown = parts.filter((p) => p.value !== 0);
  return (
    <>
      <div
        role="img"
        aria-label={`${label}: ${parts.map((p) => `${p.name} ${pctText(pct(Math.abs(p.value), sum))}`).join(", ")}`}
        className="flex h-1.5 gap-0.5 overflow-hidden rounded-full bg-control"
      >
        {sum > 0 && shown.map((p) => <div key={p.name} className="rounded-full" style={{ width: `${pct(Math.abs(p.value), sum)}%`, background: p.color }} />)}
      </div>
      <ul className="divide-y divide-line rounded-md bg-surface">
        {parts.map((p) => (
          <li key={p.name} className="flex items-center gap-3 px-3 py-2.5 text-[13px]">
            <span className="size-2 shrink-0 rounded-full" style={{ background: p.color }} aria-hidden="true" />
            <span className="flex-1 text-ink-muted">{p.name}</span>
            <span className="text-ink-muted tabular-nums">{pctText(pct(Math.abs(p.value), sum))}</span>
            <span className={cn("min-w-28 text-right font-semibold tabular-nums", p.value < 0 ? "text-danger" : "text-ink")}>{taka(p.value)}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

// ─── Most expense ─────────────────────────────────────────────────────────────

function MostExpense({ rows, label }: { rows: Finance["topExpenses"]; label: string }) {
  const max = rows[0]?.value ?? 0;
  const total = rows.reduce((s, r) => s + r.value, 0);
  return (
    <section className={cn(CARD, "flex flex-col gap-4 p-5")}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-(--viz-violet) text-white [&>svg]:size-5" aria-hidden="true">
            <ReceiptText />
          </span>
          <div>
            <h2 className="text-base font-semibold text-ink">Most Expense</h2>
            <p className="text-[13px] text-ink-muted">Expense accounts other than cost of sales · {label}</p>
          </div>
        </div>
      </header>
      {rows.length === 0 ? (
        <p className="py-8 text-center text-sm text-ink-muted">No expenses recorded for {label}.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((row) => (
            <li key={row.name} className="grid grid-cols-[minmax(8rem,14rem)_1fr_auto] items-center gap-3 text-[13px]" title={`${row.name}: ${taka(row.value)}`}>
              <span className="truncate text-ink">{row.name}</span>
              <span className="h-2 rounded-full bg-control">
                <span className="block h-2 rounded-full bg-(--viz-violet)" style={{ width: `${Math.max(2, pct(row.value, max))}%` }} />
              </span>
              <span className="flex items-center gap-3 tabular-nums">
                <span className="w-12 text-right text-ink-muted">{pctText(pct(row.value, total))}</span>
                <span className="min-w-28 text-right font-semibold text-ink">{taka(row.value)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ─── Purchase, sales & expense trend ─────────────────────────────────────────

type SeriesKey = "purchase" | "sales" | "expense";
const SERIES: { key: SeriesKey; label: string; total: string; color: string }[] = [
  { key: "purchase", label: "Purchase", total: "Total Purchase", color: VIOLET },
  { key: "sales", label: "Sales", total: "Total Sales", color: ORANGE },
  { key: "expense", label: "Expense", total: "Total Expense", color: TEAL },
];

function TrendChart({ trend }: { trend: Finance["trend"] }) {
  const [only, setOnly] = useState<SeriesKey | "all">("all");
  const visible = SERIES.filter((s) => only === "all" || s.key === only);
  const totals = Object.fromEntries(SERIES.map((s) => [s.key, trend.reduce((sum, m) => sum + m[s.key], 0)])) as Record<SeriesKey, number>;
  const peak = (key: SeriesKey) => trend.reduce<(typeof trend)[number] | null>((best, m) => (m[key] > 0 && (!best || m[key] > best[key]) ? m : best), null);

  // Log scale: months with nothing are gaps (log of 0 is undefined); the axis spans whole powers of ten.
  const values = trend.flatMap((m) => visible.map((s) => m[s.key])).filter((v) => v > 0);
  const low = values.length ? 10 ** Math.floor(Math.log10(Math.min(...values))) : 1;
  const high = values.length ? 10 ** Math.ceil(Math.log10(Math.max(...values))) : 10;
  const ticks: number[] = [];
  for (let t = low; t <= high; t *= 10) ticks.push(t);
  const data = trend.map((m) => ({ label: monthShort(m.month), month: m.month, purchase: m.purchase || null, sales: m.sales || null, expense: m.expense || null, raw: m }));
  const range = trend.length ? `${monthShort(trend[0].month)} – ${monthShort(trend[trend.length - 1].month)}` : "";

  return (
    <section className={cn(CARD, "flex flex-col gap-4 p-5")}>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-ink">Purchase, Sales &amp; Expense</h2>
          <p className="text-[13px] text-ink-muted">Last 12 months · {range}</p>
        </div>
        <div role="group" aria-label="Series" className="inline-flex rounded-md bg-control p-0.5">
          {(["all", ...SERIES.map((s) => s.key)] as const).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={only === key}
              onClick={() => setOnly(key)}
              className={cn(
                "min-h-8 rounded px-3 text-[13px] font-medium capitalize transition-colors focus-visible:outline-2",
                only === key ? "bg-accent-strong text-white shadow-xs" : "text-ink-muted hover:text-ink",
              )}
            >
              {key}
            </button>
          ))}
        </div>
      </header>

      {/* The totals double as the legend: colour swatch + name. */}
      <div className="grid gap-3 md:grid-cols-3">
        {SERIES.map((s) => {
          const top = peak(s.key);
          const note =
            s.key === "purchase"
              ? top
                ? `Peak: ${monthLong(top.month)}`
                : "No purchases"
              : `${pctText(pct(totals[s.key], totals.purchase))} of purchase`;
          return (
            <div key={s.key} className={cn("rounded-lg bg-canvas/70 px-4 py-3 transition-opacity", only !== "all" && only !== s.key && "opacity-50")}>
              <p className="flex items-center gap-2 text-[13px] text-ink-muted">
                <span className="size-2.5 rounded-sm" style={{ background: s.color }} aria-hidden="true" />
                {s.total}
              </p>
              <p className="mt-1 text-lg font-bold tracking-tight text-ink tabular-nums">{taka(totals[s.key])}</p>
              <p className="text-[13px] text-ink-muted">
                ≈ ৳ {shortUnits(Math.round(totals[s.key]))} · {note}
              </p>
            </div>
          );
        })}
      </div>

      {values.length === 0 ? (
        <p className="py-10 text-center text-sm text-ink-muted">No purchases, sales or expenses in the last 12 months.</p>
      ) : (
        <>
          <ResponsiveContainer width="100%" height={300}>
            <LineChart data={data} margin={{ top: 12, right: 16, left: 4, bottom: 0 }}>
              <CartesianGrid stroke="var(--line)" vertical={false} />
              <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: "var(--ink-muted)" }} dy={6} />
              <YAxis
                scale="log"
                domain={[low, high]}
                ticks={ticks}
                allowDataOverflow
                tickFormatter={shortUnits}
                tickLine={false}
                axisLine={false}
                width={56}
                tick={{ fontSize: 12, fill: "var(--ink-muted)" }}
              />
              <Tooltip cursor={{ stroke: "var(--line-strong)", strokeWidth: 1 }} content={<TrendTooltip visible={visible} />} />
              {visible.map((s) => (
                <Line
                  key={s.key}
                  type="linear"
                  dataKey={s.key}
                  name={s.label}
                  stroke={s.color}
                  strokeWidth={2}
                  dot={{ r: 4, strokeWidth: 2, stroke: "var(--surface)", fill: s.color }}
                  activeDot={{ r: 5, strokeWidth: 2, stroke: "var(--surface)" }}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
          <p className="flex items-center gap-1.5 text-[13px] text-ink-muted">
            <Info aria-hidden="true" className="size-3.5 shrink-0" />
            Log scale: each grid line is 10× the one below, so all three lines can be compared. Hover a month for the amounts; months with none are gaps.
          </p>
          <details className="text-[13px]">
            <summary className="cursor-pointer text-accent-strong hover:underline dark:text-accent">Show as table</summary>
            <div className="mt-2 overflow-x-auto">
              <table className="erp-table">
                <thead>
                  <tr>
                    <th>Month</th>
                    {SERIES.map((s) => (
                      <th key={s.key} className="text-right">{s.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {trend.map((m) => (
                    <tr key={m.month}>
                      <td>{monthLong(m.month)}</td>
                      {SERIES.map((s) => (
                        <td key={s.key} className="text-right tabular-nums">{taka(m[s.key])}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </section>
  );
}

function TrendTooltip({ active, payload, visible }: { active?: boolean; payload?: { payload: { month: string; raw: Finance["trend"][number] } }[]; visible: typeof SERIES }) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  return (
    <div className="rounded-md border border-line bg-surface px-3 py-2 text-[13px] shadow-dropdown">
      <p className="mb-1 font-semibold text-ink">{monthLong(row.month)}</p>
      {visible.map((s) => (
        <p key={s.key} className="flex items-center gap-2">
          <span className="size-2 rounded-full" style={{ background: s.color }} aria-hidden="true" />
          <span className="flex-1 text-ink-muted">{s.label}</span>
          <span className="pl-4 font-semibold text-ink tabular-nums">{taka(row.raw[s.key])}</span>
        </p>
      ))}
    </div>
  );
}

function FinanceSkeleton() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading finance">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className={cn(CARD, "h-36 animate-pulse")} />
        ))}
      </div>
      <div className={cn(CARD, "h-72 animate-pulse")} />
      <div className={cn(CARD, "h-80 animate-pulse")} />
    </div>
  );
}
