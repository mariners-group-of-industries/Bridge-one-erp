"use client";

import { AlertTriangle, ArrowRight, BellRing, Boxes, Building2, CheckCircle2, ChevronDown, ClipboardCheck, Tags, Target, Truck, Users, UserSquare2, Wallet, Warehouse } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Area, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ErrorState } from "@/components/ui/section";
import { useResource } from "@/hooks/use-resource";
import { apiRequest } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { useSession } from "@/lib/auth/session";
import { MY_WORKSPACE_ID, PINNED_WORKSPACES, TOP_WORKSPACES } from "@/lib/navigation/registry";
import { approvalModuleRank } from "@/features/approvals/module-order";
import { fetchApprovalSummary } from "@/features/approvals/services/summary.api";
import type { BusinessOverview, Named } from "./overview.types";
import { HomeFinance } from "./HomeFinance";

// Theme tokens, so charts follow light/dark mode.
const C = {
  accent: "var(--color-accent-strong)",
  accentSoft: "var(--color-accent)",
  success: "var(--color-success)",
  warning: "var(--color-warning)",
  danger: "var(--color-danger)",
  muted: "var(--color-ink-faint)",
  grid: "var(--color-line)",
  ink: "var(--color-ink-muted)",
};
const PALETTE = [C.accent, C.success, C.warning, C.accentSoft, C.danger, C.muted, "var(--color-line-strong)", "var(--color-ink)"];

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const money = (value: number) => `৳${compact.format(value)}`;
const moneyFull = (value: number) => `৳${whole.format(value)}`;
const units = (value: number) => compact.format(value);
const shortDate = (period: string) =>
  period.length === 7
    ? new Date(`${period}-01T00:00:00Z`).toLocaleString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" })
    : new Date(`${period}T00:00:00Z`).toLocaleString("en-US", { day: "numeric", month: "short", timeZone: "UTC" });
const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const axis = { tick: { fill: C.ink, fontSize: 11 }, axisLine: false, tickLine: false } as const;

