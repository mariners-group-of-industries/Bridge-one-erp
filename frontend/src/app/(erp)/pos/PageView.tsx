"use client";

import React, { useState, useMemo } from "react";
import Link from "next/link";
import { useResource } from "@/hooks/use-resource";
import { dhakaToday } from "@/features/pos/lib/dhaka-date";
import { posApi } from "@/features/pos/services/pos.api";
import { paths } from "@/features/pos/paths";
import {
  Calendar as CalendarIcon,
  ChevronDown,
  RefreshCw,
  TrendingUp,
  ShoppingBag,
  Users,
  Monitor,
  ClipboardList,
  ChefHat,
  Smartphone,
  Wallet,
  Settings,
} from "lucide-react";
import { PageContainer, PageHead } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/section";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/cn";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { NativeDateInput } from "@/components/ui/date-input";

interface CounterStat {
  code: string;
  name: string;
  floor: string;
  freq: number;
  val: number;
  color: string;
}

interface PaymentStat {
  name: string;
  freq: number;
  val: number;
  color: string;
  badge: string;
}

interface ItemStat {
  rank: number;
  name: string;
  category: string;
  freq: number;
  val: number;
}

interface CustomerStat {
  rank: number;
  name: string;
  mobile: string;
  freq: number;
  val: number;
  tier: "Platinum" | "Gold" | "Silver";
}

const money = (n: number) => `${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} BDT`;
const THIS_YEAR = new Date().getFullYear();
const YEARS = [String(THIS_YEAR), String(THIS_YEAR - 1)];

