"use client";

import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronDown,
  RefreshCw,
} from "lucide-react";
import {
  Area,
  AreaChart,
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
import { fetchApi } from "@/lib/api";
import { formatCurrency } from "@/lib/utils";
import { DashboardAnalytics } from "@bridgeone/contracts";
import { NativeDateInput } from "@/components/ui/date-input";

const PALETTE = ["#ff3b5c", "#10b981", "#f59e0b", "#06b6d4", "#0088ff", "#8b5cf6"];

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const days = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${v} Days`);

interface PieLabelProps {
  cx?: number;
  cy?: number;
  midAngle?: number;
  innerRadius?: number;
  outerRadius?: number;
  percent?: number;
}

function renderPiePercentLabel({
  cx = 0,
  cy = 0,
  midAngle = 0,
  innerRadius = 0,
  outerRadius = 0,
  percent = 0,
}: PieLabelProps) {
  if (percent < 0.06) return null;
  const radian = Math.PI / 180;
  const radius = innerRadius + (outerRadius - innerRadius) * 0.5;
  const x = cx + radius * Math.cos(-midAngle * radian);
  const y = cy + radius * Math.sin(-midAngle * radian);

  return (
    <text
      x={x}
      y={y}
      fill="#ffffff"
      textAnchor="middle"
      dominantBaseline="central"
      className="pointer-events-none text-[12px] font-bold"
    >
      {`${(percent * 100).toFixed(1)}%`}
    </text>
  );
}

export default function PurchaseDashboardPage() {
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  // Office filter: "" = all offices the user may see.
  const [officeId, setOfficeId] = useState("");
  const { data: offices = [] } = useQuery<{ id: string; name: string }[]>({ queryKey: ["offices"], queryFn: () => fetchApi("/master/offices") });
  const [typeMode, setTypeMode] = useState<"freq" | "val">("freq");
  const [supplierMode, setSupplierMode] = useState<"freq" | "val">("freq");
  const [itemMode, setItemMode] = useState<"freq" | "val">("freq");
  const [periodUnit, setPeriodUnit] = useState<"Month" | "Quarter">("Month");
  const [periodYear, setPeriodYear] = useState(String(new Date().getFullYear()));

  const { data, refetch } = useQuery<DashboardAnalytics>({
    queryKey: ["purchaseDashboard", fromDate, toDate, officeId],
    queryFn: () => {
      const params = new URLSearchParams();
      if (officeId) params.append("officeId", officeId);
      if (fromDate) params.append("fromDate", fromDate);
      if (toDate) params.append("toDate", toDate);
      return fetchApi(`/purchase/dashboard?${params.toString()}`);
    },
  });

  const typeChartData = useMemo(() => {
    const raw = data?.typeWisePurchase ?? [];
    return raw.map((item, idx) => ({
      name: item.name,
      value: typeMode === "freq" ? item.value : item.amount,
      color: PALETTE[idx % PALETTE.length],
    }));
  }, [data, typeMode]);

  const warehouseChartData = useMemo(() => {
    const raw = data?.warehouseWisePurchase ?? [];
    const whPalette = ["#0088ff", "#10b981", "#f59e0b", "#ff3b5c"];
    return raw.map((w, idx) => ({
      name: w.warehouse,
      value: w.amount,
      color: whPalette[idx % whPalette.length],
    }));
  }, [data]);

  // Years that have spend, plus the current one.
  const expenditureYears = useMemo(() => {
    const years = new Set((data?.monthlyExpenditure ?? []).map((m) => m.month.slice(0, 4)));
    years.add(String(new Date().getFullYear()));
    return [...years].sort().reverse();
  }, [data]);

  // Spend of the chosen year, per month or per quarter (months without orders show 0).
  const monthlyExpenditureData = useMemo(() => {
    const byMonth = new Map((data?.monthlyExpenditure ?? []).map((m) => [m.month, m.expenditure]));
    const months = MONTH_NAMES.map((name, i) => ({
      month: `${name} ${periodYear.slice(2)}`,
      expenditure: byMonth.get(`${periodYear}-${String(i + 1).padStart(2, "0")}`) ?? 0,
    }));
    if (periodUnit === "Month") return months;
    return [0, 1, 2, 3].map((q) => ({
      month: `Q${q + 1} ${periodYear.slice(2)}`,
      expenditure: months.slice(q * 3, q * 3 + 3).reduce((s, m) => s + m.expenditure, 0),
    }));
  }, [data, periodUnit, periodYear]);

  const supplierClassification = useMemo(() => {
    const suppliers = data?.topSuppliers ?? [];
    const total = suppliers.length;
    if (total === 0) {
      return [
        {
          name: "Short",
          count: 0,
          percent: "0%",
          color: "#38bdf8",
          bg: "bg-sky-50 dark:bg-sky-950/40",
          text: "text-sky-700 dark:text-sky-300",
        },
        {
          name: "Medium",
          count: 0,
          percent: "0%",
          color: "#e06655",
          bg: "bg-rose-50 dark:bg-rose-950/40",
          text: "text-rose-700 dark:text-rose-300",
        },
        {
          name: "Long",
          count: 0,
          percent: "0%",
          color: "#16a34a",
          bg: "bg-emerald-50 dark:bg-emerald-950/40",
          text: "text-emerald-700 dark:text-emerald-300",
        },
      ];
    }

    const shortCount = suppliers.filter((s) => s.totalSpend < 100000).length;
    const mediumCount = suppliers.filter(
      (s) => s.totalSpend >= 100000 && s.totalSpend <= 500000,
    ).length;
    const longCount = suppliers.filter((s) => s.totalSpend > 500000).length;

    return [
      {
        name: "Short",
        count: shortCount,
        percent: `${Math.round((shortCount / total) * 100)}%`,
        color: "#38bdf8",
        bg: "bg-sky-50 dark:bg-sky-950/40",
        text: "text-sky-700 dark:text-sky-300",
      },
      {
        name: "Medium",
        count: mediumCount,
        percent: `${Math.round((mediumCount / total) * 100)}%`,
        color: "#e06655",
        bg: "bg-rose-50 dark:bg-rose-950/40",
        text: "text-rose-700 dark:text-rose-300",
      },
      {
        name: "Long",
        count: longCount,
        percent: `${Math.round((longCount / total) * 100)}%`,
        color: "#16a34a",
        bg: "bg-emerald-50 dark:bg-emerald-950/40",
        text: "text-emerald-700 dark:text-emerald-300",
      },
    ];
  }, [data]);

  const topSuppliers = useMemo(() => {
    const raw = data?.topSuppliers ?? [];
    return raw.slice(0, 10).map((s) => ({
      name: s.supplier,
      freq: s.poCount,
      val: s.totalSpend,
    }));
  }, [data]);

  const topItems = useMemo(() => {
    const raw = data?.topPurchasedItems ?? [];
    return raw.slice(0, 10).map((it) => ({
      name: it.item,
      freq: it.orders ?? 0,
      val: it.amount,
    }));
  }, [data]);

  // Requisitions waiting for approval.
  const pendingOrdersCount = data?.kpis?.pendingApprovals ?? 0;
  const pendingOrdersAmount = useMemo(() => {
    return (data?.pendingApprovalItems ?? []).reduce(
      (sum, item) => sum + (item.amount || 0),
      0,
    );
  }, [data]);

  // Open orders and the value of the goods still to arrive.
  const insights = data?.insights;
  const pendingReceiveCount = insights?.pendingReceipt.orders ?? 0;
  const pendingReceiveAmount = insights?.pendingReceipt.amount ?? 0;
  const overdueReceiveCount = insights?.pendingReceipt.overdueOrders ?? 0;

  // Invoices paid or not yet due, of all invoices of the period.
  const invoiceCount = insights?.payments.invoices ?? 0;
  const overdueInvoices = insights?.payments.overdue ?? 0;
  const onTimePaymentRate = insights?.payments.onTimeRate == null ? "—" : `${insights.payments.onTimeRate.toFixed(1)}%`;

  // Average days between the stages, measured from the documents.
  const cycleSteps = useMemo(() => {
    const c = insights?.cycle;
    return [
      { label: "Requisition", daysAfter: days(c?.approvalDays) },
      { label: "Approval", daysAfter: days(c?.orderDays) },
      { label: "Purchase Order", daysAfter: days(c?.deliveryDays) },
      { label: "Goods Received", daysAfter: days(c?.paymentDays) },
      { label: "Payment", daysAfter: null },
    ];
  }, [insights]);

  return (
    <div className="min-h-screen bg-canvas dark:bg-slate-950 p-3 sm:p-5 space-y-4 text-ink dark:text-slate-100">
      {/* 1. Top Date Filter Bar */}
      <div className="rounded border border-line dark:border-slate-800 bg-surface dark:bg-slate-900 px-4 py-3 shadow-2xs">
        <div className="grid grid-cols-1 sm:grid-cols-12 items-end gap-3">
          <div className="sm:col-span-4 flex flex-col gap-1">
            <label htmlFor="purchase-dashboard-office" className="text-[12px] font-medium text-ink-faint dark:text-slate-400">
              Office
            </label>
            <select
              id="purchase-dashboard-office"
              value={officeId}
              onChange={(e) => setOfficeId(e.target.value)}
              className="h-8 w-full border-b border-line-strong dark:border-slate-700 bg-transparent px-1 text-xs text-ink-muted dark:text-slate-200 focus:border-blue-600 focus:outline-none"
            >
              <option value="">All offices</option>
              {offices.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-3 flex flex-col gap-1">
            <label className="text-[12px] font-medium text-ink-faint dark:text-slate-400">
              From Date
            </label>
            <div className="relative flex items-center">
              <NativeDateInput
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="h-8 w-full border-b border-line-strong dark:border-slate-700 bg-transparent px-1 pr-6 text-xs text-ink-muted dark:text-slate-200 focus:border-blue-600 focus:outline-none"
              />
              <CalendarIcon className="pointer-events-none absolute right-1.5 size-3.5 text-ink-faint" />
            </div>
          </div>

          <div className="sm:col-span-3 flex flex-col gap-1">
            <label className="text-[12px] font-medium text-ink-faint dark:text-slate-400">
              To Date
            </label>
            <div className="relative flex items-center">
              <NativeDateInput
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="h-8 w-full border-b border-line-strong dark:border-slate-700 bg-transparent px-1 pr-6 text-xs text-ink-muted dark:text-slate-200 focus:border-blue-600 focus:outline-none"
              />
              <CalendarIcon className="pointer-events-none absolute right-1.5 size-3.5 text-ink-faint" />
            </div>
          </div>

          <div className="sm:col-span-2 flex items-center">
            <button
              type="button"
              onClick={() => refetch()}
              className="h-7 rounded bg-[#0d6efd] hover:bg-[#0b5ed7] px-4 text-[12px] font-semibold text-white shadow-2xs transition-colors cursor-pointer"
            >
              View
            </button>
          </div>
        </div>
      </div>

      {/* 2. Row 1: Type Wise Purchase | Warehouse Wise Purchase | Pending List */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Type Wise Purchase */}
        <div className="rounded border border-line dark:border-slate-800 bg-surface dark:bg-slate-900 p-4 shadow-2xs flex flex-col justify-between min-h-[270px]">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-ink dark:text-slate-100">
              Type Wise Purchase
            </h3>
            <div className="inline-flex rounded overflow-hidden border border-[#0d6efd]">
              <button
                type="button"
                onClick={() => setTypeMode("freq")}
                className={`px-2.5 py-0.5 text-[11px] font-semibold cursor-pointer transition-colors ${
                  typeMode === "freq"
                    ? "bg-[#0d6efd] text-white"
                    : "bg-surface dark:bg-slate-900 text-primary"
                }`}
              >
                Freq.
              </button>
              <button
                type="button"
                onClick={() => setTypeMode("val")}
                className={`px-2.5 py-0.5 text-[11px] font-semibold cursor-pointer transition-colors ${
                  typeMode === "val"
                    ? "bg-[#0d6efd] text-white"
                    : "bg-surface dark:bg-slate-900 text-primary"
                }`}
              >
                Val.
              </button>
            </div>
          </div>

          <div className="h-44 w-full my-1 flex items-center justify-center">
            {typeChartData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Tooltip
                    formatter={(val) => [
                      val,
                      typeMode === "freq" ? "Frequency" : "Value",
                    ]}
                  />
                  <Pie
                    data={typeChartData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    outerRadius={72}
                    label={renderPiePercentLabel}
                    labelLine={false}
                  >
                    {typeChartData.map((entry, index) => (
                      <Cell
                        key={`type-${index}`}
                        fill={entry.color}
                        stroke="#ffffff"
                        strokeWidth={1}
                      />
                    ))}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <span className="text-xs text-ink-faint">No data available</span>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] text-ink-muted dark:text-slate-400 min-h-4">
            {typeChartData.map((item) => (
              <span key={item.name} className="inline-flex items-center gap-1">
                <span
                  className="size-2 rounded-full shrink-0"
                  style={{ backgroundColor: item.color }}
                />
                <span>{item.name}</span>
              </span>
            ))}
          </div>
        </div>

        {/* Warehouse Wise Purchase */}
        <div className="rounded border border-line dark:border-slate-800 bg-surface dark:bg-slate-900 p-4 shadow-2xs flex flex-col justify-between min-h-[270px]">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-ink dark:text-slate-100">
              Warehouse Wise Purchase
            </h3>
          </div>

          <div className="h-44 w-full my-1 flex items-center justify-center">
            {warehouseChartData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Tooltip />
                  <Pie
                    data={warehouseChartData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    outerRadius={72}
                    label={renderPiePercentLabel}
                    labelLine={false}
                  >
                    {warehouseChartData.map((entry, index) => (
                      <Cell
                        key={`wh-${index}`}
                        fill={entry.color}
                        stroke="#ffffff"
                        strokeWidth={1}
                      />
                    ))}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <span className="text-xs text-ink-faint">No data available</span>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] text-ink-muted dark:text-slate-400 min-h-4">
            {warehouseChartData.map((item) => (
              <span key={item.name} className="inline-flex items-center gap-1">
                <span
                  className="size-2 rounded-full shrink-0"
                  style={{ backgroundColor: item.color }}
                />
                <span>{item.name}</span>
              </span>
            ))}
          </div>
        </div>

        {/* Pending List */}
        <div className="rounded border border-line dark:border-slate-800 bg-surface dark:bg-slate-900 p-4 shadow-2xs flex flex-col justify-between min-h-[270px]">
          <div>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-bold text-ink dark:text-slate-100">
                Pending List
              </h3>
              <button
                type="button"
                onClick={() => refetch()}
                title="Refresh"
                aria-label="Refresh pending list"
                className="inline-flex size-6 items-center justify-center rounded text-ink-faint hover:text-ink-muted dark:hover:text-slate-200 cursor-pointer"
              >
                <RefreshCw className="size-3.5" />
              </button>
            </div>

            <ul className="space-y-3 text-[12px] text-ink-muted dark:text-slate-300 pl-3 list-disc">
              <li>
                <div className="font-semibold text-ink dark:text-slate-100">
                  Requisitions Awaiting Approval
                </div>
                <div className="text-[11.5px] text-ink-faint dark:text-slate-400 pl-2">
                  Total Number :{" "}
                  <span className="font-semibold text-ink-muted dark:text-slate-200">
                    {pendingOrdersCount}
                  </span>
                </div>
                <div className="text-[11.5px] text-ink-faint dark:text-slate-400 pl-2">
                  Total Amount :{" "}
                  <span className="font-semibold text-ink-muted dark:text-slate-200">
                    {formatCurrency(pendingOrdersAmount)}
                  </span>
                </div>
              </li>
              <li>
                <div className="font-semibold text-ink dark:text-slate-100">
                  Goods Pending Receipt
                </div>
                <div className="text-[11.5px] text-ink-faint dark:text-slate-400 pl-2">
                  Open Orders :{" "}
                  <span className="font-semibold text-ink-muted dark:text-slate-200">
                    {pendingReceiveCount}
                  </span>
                  {overdueReceiveCount > 0 && (
                    <span className="ml-1 font-semibold text-rose-600 dark:text-rose-400">({overdueReceiveCount} overdue)</span>
                  )}
                </div>
                <div className="text-[11.5px] text-ink-faint dark:text-slate-400 pl-2">
                  Value To Arrive :{" "}
                  <span className="font-semibold text-ink-muted dark:text-slate-200">
                    {formatCurrency(pendingReceiveAmount)}
                  </span>
                </div>
              </li>
              <li>
                <div className="font-semibold text-ink dark:text-slate-100">
                  Supplier Dues
                </div>
                <div className="text-[11.5px] text-ink-faint dark:text-slate-400 pl-2">
                  Outstanding :{" "}
                  <span className="font-semibold text-ink-muted dark:text-slate-200">
                    {formatCurrency(data?.kpis?.totalOutstandingAmount ?? 0)}
                  </span>
                </div>
              </li>
            </ul>
          </div>
        </div>
      </div>

      {/* 3. Row 2: On-Time Payment (Rate) | Avg. Procurement Cycle time (in days) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* On-Time Payment (Rate) */}
        <div className="lg:col-span-4 rounded border border-line dark:border-slate-800 bg-surface dark:bg-slate-900 p-4 shadow-2xs flex flex-col justify-between min-h-[190px]">
          <div>
            <h3 className="text-xs font-bold text-ink dark:text-slate-100 mb-3">
              On-Time Payment (Rate)
            </h3>
            <div className="flex items-center gap-2 my-2">
              <CheckCircle2 className="size-6 text-emerald-500 shrink-0" />
              <span className="text-xl font-extrabold text-ink dark:text-slate-100">
                {onTimePaymentRate}
              </span>
            </div>
            <ul className="space-y-1 text-[12px] text-ink-muted dark:text-slate-400 mt-3 pl-3 list-disc">
              <li>
                Paid or not yet due :{" "}
                <span className="font-semibold text-ink dark:text-slate-200">
                  {invoiceCount - overdueInvoices} of {invoiceCount}
                </span>
              </li>
              <li>
                Overdue invoices :{" "}
                <span className="font-semibold text-ink dark:text-slate-200">
                  {overdueInvoices}
                  {overdueInvoices > 0 && ` (${formatCurrency(insights?.payments.overdueAmount ?? 0)})`}
                </span>
              </li>
            </ul>
          </div>
        </div>

        {/* Avg. Procurement Cycle time (in days) */}
        <div className="lg:col-span-8 rounded border border-line dark:border-slate-800 bg-surface dark:bg-slate-900 p-4 shadow-2xs flex flex-col justify-between min-h-[190px]">
          <h3 className="text-xs font-bold text-ink dark:text-slate-100">
            Avg. Procurement Cycle time (in days)
          </h3>

          <div className="flex items-center justify-center overflow-x-auto py-3">
            <div className="flex items-center min-w-max">
              {cycleSteps.map((step, index) => (
                <React.Fragment key={step.label}>
                  {/* Small green status node */}
                  <div className="flex flex-col items-center">
                    <div className="flex size-10 items-center justify-center rounded-full bg-hover/80 dark:bg-slate-800 p-1.5">
                      <div className="size-6 rounded-full bg-[#00a619]" />
                    </div>
                    <span className="mt-1 text-[11px] font-medium text-ink-muted dark:text-slate-400 max-w-[72px] text-center leading-tight">
                      {step.label}
                    </span>
                  </div>

                  {/* Connecting line + Large Day Circle */}
                  {step.daysAfter && (
                    <>
                      <div className="h-0.5 w-3 sm:w-5 bg-line-strong dark:bg-slate-700 -mt-4" />
                      <div
                        className="flex size-24 sm:size-28 shrink-0 items-center justify-center rounded-full bg-control dark:bg-slate-800 text-ink dark:text-slate-100 shadow-inner -mt-4"
                        title={`Step ${index + 1}`}
                      >
                        <span className="text-sm sm:text-base font-semibold tracking-tight">
                          {step.daysAfter}
                        </span>
                      </div>
                      <div className="h-0.5 w-3 sm:w-5 bg-line-strong dark:bg-slate-700 -mt-4" />
                    </>
                  )}
                </React.Fragment>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* 4. Row 3: Purchase Expenditure | Avg. Procurement Cost: Smaller Classification */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Purchase Expenditure */}
        <div className="rounded border border-line dark:border-slate-800 bg-surface dark:bg-slate-900 p-4 shadow-2xs flex flex-col justify-between min-h-[260px]">
          <div className="flex items-start justify-between mb-2">
            <div>
              <h3 className="text-xs font-bold text-ink dark:text-slate-100">
                Purchase Expenditure
              </h3>
              <span className="text-[11px] text-ink-faint">
                {periodYear}, per {periodUnit.toLowerCase()} (purchase order value)
              </span>
            </div>

            <div className="flex items-center gap-2">
              <div className="relative flex items-center border-b border-line-strong dark:border-slate-700 pb-0.5">
                <select
                  value={periodUnit}
                  onChange={(e) => setPeriodUnit(e.target.value as "Month" | "Quarter")}
                  aria-label="Group by"
                  className="appearance-none bg-transparent pr-4 text-[12px] text-ink-muted dark:text-slate-300 focus:outline-none cursor-pointer"
                >
                  <option value="Month">Month</option>
                  <option value="Quarter">Quarter</option>
                </select>
                <ChevronDown className="pointer-events-none absolute right-0 size-3 text-ink-faint" />
              </div>

              <div className="relative flex items-center border-b border-line-strong dark:border-slate-700 pb-0.5">
                <select
                  value={periodYear}
                  onChange={(e) => setPeriodYear(e.target.value)}
                  aria-label="Year"
                  className="appearance-none bg-transparent pr-4 text-[12px] text-ink-muted dark:text-slate-300 focus:outline-none cursor-pointer"
                >
                  {expenditureYears.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-0 size-3 text-ink-faint" />
              </div>
            </div>
          </div>

          <div className="h-48 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={monthlyExpenditureData}
                margin={{ top: 10, right: 10, left: 0, bottom: 0 }}
              >
                <defs>
                  <linearGradient id="purchaseExpFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0088ff" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#0088ff" stopOpacity={0.05} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                <XAxis dataKey="month" tick={{ fontSize: 10, fill: "#64748b" }} />
                <YAxis tick={{ fontSize: 10, fill: "#64748b" }} tickFormatter={(v) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))} />
                <Tooltip formatter={(v) => [formatCurrency(Number(v) || 0), "Spend"]} />
                <Area
                  type="monotone"
                  dataKey="expenditure"
                  stroke="#0088ff"
                  strokeWidth={2}
                  fillOpacity={1}
                  fill="url(#purchaseExpFill)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Avg. Procurement Cost: Smaller Classification */}
        <div className="rounded border border-line dark:border-slate-800 bg-surface dark:bg-slate-900 p-4 shadow-2xs flex flex-col justify-between min-h-[260px]">
          <div>
            <h3 className="text-xs font-bold text-ink dark:text-slate-100">
              Avg. Procurement Cost: Smaller Classification
            </h3>
            <span className="text-[11px] text-ink-faint">
              Top suppliers by spend — Short: under ৳1 lakh · Medium: ৳1–5 lakh · Long: over ৳5 lakh
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 items-center gap-4 my-auto py-2">
            <div className="sm:col-span-6 h-44">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={supplierClassification}
                  margin={{ top: 10, right: 10, left: -15, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                  <XAxis dataKey="name" tick={{ fontSize: 10, fill: "#64748b" }} />
                  <YAxis tick={{ fontSize: 10, fill: "#64748b" }} allowDecimals={false} />
                  <Tooltip />
                  <Bar dataKey="count" barSize={28}>
                    {supplierClassification.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
              <div className="flex items-center justify-center gap-3 text-[11px] text-ink-faint mt-1">
                {supplierClassification.map((item) => (
                  <span key={item.name} className="inline-flex items-center gap-1">
                    <span
                      className="size-2 inline-block"
                      style={{ backgroundColor: item.color }}
                    />
                    {item.name}
                  </span>
                ))}
              </div>
            </div>

            <div className="sm:col-span-6 space-y-2.5">
              {supplierClassification.map((item) => (
                <div
                  key={item.name}
                  className={`flex items-center justify-between rounded px-3 py-1.5 text-xs font-medium ${item.bg} ${item.text}`}
                >
                  <span>{item.name}</span>
                  <span className="font-bold">{item.percent}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* 5. Row 4: Top 10 Suppliers | Top 10 Items */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Top 10 Suppliers */}
        <div className="rounded border border-line dark:border-slate-800 bg-surface dark:bg-slate-900 p-4 shadow-2xs min-h-[120px]">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs font-bold text-ink dark:text-slate-100">
              Top 10 Suppliers
            </h3>
            <div className="inline-flex rounded overflow-hidden border border-[#0d6efd]">
              <button
                type="button"
                onClick={() => setSupplierMode("freq")}
                className={`px-2.5 py-0.5 text-[11px] font-semibold cursor-pointer transition-colors ${
                  supplierMode === "freq"
                    ? "bg-[#0d6efd] text-white"
                    : "bg-surface dark:bg-slate-900 text-primary"
                }`}
              >
                Freq.
              </button>
              <button
                type="button"
                onClick={() => setSupplierMode("val")}
                className={`px-2.5 py-0.5 text-[11px] font-semibold cursor-pointer transition-colors ${
                  supplierMode === "val"
                    ? "bg-[#0d6efd] text-white"
                    : "bg-surface dark:bg-slate-900 text-primary"
                }`}
              >
                Val.
              </button>
            </div>
          </div>

          {topSuppliers.length > 0 ? (
            <ol className="space-y-1.5 text-[12px] text-ink-muted dark:text-slate-300">
              {topSuppliers.map((supplier, idx) => (
                <li
                  key={supplier.name}
                  className="flex items-center justify-between gap-2"
                >
                  <span className="truncate">
                    {idx + 1}. {supplier.name}
                  </span>
                  <span className="font-mono text-[11.5px] font-semibold text-ink-faint dark:text-slate-400 shrink-0">
                    {supplierMode === "freq"
                      ? `${supplier.freq} Orders`
                      : `৳${supplier.val.toLocaleString("en-US")}`}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-xs text-ink-faint py-4 text-center">
              No data available
            </p>
          )}
        </div>

        {/* Top 10 Items */}
        <div className="rounded border border-line dark:border-slate-800 bg-surface dark:bg-slate-900 p-4 shadow-2xs min-h-[120px]">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs font-bold text-ink dark:text-slate-100">
              Top 10 Items
            </h3>
            <div className="inline-flex rounded overflow-hidden border border-[#0d6efd]">
              <button
                type="button"
                onClick={() => setItemMode("freq")}
                className={`px-2.5 py-0.5 text-[11px] font-semibold cursor-pointer transition-colors ${
                  itemMode === "freq"
                    ? "bg-[#0d6efd] text-white"
                    : "bg-surface dark:bg-slate-900 text-primary"
                }`}
              >
                Freq.
              </button>
              <button
                type="button"
                onClick={() => setItemMode("val")}
                className={`px-2.5 py-0.5 text-[11px] font-semibold cursor-pointer transition-colors ${
                  itemMode === "val"
                    ? "bg-[#0d6efd] text-white"
                    : "bg-surface dark:bg-slate-900 text-primary"
                }`}
              >
                Val.
              </button>
            </div>
          </div>

          {topItems.length > 0 ? (
            <ol className="space-y-1.5 text-[12px] text-ink-muted dark:text-slate-300">
              {topItems.map((item, idx) => (
                <li
                  key={item.name}
                  className="flex items-center justify-between gap-2"
                >
                  <span className="truncate">
                    {idx + 1}. {item.name}
                  </span>
                  <span className="font-mono text-[11.5px] font-semibold text-ink-faint dark:text-slate-400 shrink-0">
                    {itemMode === "freq"
                      ? `${item.freq} Orders`
                      : `৳${item.val.toLocaleString("en-US")}`}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-xs text-ink-faint py-4 text-center">
              No data available
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