export function HomeDashboard() {
  const overview = useResource("home-overview", () => apiRequest<BusinessOverview>("/api/home/overview"));
  if (overview.error) return <ErrorState message={overview.error.message} onRetry={overview.reload} />;
  if (!overview.data) return <DashboardSkeleton />;
  const d = overview.data;
  const inv = d.inventory;

  const dispatched = inv.movement.reduce((s, p) => s + p.outQty, 0);
  const returned = inv.movement.reduce((s, p) => s + p.returnQty, 0);
  const margins = inv.byItem
    .filter((i) => i.mrp && i.mrp > 0)
    .map((i) => ({ name: i.name, margin: Math.round(((i.mrp! - i.salesRate) / i.mrp!) * 1000) / 10, salesRate: i.salesRate, mrp: i.mrp! }))
    .sort((a, b) => b.margin - a.margin);
  const avgMargin = margins.length ? margins.reduce((s, m) => s + m.margin, 0) / margins.length : 0;
  const budget = d.finance?.budget ?? null;
  const budgetUse = budget && budget.allocated ? Math.round(((budget.utilized + budget.committed) / budget.allocated) * 100) : null;

  const returnRate = dispatched ? (returned / dispatched) * 100 : 0;
  const alerts: Alert[] = [];
  if (budget && budgetUse !== null && budgetUse > 70)
    alerts.push({ tone: budgetUse > 90 ? "danger" : "warning", title: `Budget ${budgetUse}% used`, detail: `${money(budget.remaining)} left of ${money(budget.allocated)}.`, href: "/accounts/budget" });
  if (returnRate > 5) alerts.push({ tone: returnRate > 10 ? "danger" : "warning", title: `Return rate ${returnRate.toFixed(1)}%`, detail: `${whole.format(returned)} of ${whole.format(dispatched)} dispatched units came back.` });
  if (!d.targets.month) alerts.push({ tone: "warning", title: "No sales targets set", detail: "Set this month's targets so performance can be tracked." });
  const lowMargin = margins.filter((m) => m.margin < 5);
  if (lowMargin.length) alerts.push({ tone: "warning", title: `${lowMargin.length} item(s) under 5% margin`, detail: lowMargin.slice(0, 3).map((m) => m.name).join(", ") + (lowMargin.length > 3 ? " …" : "") });
  if (d.sales.receivables.overdue > 0)
    alerts.push({ tone: "danger", title: `${money(d.sales.receivables.overdue)} overdue from customers`, detail: `${money(d.sales.receivables.total)} due in total from ${d.sales.receivables.customers} customer(s).` });
  const emptyItems = inv.byItem.filter((i) => i.qty <= 0).length;
  if (emptyItems) alerts.push({ tone: "warning", title: `${emptyItems} item(s) out of stock`, detail: "Items with no units on hand." });

  return (
    <div className="flex flex-col gap-5">
      {/* Profit and loss, stability, most expense and the 12-month trend (the Accounts ledger). */}
      <HomeFinance />

      {/* Today: what needs attention */}
      <div className="grid gap-4 lg:grid-cols-5">
        <PendingApprovals className="lg:col-span-3" />
        <Alerts className="lg:col-span-2" alerts={alerts} />
      </div>

      <ModuleLinks />

      {/* Everything else, one click away */}
      <details className="group rounded border border-line bg-surface shadow-xs">
        <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-0.5 px-4 py-2.5 text-sm font-semibold text-ink select-none hover:bg-control/60 focus-visible:ring-2 focus-visible:ring-blue-500/20 focus-visible:outline-none [&::-webkit-details-marker]:hidden">
          <ChevronDown aria-hidden="true" className="size-4 text-ink-faint transition-transform group-open:rotate-180" />
          More insights
          <span className="text-xs font-normal text-ink-faint">Inventory, sales trend, master data, sales by office, receivables, top items, sales force, customers, workforce</span>
        </summary>
        <div className="flex flex-col gap-4 border-t border-line bg-canvas p-4">
          {/* Key figures */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi icon={<Wallet />} label="Inventory value (at sales rate)" value={money(inv.value)} title={moneyFull(inv.value)} note={`${units(inv.units)} units across ${inv.byItem.length} items`} />
        <Kpi
          icon={<Truck />}
          label="Units dispatched"
          value={units(dispatched)}
          note={inv.movement.length ? `${whole.format(returned)} returned · ${returnRate.toFixed(1)}% return rate` : "No stock movements yet"}
        />
        <Kpi
          icon={<Target />}
          label={d.targets.month ? `Sales target · ${monthName(d.targets.month)}` : "Sales target"}
          value={d.targets.month ? money(d.targets.total) : "—"}
          title={moneyFull(d.targets.total)}
          note={d.targets.month ? `${d.targets.byPerson.length} sales people · avg ${money(d.targets.total / Math.max(1, d.targets.byPerson.length))}` : "No targets set"}
        />
        {budget ? (
          <Kpi
            icon={<Building2 />}
            label="Budget used (utilised + committed)"
            value={`${budgetUse}%`}
            note={`${money(budget.utilized + budget.committed)} of ${money(budget.allocated)} · ${money(budget.remaining)} left`}
            tone={budgetUse! > 90 ? "danger" : budgetUse! > 70 ? "warning" : "success"}
          />
        ) : (
          <Kpi icon={<Tags />} label="Average retail margin" value={`${avgMargin.toFixed(1)}%`} note="(MRP − sales rate) ÷ MRP, per item" />
        )}
      </div>

      {/* Main trends */}
      <div className="grid gap-4 xl:grid-cols-3">
        {d.trading ? (
          <Card className="xl:col-span-2" title="Sales, collections & purchases" subtitle="Submitted documents, last 12 months">
            <ResponsiveContainer width="100%" height={260}>
              <ComposedChart data={d.trading.map((m) => ({ ...m, label: shortDate(m.month) }))} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke={C.grid} strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" {...axis} />
                <YAxis tickFormatter={money} {...axis} width={56} />
                <Tooltip content={<ValueTooltip format={moneyFull} />} />
                <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                <Area type="monotone" dataKey="sales" name="Sales" stroke={C.accent} fill={C.accent} fillOpacity={0.12} strokeWidth={2} />
                <Bar dataKey="collections" name="Collections" fill={C.success} radius={[3, 3, 0, 0]} barSize={12} />
                <Bar dataKey="purchases" name="Purchases" fill={C.warning} radius={[3, 3, 0, 0]} barSize={12} />
                <Line type="monotone" dataKey="returns" name="Returns" stroke={C.danger} dot={false} strokeDasharray="4 3" />
              </ComposedChart>
            </ResponsiveContainer>
          </Card>
        ) : (
          <Card className="xl:col-span-2" title="Stock movement" subtitle="Units in and out per day, with stock on hand" empty={!inv.movement.length && "No stock movements recorded yet."}>
            <StockMovement movement={inv.movement} />
          </Card>
        )}
        <Card title="Inventory value by category" subtitle="Stock on hand × sales rate" empty={!inv.byCategory.length && "No stock on hand."}>
          <Donut rows={inv.byCategory} format={money} centerLabel="total value" centerValue={money(inv.value)} />
        </Card>
      </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            <Count icon={<Users />} label="Customers" value={d.counts.customers} />
            <Count icon={<Truck />} label="Suppliers" value={d.counts.suppliers} />
            <Count icon={<Boxes />} label="Items" value={d.counts.items} />
            <Count icon={<UserSquare2 />} label="Employees" value={d.counts.employees} />
            <Count icon={<Warehouse />} label="Warehouses" value={d.counts.warehouses} />
            <Count icon={<Tags />} label="Price lists" value={d.counts.priceLists} />
          </div>

          {d.trading && (
            <Card title="Stock movement" subtitle="Units in and out per day, with stock on hand" empty={!inv.movement.length && "No stock movements recorded yet."}>
              <StockMovement movement={inv.movement} />
            </Card>
          )}

          <div className="grid gap-4 xl:grid-cols-3">
            <Card title="Sales by office" subtitle={`Delivered value · ${monthName(d.sales.month)}`} empty={!d.sales.byOffice.length && "No deliveries this month."}>
              <RankList rows={d.sales.byOffice} format={money} color={C.accent} />
            </Card>
            <Card
              title="Receivables due"
              subtitle={d.sales.receivables.customers ? `${d.sales.receivables.customers} customer(s) owe money today` : undefined}
              empty={!d.sales.receivables.customers && "No customer owes anything."}
            >
              <div className="flex flex-col gap-4">
                <dl className="grid grid-cols-2 gap-3">
                  <div className="rounded border border-line bg-canvas px-3 py-2">
                    <dt className="text-xs font-medium text-ink-muted">Total due</dt>
                    <dd className="text-lg font-bold text-ink tabular-nums" title={moneyFull(d.sales.receivables.total)}>{money(d.sales.receivables.total)}</dd>
                  </div>
                  <div className="rounded border border-line bg-canvas px-3 py-2">
                    <dt className="text-xs font-medium text-ink-muted">Overdue</dt>
                    <dd className={cn("text-lg font-bold tabular-nums", d.sales.receivables.overdue > 0 ? "text-danger" : "text-ink")} title={moneyFull(d.sales.receivables.overdue)}>
                      {money(d.sales.receivables.overdue)}
                    </dd>
                  </div>
                </dl>
                <div>
                  <p className="mb-2 text-[12px] font-semibold tracking-wider text-ink-faint uppercase">Owes the most</p>
                  <RankList rows={d.sales.receivables.top} format={money} color={C.danger} />
                </div>
              </div>
            </Card>
            <Card title="Top 10 selling items" subtitle="Delivered value, last 12 months" empty={!d.sales.topItems.length && "No sales in the last 12 months."}>
              <RankList rows={d.sales.topItems} format={money} color={C.success} />
            </Card>
          </div>

          <div className="grid gap-4 xl:grid-cols-3">
            <Card
              className="xl:col-span-2"
              title="Sales target by sales person"
              subtitle={d.targets.month ? monthName(d.targets.month) : undefined}
              empty={!d.targets.byPerson.length && "No sales targets set yet."}
            >
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={d.targets.byPerson.map((p) => ({ ...p, label: p.name.replace(/^(Md|Mst)\.\s*/i, "") }))} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke={C.grid} strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" {...axis} interval={0} angle={-25} textAnchor="end" height={56} />
                  <YAxis tickFormatter={money} {...axis} width={52} />
                  <Tooltip content={<ValueTooltip format={moneyFull} />} />
                  <Bar dataKey="value" name="Target" radius={[3, 3, 0, 0]} barSize={22}>
                    {d.targets.byPerson.map((p, i) => (
                      <Cell key={`${i}-${p.name}`} fill={p.value >= d.targets.total / Math.max(1, d.targets.byPerson.length) ? C.accent : C.accentSoft} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </Card>
            <Card title="Customers by division" subtitle="Customer group" empty={!d.customers.byGroup.length && "No customers yet."}>
              <Donut rows={d.customers.byGroup} format={(v) => `${v}`} centerLabel="customers" centerValue={String(d.counts.customers)} />
            </Card>
          </div>

          <div className="grid gap-4 xl:grid-cols-3">
            <Card title="Customers by base" empty={!d.customers.byTerritory.length && "No customers yet."}>
              <RankList rows={d.customers.byTerritory} format={(v) => `${v}`} color={C.accent} />
            </Card>
            <Card title="Price lists" subtitle="Average rate across items" empty={!d.priceLists.length && "No price lists yet."}>
              <ResponsiveContainer width="100%" height={Math.max(200, d.priceLists.length * 26)}>
                <BarChart data={d.priceLists} layout="vertical" margin={{ top: 0, right: 16, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke={C.grid} strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" tickFormatter={(v) => `৳${v}`} {...axis} domain={["dataMin - 2", "dataMax + 1"]} />
                  <YAxis type="category" dataKey="name" width={120} {...axis} />
                  <Tooltip content={<ValueTooltip format={(v) => `৳${v.toFixed(2)}`} />} />
                  <Bar dataKey="value" name="Average rate" fill={C.success} radius={[0, 3, 3, 0]} barSize={12} />
                </BarChart>
              </ResponsiveContainer>
            </Card>
            <Card title="Workforce" subtitle="Active employees" empty={!d.counts.employees && "No employees yet."}>
              <div className="flex flex-col gap-4">
                <div>
                  <p className="mb-2 text-[12px] font-semibold tracking-wider text-ink-faint uppercase">By office</p>
                  <RankList rows={d.employees.byOffice} format={(v) => `${v}`} color={C.success} />
                </div>
                <div>
                  <p className="mb-2 text-[12px] font-semibold tracking-wider text-ink-faint uppercase">By designation</p>
                  <RankList rows={d.employees.byDesignation} format={(v) => `${v}`} color={C.warning} />
                </div>
              </div>
            </Card>
          </div>

          {d.finance && (
            <div className="grid gap-4 xl:grid-cols-3">
              <Card className="xl:col-span-2" title="Account balances by type" subtitle="Current balance, chart of accounts" empty={!d.finance.balances.length && "No accounts yet."}>
                <ResponsiveContainer width="100%" height={240}>
                  <BarChart data={d.finance.balances} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke={C.grid} strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="name" {...axis} />
                    <YAxis tickFormatter={money} {...axis} width={56} />
                    <Tooltip content={<ValueTooltip format={moneyFull} />} />
                    <Bar dataKey="value" name="Balance" radius={[3, 3, 0, 0]} barSize={40}>
                      {d.finance.balances.map((b, i) => (
                        <Cell key={`${i}-${b.name}`} fill={PALETTE[i % PALETTE.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </Card>
              <Card title="Budget utilisation" subtitle={budget ? `${budget.count} budget(s)` : undefined} empty={!budget && "No budgets yet."}>
                {budget && (
                  <div className="flex flex-col gap-3">
                    <div
                      className="flex h-4 overflow-hidden rounded-full bg-control"
                      role="img"
                      aria-label={`Utilised ${money(budget.utilized)}, committed ${money(budget.committed)}, remaining ${money(budget.remaining)}`}
                    >
                      <div style={{ width: `${(budget.utilized / budget.allocated) * 100}%`, background: C.accent }} />
                      <div style={{ width: `${(budget.committed / budget.allocated) * 100}%`, background: C.warning }} />
                    </div>
                    <dl className="grid grid-cols-2 gap-3">
                      <Legendary color={C.accent} label="Utilised" value={money(budget.utilized)} />
                      <Legendary color={C.warning} label="Committed" value={money(budget.committed)} />
                      <Legendary color={C.grid} label="Remaining" value={money(budget.remaining)} />
                      <Legendary color={C.ink} label="Allocated" value={money(budget.allocated)} />
                    </dl>
                  </div>
                )}
              </Card>
            </div>
          )}
        </div>
      </details>
    </div>
  );
}

// ─── Today ────────────────────────────────────────────────────────────────────

type Alert = { tone: "warning" | "danger"; title: string; detail: string; href?: string };

const age = (iso: string) => {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  return days <= 0 ? "today" : days === 1 ? "1 day" : `${days} days`;
};

function PendingApprovals({ className }: { className?: string }) {
  const summary = useResource("home-approvals", fetchApprovalSummary);
  const rows = (summary.data?.categories ?? [])
    .filter((c) => c.pending > 0)
    .sort((a, b) => approvalModuleRank(a.module) - approvalModuleRank(b.module) || b.pending - a.pending);
  const total = rows.reduce((n, c) => n + c.pending, 0);

  return (
    <section aria-label="Pending approvals" className={cn("flex flex-col rounded border border-line bg-surface shadow-xs", className)}>
      <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div className="flex items-center gap-2">
          <span aria-hidden="true" className="flex size-7 items-center justify-center rounded-md bg-accent-soft text-accent-strong dark:text-accent [&_svg]:size-4">
            <ClipboardCheck />
          </span>
          <h2 className="text-sm font-semibold text-ink">Pending approvals</h2>
          {summary.data && <span className="rounded-full bg-control px-2 py-0.5 text-[11px] font-semibold text-ink-muted tabular-nums">{whole.format(total)}</span>}
        </div>
        <Link href="/approvals" className="inline-flex min-h-6 items-center gap-1 rounded text-xs font-medium text-accent-strong hover:underline focus-visible:ring-2 focus-visible:ring-blue-500/20 focus-visible:outline-none dark:text-accent">
          Open all <ArrowRight aria-hidden="true" className="size-3.5" />
        </Link>
      </header>
      {summary.error ? (
        <ErrorState message={summary.error.message} onRetry={summary.reload} />
      ) : !summary.data ? (
        <div className="flex flex-col gap-2 p-4" aria-busy="true" aria-label="Loading approvals">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-9 animate-pulse rounded bg-control/60" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <p className="flex flex-1 items-center justify-center gap-2 px-4 py-8 text-sm text-ink-faint">
          <CheckCircle2 aria-hidden="true" className="size-4 text-success" /> Nothing waiting for approval.
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {rows.slice(0, 6).map((c) => (
            <li key={c.id}>
              <Link href={c.href} className="flex min-h-11 items-center gap-3 px-4 py-2 hover:bg-control/60 focus-visible:bg-control/60 focus-visible:outline-none">
                <span className="w-24 shrink-0 truncate text-[11px] font-semibold tracking-wide text-ink-faint uppercase">{c.module}</span>
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">{c.label}</span>
                {c.oldestPendingAt && <span className="hidden shrink-0 text-xs text-ink-faint sm:inline">oldest {age(c.oldestPendingAt)}</span>}
                <span className="min-w-8 shrink-0 rounded-full bg-amber-500/10 px-2 py-0.5 text-center text-xs font-semibold text-amber-600 tabular-nums">{c.pending}</span>
              </Link>
            </li>
          ))}
          {rows.length > 6 && (
            <li className="px-4 py-2 text-xs text-ink-faint">
              + {rows.length - 6} more document type(s) —{" "}
              <Link href="/approvals" className="font-medium text-accent-strong hover:underline dark:text-accent">
                see all
              </Link>
            </li>
          )}
        </ul>
      )}
    </section>
  );
}

function Alerts({ alerts, className }: { alerts: Alert[]; className?: string }) {
  return (
    <section aria-label="Alerts" className={cn("flex flex-col rounded border border-line bg-surface shadow-xs", className)}>
      <header className="flex items-center gap-2 border-b border-line px-4 py-3">
        <span aria-hidden="true" className="flex size-7 items-center justify-center rounded-md bg-amber-500/10 text-amber-600 [&_svg]:size-4">
          <BellRing />
        </span>
        <h2 className="text-sm font-semibold text-ink">Alerts</h2>
        {alerts.length > 0 && <span className="rounded-full bg-control px-2 py-0.5 text-[11px] font-semibold text-ink-muted tabular-nums">{alerts.length}</span>}
      </header>
      {alerts.length === 0 ? (
        <p className="flex flex-1 items-center justify-center gap-2 px-4 py-8 text-sm text-ink-faint">
          <CheckCircle2 aria-hidden="true" className="size-4 text-success" /> All clear.
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {alerts.map((a) => {
            const body = (
              <>
                <AlertTriangle aria-hidden="true" className={cn("mt-0.5 size-4 shrink-0", a.tone === "danger" ? "text-rose-600" : "text-amber-600")} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-[13px] font-semibold text-ink">{a.title}</span>
                  <span className="text-xs break-words text-ink-muted">{a.detail}</span>
                </span>
                {a.href && <ArrowRight aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-ink-faint" />}
              </>
            );
            return (
              <li key={a.title}>
                {a.href ? (
                  <Link href={a.href} className="flex min-h-11 items-start gap-2.5 px-4 py-2.5 hover:bg-control/60 focus-visible:bg-control/60 focus-visible:outline-none">
                    {body}
                  </Link>
                ) : (
                  <div className="flex items-start gap-2.5 px-4 py-2.5">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** One tile per module the user may open, in sidebar order. */
function ModuleLinks() {
  const { workspaces } = useSession();
  const modules = workspaces.filter((w) => w.status === "active" && !PINNED_WORKSPACES.has(w.id) && !TOP_WORKSPACES.has(w.id) && w.id !== MY_WORKSPACE_ID);
  if (!modules.length) return null;
  return (
    <section aria-label="Modules" className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold text-ink">Modules</h2>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {modules.map((w) => {
          const Icon = w.icon;
          const external = w.href.startsWith("http");
          return (
            <li key={w.id}>
              <Link
                href={w.href}
                target={external ? "_blank" : undefined}
                rel={external ? "noopener noreferrer" : undefined}
                title={w.description}
                className="group flex h-full min-h-11 items-center gap-2.5 rounded border border-line bg-surface px-3 py-2.5 shadow-xs transition-colors hover:border-accent-line hover:bg-accent-soft/40 focus-visible:ring-2 focus-visible:ring-blue-500/20 focus-visible:outline-none"
              >
                <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-md bg-control text-ink-muted transition-colors group-hover:bg-accent-soft group-hover:text-accent-strong [&_svg]:size-4">
                  <Icon />
                </span>
                <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink">{w.label}</span>
                <ArrowRight aria-hidden="true" className="size-3.5 shrink-0 text-ink-faint opacity-0 transition-opacity group-hover:opacity-100" />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function StockMovement({ movement }: { movement: BusinessOverview["inventory"]["movement"] }) {
  return (
    <ResponsiveContainer width="100%" height={280}>
      <ComposedChart data={movement.map((p) => ({ ...p, label: shortDate(p.period) }))} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke={C.grid} strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="label" {...axis} />
        <YAxis yAxisId="flow" tickFormatter={units} {...axis} width={44} />
        <YAxis yAxisId="balance" orientation="right" tickFormatter={units} {...axis} width={44} />
        <Tooltip content={<ValueTooltip format={(v) => `${whole.format(v)} units`} />} />
        <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
        <Bar yAxisId="flow" dataKey="outQty" name="Dispatched" fill={C.accent} radius={[3, 3, 0, 0]} barSize={14} />
        <Bar yAxisId="flow" dataKey="returnQty" name="Returned" fill={C.danger} radius={[3, 3, 0, 0]} barSize={14} />
        <Line yAxisId="balance" type="stepAfter" dataKey="balance" name="On hand" stroke={C.success} strokeWidth={2} dot={false} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

// ─── Pieces ───────────────────────────────────────────────────────────────────

function Card({ title, subtitle, className, empty, children }: { title: string; subtitle?: string; className?: string; empty?: string | false; children: ReactNode }) {
  return (
    <section aria-label={title} className={cn("flex flex-col gap-3 rounded border border-line bg-surface p-4 shadow-xs", className)}>
      <header>
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        {subtitle && <p className="text-xs text-ink-faint">{subtitle}</p>}
      </header>
      {empty ? <p className="py-10 text-center text-sm text-ink-faint">{empty}</p> : children}
    </section>
  );
}

function Kpi({ icon, label, value, note, title, tone }: { icon: ReactNode; label: string; value: string; note: string; title?: string; tone?: "success" | "warning" | "danger" }) {
  return (
    <section aria-label={label} className="flex flex-col gap-1.5 rounded border border-line bg-surface p-4 shadow-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-ink-faint">{label}</span>
        <span aria-hidden="true" className="flex size-7 items-center justify-center rounded-md bg-accent-soft text-accent-strong dark:text-accent [&_svg]:size-4">
          {icon}
        </span>
      </div>
      <p className={cn("text-2xl font-bold tabular-nums", tone === "danger" ? "text-danger" : tone === "warning" ? "text-warning" : tone === "success" ? "text-success" : "text-ink")} title={title}>
        {value}
      </p>
      <p className="text-xs text-ink-faint">{note}</p>
    </section>
  );
}

function Count({ icon, label, value }: { icon: ReactNode; label: string; value: number }) {
  return (
    <div className="flex items-center gap-3 rounded border border-line bg-surface px-3 py-2.5 shadow-xs">
      <span aria-hidden="true" className="flex size-8 items-center justify-center rounded-md bg-control text-ink-muted [&_svg]:size-4">
        {icon}
      </span>
      <div>
        <p className="text-lg leading-tight font-bold text-ink tabular-nums">{whole.format(value)}</p>
        <p className="text-[12px] text-ink-faint">{label}</p>
      </div>
    </div>
  );
}

function Donut({ rows, format, centerLabel, centerValue }: { rows: Named[]; format: (v: number) => string; centerLabel: string; centerValue: string }) {
  const total = rows.reduce((s, r) => s + r.value, 0);
  return (
    <div className="flex flex-col gap-3">
      <div className="relative h-48">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={rows} dataKey="value" nameKey="name" innerRadius={56} outerRadius={82} paddingAngle={2} stroke="none">
              {rows.map((r, i) => (
                <Cell key={`${i}-${r.name}`} fill={PALETTE[i % PALETTE.length]} />
              ))}
            </Pie>
            <Tooltip content={<ValueTooltip format={format} />} />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-xl font-bold text-ink tabular-nums">{centerValue}</span>
          <span className="text-[12px] text-ink-faint">{centerLabel}</span>
        </div>
      </div>
      <ul className="flex flex-col gap-1.5 text-xs">
        {rows.map((r, i) => (
          <li key={`${i}-${r.name}`} className="flex items-center gap-2">
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: PALETTE[i % PALETTE.length] }} />
            <span className="flex-1 truncate text-ink-muted">{r.name}</span>
            <span className="font-semibold text-ink tabular-nums">{format(r.value)}</span>
            <span className="w-10 text-right text-ink-faint tabular-nums">{total ? Math.round((r.value / total) * 100) : 0}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function RankList({ rows, format, color }: { rows: Named[]; format: (v: number) => string; color: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ol className="flex flex-col gap-2">
      {rows.map((r, i) => (
        <li key={`${i}-${r.name}`} className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="truncate text-ink">{r.name}</span>
            <span className="font-semibold text-ink tabular-nums">{format(r.value)}</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-control">
            <div className="h-full rounded-full" style={{ width: `${(r.value / max) * 100}%`, background: color }} />
          </div>
        </li>
      ))}
    </ol>
  );
}

function Legendary({ color, label, value }: { color: string; label: string; value: string }) {
  return (
    <div className="flex items-start gap-2">
      <span aria-hidden="true" className="mt-1 size-2 shrink-0 rounded-full" style={{ background: color }} />
      <div>
        <dt className="text-[12px] text-ink-faint">{label}</dt>
        <dd className="text-sm font-semibold text-ink tabular-nums">{value}</dd>
      </div>
    </div>
  );
}

type TipPayload = { name?: string; value?: number; color?: string; payload?: Record<string, unknown> }[];

function TipBox({ title, children }: { title?: ReactNode; children: ReactNode }) {
  return (
    <div className="max-w-64 rounded border border-line bg-surface px-3 py-2 text-xs shadow-dropdown">
      {title && <p className="mb-1 font-semibold text-ink">{title}</p>}
      {children}
    </div>
  );
}

function ValueTooltip({ active, payload, label, format }: { active?: boolean; payload?: TipPayload; label?: string; format: (v: number) => string }) {
  if (!active || !payload?.length) return null;
  return (
    <TipBox title={label ?? String(payload[0].payload?.name ?? "")}>
      {payload.map((p) => (
        <p key={p.name} className="flex items-center gap-2 text-ink-muted">
          <span aria-hidden="true" className="size-2 rounded-full" style={{ background: p.color }} />
          <span className="flex-1">{p.name}</span>
          <span className="font-semibold text-ink tabular-nums">{format(Number(p.value ?? 0))}</span>
        </p>
      ))}
    </TipBox>
  );
}

function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading business overview">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-28 animate-pulse rounded border border-line bg-control/60" />
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-3">
        <div className="h-80 animate-pulse rounded border border-line bg-control/60 xl:col-span-2" />
        <div className="h-80 animate-pulse rounded border border-line bg-control/60" />
      </div>
    </div>
  );
}