export default function PosDashboardPage() {
  const toast = useToast();
  const [fromDate, setFromDate] = useState(`${new Date().toISOString().slice(0, 7)}-01`);
  const [toDate, setToDate] = useState(dhakaToday);
  const [counterMode, setCounterMode] = useState<"freq" | "val">("val");
  const [paymentMode, setPaymentMode] = useState<"freq" | "val">("val");
  const [itemMode, setItemMode] = useState<"freq" | "val">("val");
  const [customerMode, setCustomerMode] = useState<"freq" | "val">("val");
  const [periodUnit, setPeriodUnit] = useState<"Month" | "Quarter">("Month");
  const [periodYear, setPeriodYear] = useState(YEARS[0]);
  // Figures come from POS sales (completed, not voided) for the period applied with View.
  const [period, setPeriod] = useState({ from: fromDate, to: toDate });
  const dashboard = useResource(`pos-dashboard-${period.from}-${period.to}-${periodYear}`, () =>
    posApi.dashboard({ ...period, year: Number(periodYear) }),
  );
  const data = dashboard.data;
  const COUNTER_STATS: CounterStat[] = data?.counters ?? [];
  const PAYMENT_STATS: PaymentStat[] = data?.payments ?? [];
  const TOP_ITEMS: ItemStat[] = data?.topItems ?? [];
  const TOP_CUSTOMERS: CustomerStat[] = data?.topCustomers ?? [];
  const summary = data?.summary ?? { invoices: 0, gross: 0, vat: 0, discount: 0, net: 0 };

  const [aiQuery, setAiQuery] = useState("");
  const [aiSubmittedQuery, setAiSubmittedQuery] = useState("");
  const aiInsights = useResource(`pos-ai-${aiSubmittedQuery}`, () => posApi.aiInsights({ q: aiSubmittedQuery || undefined }));
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [autoPrBusy, setAutoPrBusy] = useState(false);
  const handleAutoReorder = async () => {
    setAutoPrBusy(true);
    try {
      const res = await fetch("/api/pos/reorder-requisition", { method: "POST" });
      const json = (await res.json()) as {
        data?: { created?: boolean; number?: string; itemCount?: number; message?: string };
        error?: string | { message?: string };
      };
      const failure = typeof json.error === "string" ? json.error : json.error?.message;
      if (!res.ok) throw new Error(failure || "Could not create the purchase requisition.");
      if (json.data?.created) toast.success(`Draft ${json.data.number} created (${json.data.itemCount} low-stock items).`);
      else toast.success(json.data?.message || "All stock levels are healthy.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create the purchase requisition.");
    } finally {
      setAutoPrBusy(false);
    }
  };

  const handleRefresh = () => {
    setIsRefreshing(true);
    dashboard.reload();
    setTimeout(() => setIsRefreshing(false), 400);
  };

  const handleApplyFilter = () => {
    if (!fromDate || !toDate || fromDate > toDate) {
      toast.error("Choose a valid date range.");
      return;
    }
    setPeriod({ from: fromDate, to: toDate });
  };

  // Chart data selection
  const chartData = useMemo(() => {
    return (periodUnit === "Quarter" ? data?.quarterly : data?.monthly) ?? [];
  }, [periodUnit, data]);

  // Aggregations
  // "|| 1" keeps the percentages at 0 instead of NaN when there are no sales.
  const totalCounterVal = COUNTER_STATS.reduce((acc, c) => acc + c.val, 0) || 1;
  const totalCounterFreq = COUNTER_STATS.reduce((acc, c) => acc + c.freq, 0) || 1;

  const totalPaymentVal = PAYMENT_STATS.reduce((acc, p) => acc + p.val, 0) || 1;
  const totalPaymentFreq = PAYMENT_STATS.reduce((acc, p) => acc + p.freq, 0) || 1;

  const maxItemVal = Math.max(1, ...TOP_ITEMS.map((i) => i.val));
  const maxItemFreq = Math.max(1, ...TOP_ITEMS.map((i) => i.freq));

  const maxCustVal = Math.max(1, ...TOP_CUSTOMERS.map((c) => c.val));
  const maxCustFreq = Math.max(1, ...TOP_CUSTOMERS.map((c) => c.freq));

  return (
    <PageContainer full className="space-y-4">
      <PageHead
        title="Point of Sale"
        subtitle="Counter performance, payment mix, and quick workspace access."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleAutoReorder()}
              loading={autoPrBusy}
              title="Create a draft purchase requisition for low-stock items"
            >
              Auto PR (Low Stock)
            </Button>
            <Button variant="secondary" size="sm" onClick={handleRefresh} title="Refresh dashboard">
              <RefreshCw className={cn("size-3.5", isRefreshing && "animate-spin text-primary")} /> Refresh
            </Button>
          </div>
        }
      />

      {/* 0. Quick Launch */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { href: paths.terminal, label: "Open Terminal", sub: "Orders, KOT & bills", icon: Monitor, primary: true },
          { href: paths.orders, label: "Running Orders", sub: "Tables, held & pre-bills", icon: ClipboardList },
          { href: paths.kitchen, label: "Kitchen Display", sub: "Live tokens & queue", icon: ChefHat },
          { href: paths.waiter, label: "Waiter & QR Menu", sub: "Mobile table ordering", icon: Smartphone },
          { href: paths.sessions, label: "Cash Sessions", sub: "Drawer & Z report", icon: Wallet },
          { href: paths.setup, label: "POS Setup", sub: "Tables, menu & offers", icon: Settings },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex items-center gap-3 rounded-xl border px-3.5 py-3 transition-colors",
                item.primary
                  ? "border-primary/40 bg-accent-soft/60 text-ink hover:bg-accent-soft"
                  : "border-line bg-surface text-ink hover:border-line-strong hover:bg-control/50",
              )}
            >
              <span
                className={cn(
                  "flex size-9 shrink-0 items-center justify-center rounded-lg",
                  item.primary ? "bg-primary text-primary-fg" : "bg-control text-ink-muted",
                )}
              >
                <Icon className="size-4" aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-[13px] font-semibold text-ink">{item.label}</span>
                <span className="block truncate text-xs text-ink-faint">{item.sub}</span>
              </span>
            </Link>
          );
        })}
      </div>

      {/* 1. Date Filter Bar */}
      <Card className="p-4">
        <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-12">
          <div className="flex flex-col gap-1 sm:col-span-5">
            <label className="text-xs font-medium text-ink-muted">From date</label>
            <div className="relative flex items-center">
              <NativeDateInput
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="h-9 w-full rounded-lg border border-line bg-control px-3 pr-8 text-xs text-ink focus:border-primary focus:bg-surface focus:outline-none"
              />
              <CalendarIcon className="pointer-events-none absolute right-2.5 size-3.5 text-ink-faint" />
            </div>
          </div>

          <div className="flex flex-col gap-1 sm:col-span-5">
            <label className="text-xs font-medium text-ink-muted">To date</label>
            <div className="relative flex items-center">
              <NativeDateInput
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="h-9 w-full rounded-lg border border-line bg-control px-3 pr-8 text-xs text-ink focus:border-primary focus:bg-surface focus:outline-none"
              />
              <CalendarIcon className="pointer-events-none absolute right-2.5 size-3.5 text-ink-faint" />
            </div>
          </div>

          <div className="flex items-center gap-2 sm:col-span-2">
            <Button variant="primary" className="h-9 flex-1" onClick={handleApplyFilter}>
              View
            </Button>
          </div>
        </div>
      </Card>

      {/* 2. Row 1: Counter Wise Sales | Payment Method Wise Sales | Collection Summary */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Counter Wise Sales */}
        <Card className="flex min-h-[270px] flex-col justify-between p-4">
          <div>
            <div className="mb-3 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-ink">Counter Wise Sales</h3>
                <span className="text-xs text-ink-faint">Terminal performance overview</span>
              </div>
              <div className="inline-flex rounded-lg border border-line bg-control p-0.5">
                <button
                  type="button"
                  onClick={() => setCounterMode("freq")}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                    counterMode === "freq" ? "bg-surface text-ink shadow-2xs" : "text-ink-muted hover:text-ink",
                  )}
                >
                  Freq.
                </button>
                <button
                  type="button"
                  onClick={() => setCounterMode("val")}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                    counterMode === "val" ? "bg-surface text-ink shadow-2xs" : "text-ink-muted hover:text-ink",
                  )}
                >
                  Val.
                </button>
              </div>
            </div>

            <div className="space-y-3 pt-1">
              {COUNTER_STATS.map((c) => {
                const percent =
                  counterMode === "val"
                    ? Math.round((c.val / totalCounterVal) * 100)
                    : Math.round((c.freq / totalCounterFreq) * 100);
                return (
                  <div key={c.code} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-1.5 font-medium text-ink">
                        <span>{c.name}</span>
                        <span className="text-ink-faint">({c.floor})</span>
                      </div>
                      <span className="font-semibold text-ink tabular-nums">
                        {counterMode === "val"
                          ? `${c.val.toLocaleString()} BDT (${percent}%)`
                          : `${c.freq} orders (${percent}%)`}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-control">
                      <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between border-t border-line pt-3 text-xs text-ink-muted">
            <span>Total across {COUNTER_STATS.length} counters</span>
            <span className="font-semibold text-ink tabular-nums">
              {counterMode === "val" ? `${totalCounterVal.toLocaleString()} BDT` : `${totalCounterFreq} orders`}
            </span>
          </div>
        </Card>

        {/* Payment Method Wise Sales */}
        <Card className="flex min-h-[270px] flex-col justify-between p-4">
          <div>
            <div className="mb-3 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-ink">Payment Method Wise Sales</h3>
                <span className="text-xs text-ink-faint">Tender breakdown</span>
              </div>
              <div className="inline-flex rounded-lg border border-line bg-control p-0.5">
                <button
                  type="button"
                  onClick={() => setPaymentMode("freq")}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                    paymentMode === "freq" ? "bg-surface text-ink shadow-2xs" : "text-ink-muted hover:text-ink",
                  )}
                >
                  Freq.
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentMode("val")}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                    paymentMode === "val" ? "bg-surface text-ink shadow-2xs" : "text-ink-muted hover:text-ink",
                  )}
                >
                  Val.
                </button>
              </div>
            </div>

            <div className="space-y-3 pt-1">
              {PAYMENT_STATS.map((p) => {
                const percent =
                  paymentMode === "val"
                    ? Math.round((p.val / totalPaymentVal) * 100)
                    : Math.round((p.freq / totalPaymentFreq) * 100);
                return (
                  <div key={p.name} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-ink">{p.name}</span>
                      <span className="font-semibold text-ink tabular-nums">
                        {paymentMode === "val"
                          ? `${p.val.toLocaleString()} BDT (${percent}%)`
                          : `${p.freq} txns (${percent}%)`}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-control">
                      <div className="h-full rounded-full bg-ink-muted" style={{ width: `${percent}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between border-t border-line pt-3 text-xs text-ink-muted">
            <span>Total collected</span>
            <span className="font-semibold text-ink tabular-nums">
              {paymentMode === "val" ? `${totalPaymentVal.toLocaleString()} BDT` : `${totalPaymentFreq} transactions`}
            </span>
          </div>
        </Card>

        {/* POS Collection Summary */}
        <Card className="flex min-h-[270px] flex-col justify-between p-4">
          <div>
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-ink">POS Collection Summary</h3>
            </div>

            <dl className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between border-b border-line pb-2">
                <dt className="text-ink-muted">Total POS Invoices</dt>
                <dd className="font-semibold text-ink tabular-nums">{summary.invoices}</dd>
              </div>
              <div className="flex items-center justify-between border-b border-line pb-2">
                <dt className="text-ink-muted">Gross Amount</dt>
                <dd className="font-semibold text-ink tabular-nums">{money(summary.gross)}</dd>
              </div>
              <div className="flex items-center justify-between border-b border-line pb-2">
                <dt className="text-ink-muted">Total VAT</dt>
                <dd className="font-semibold text-success tabular-nums">+{money(summary.vat)}</dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-ink-muted">Total Discount</dt>
                <dd className="font-semibold text-danger tabular-nums">−{money(summary.discount)}</dd>
              </div>
            </dl>
          </div>

          <div className="mt-3 -mx-4 -mb-4 flex items-center justify-between rounded-b-xl border-t border-line bg-accent-soft/60 px-4 py-3 text-xs">
            <span className="font-medium text-accent-strong">Net Sales Realized</span>
            <span className="text-sm font-semibold text-accent-strong tabular-nums">{money(summary.net)}</span>
          </div>
        </Card>
      </div>

      {/* 3. Row 2: POS Sales Trend */}
      <Card className="flex min-h-[290px] flex-col justify-between p-4">
        <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-ink">POS Sales Revenue</h3>
              <span className="inline-flex items-center gap-1 rounded-md bg-success/10 px-2 py-0.5 text-xs font-medium text-success tabular-nums">
                <TrendingUp className="size-3.5" />
                {money((data?.monthly ?? []).reduce((t, m) => t + m.sales, 0))} in {periodYear}
              </span>
            </div>
            <span className="text-xs text-ink-faint">
              {periodUnit === "Quarter" ? "Quarterly breakdown" : "Monthly revenue trend"} ({periodYear})
            </span>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex items-center">
              <select
                value={periodUnit}
                onChange={(e) => setPeriodUnit(e.target.value as "Month" | "Quarter")}
                className="h-8 cursor-pointer appearance-none rounded-lg border border-line bg-control px-2.5 pr-7 text-xs text-ink focus:border-primary focus:outline-none"
              >
                <option value="Month">Month</option>
                <option value="Quarter">Quarter</option>
              </select>
              <ChevronDown className="pointer-events-none absolute right-2 size-3.5 text-ink-faint" />
            </div>

            <div className="relative flex items-center">
              <select
                value={periodYear}
                onChange={(e) => setPeriodYear(e.target.value)}
                className="h-8 cursor-pointer appearance-none rounded-lg border border-line bg-control px-2.5 pr-7 text-xs text-ink focus:border-primary focus:outline-none"
              >
                {YEARS.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2 size-3.5 text-ink-faint" />
            </div>
          </div>
        </div>

        <div className="h-52 w-full pt-2">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} margin={{ top: 10, right: 10, left: 10, bottom: 0 }}>
              <defs>
                <linearGradient id="posSalesFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--primary)" stopOpacity={0.22} />
                  <stop offset="95%" stopColor="var(--primary)" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--line)" />
              <XAxis dataKey="month" tick={{ fontSize: 11, fill: "var(--ink-faint)" }} />
              <YAxis tick={{ fontSize: 11, fill: "var(--ink-faint)" }} tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`} />
              <Tooltip
                formatter={(val) => [`${Number(val).toLocaleString()} BDT`, "Revenue"]}
                labelStyle={{ fontWeight: 600, color: "var(--ink)" }}
                contentStyle={{
                  backgroundColor: "var(--surface)",
                  borderRadius: 8,
                  border: "1px solid var(--line)",
                  fontSize: 12,
                  color: "var(--ink)",
                }}
              />
              <Area type="monotone" dataKey="sales" stroke="var(--primary)" strokeWidth={2} fillOpacity={1} fill="url(#posSalesFill)" />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </Card>

      {/* 4. Row 3: Top 10 Selling Items | Top 10 Customers */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Top 10 Items */}
        <Card className="p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShoppingBag className="size-4 text-ink-muted" />
              <h3 className="text-sm font-semibold text-ink">Top 10 Selling Items</h3>
            </div>
            <div className="inline-flex rounded-lg border border-line bg-control p-0.5">
              <button
                type="button"
                onClick={() => setItemMode("freq")}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  itemMode === "freq" ? "bg-surface text-ink shadow-2xs" : "text-ink-muted hover:text-ink",
                )}
              >
                Freq.
              </button>
              <button
                type="button"
                onClick={() => setItemMode("val")}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  itemMode === "val" ? "bg-surface text-ink shadow-2xs" : "text-ink-muted hover:text-ink",
                )}
              >
                Val.
              </button>
            </div>
          </div>

          <div className="divide-y divide-line">
            {TOP_ITEMS.map((item) => {
              const barWidth =
                itemMode === "val"
                  ? Math.round((item.val / maxItemVal) * 100)
                  : Math.round((item.freq / maxItemFreq) * 100);
              return (
                <div key={item.rank} className="flex items-center justify-between py-2.5 text-xs">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-control text-xs font-semibold text-ink-muted tabular-nums">
                      {item.rank}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-ink">{item.name}</p>
                      <p className="truncate text-xs text-ink-faint">{item.category}</p>
                    </div>
                  </div>

                  <div className="ml-3 flex shrink-0 flex-col items-end">
                    <span className="font-semibold text-ink tabular-nums">
                      {itemMode === "val" ? `${item.val.toLocaleString()} BDT` : `${item.freq} sold`}
                    </span>
                    <div className="mt-1 h-1 w-20 overflow-hidden rounded-full bg-control">
                      <div className="h-full rounded-full bg-primary" style={{ width: `${barWidth}%` }} />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>

        {/* Top 10 Customers */}
        <Card className="p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Users className="size-4 text-ink-muted" />
              <h3 className="text-sm font-semibold text-ink">Top 10 POS Customers</h3>
            </div>
            <div className="inline-flex rounded-lg border border-line bg-control p-0.5">
              <button
                type="button"
                onClick={() => setCustomerMode("freq")}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  customerMode === "freq" ? "bg-surface text-ink shadow-2xs" : "text-ink-muted hover:text-ink",
                )}
              >
                Freq.
              </button>
              <button
                type="button"
                onClick={() => setCustomerMode("val")}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  customerMode === "val" ? "bg-surface text-ink shadow-2xs" : "text-ink-muted hover:text-ink",
                )}
              >
                Val.
              </button>
            </div>
          </div>

          <div className="divide-y divide-line">
            {TOP_CUSTOMERS.map((cust) => {
              const barWidth =
                customerMode === "val"
                  ? Math.round((cust.val / maxCustVal) * 100)
                  : Math.round((cust.freq / maxCustFreq) * 100);
              return (
                <div key={cust.rank} className="flex items-center justify-between py-2.5 text-xs">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-control text-xs font-semibold text-ink-muted tabular-nums">
                      {cust.rank}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate font-semibold text-ink">{cust.name}</p>
                        <span
                          className={cn(
                            "rounded border px-1.5 py-px text-[11px] font-medium",
                            cust.tier === "Platinum"
                              ? "border-accent-line bg-accent-soft text-accent-strong"
                              : cust.tier === "Gold"
                                ? "border-warning/30 bg-warning/10 text-warning"
                                : "border-line bg-control text-ink-muted",
                          )}
                        >
                          {cust.tier}
                        </span>
                      </div>
                      <p className="truncate text-xs text-ink-faint">{cust.mobile}</p>
                    </div>
                  </div>

                  <div className="ml-3 flex shrink-0 flex-col items-end">
                    <span className="font-semibold text-ink tabular-nums">
                      {customerMode === "val" ? `${cust.val.toLocaleString()} BDT` : `${cust.freq} visits`}
                    </span>
                    <div className="mt-1 h-1 w-20 overflow-hidden rounded-full bg-control">
                      <div className="h-full rounded-full bg-success" style={{ width: `${barWidth}%` }} />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      </div>
      {/* 5. Advisory Business Intelligence (Data-Grounded, Non-Destructive) */}
      <Card className="p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-ink">Business Intelligence &amp; Customer Tiers</h3>
            <span className="text-xs text-ink-faint">Data-grounded advisory insights from live sales, stock &amp; recipes</span>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setAiSubmittedQuery(aiQuery.trim());
            }}
            className="flex items-center gap-2"
          >
            <input
              type="search"
              value={aiQuery}
              onChange={(e) => setAiQuery(e.target.value)}
              placeholder="Ask e.g. stock, margin, void, customer…"
              className="h-8 w-60 rounded-lg border border-line bg-control px-3 text-xs text-ink focus:border-primary focus:bg-surface focus:outline-none"
            />
            <Button type="submit" variant="secondary" size="sm">
              Ask
            </Button>
          </form>
        </div>

        {aiInsights.data?.answer && (
          <div className="mb-3 rounded-lg border border-accent-line bg-accent-soft/60 px-3 py-2 text-xs text-ink">
            <strong>Answer:</strong> {aiInsights.data.answer}
          </div>
        )}

        {aiInsights.data && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {aiInsights.data.insights.map((ins) => (
              <div
                key={ins.id}
                className={cn(
                  "rounded-lg border p-3 text-xs",
                  ins.severity === "warning"
                    ? "border-warning/40 bg-warning/5"
                    : ins.severity === "positive"
                      ? "border-success/40 bg-success/5"
                      : "border-line bg-canvas/60",
                )}
              >
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="font-semibold text-ink">{ins.title}</span>
                  <span className="rounded bg-control px-1.5 py-px text-[11px] font-medium text-ink-muted">{ins.category}</span>
                </div>
                <p className="text-ink-muted">{ins.summary}</p>
                <p className="mt-1 text-[11px] text-ink-faint">{ins.evidence}</p>
                <p className="mt-1.5 font-medium text-ink">Suggested: {ins.recommendation}</p>
              </div>
            ))}
          </div>
        )}
      </Card>
    </PageContainer>
  );
}
