"use client";

import { useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeftRight,
  Boxes,
  CheckCircle2,
  Clock,
  FileBarChart2,
  PackageCheck,
  Plus,
  QrCode,
  ShieldAlert,
  TrendingDown,
  UserCheck,
  Wallet,
} from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { useResource } from "@/hooks/use-resource";
import { assetPaths } from "@/features/assets/paths";
import { assetsApi } from "@/features/assets/services/assets.api";
import { fmtBdt } from "@/features/assets/types";

export default function AssetDashboardPage() {
  const [officeId, setOfficeId] = useState("");
  const [categoryId, setCategoryId] = useState("");

  const masters = useResource("asset-masters", () => assetsApi.masters());
  const overview = useResource(
    `asset-overview-${officeId}-${categoryId}`,
    () => assetsApi.overview({ officeId: officeId || undefined, categoryId: categoryId || undefined })
  );

  const data = overview.data;
  const kpis = data?.kpis;

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-4 text-ink">
      {/* Header + Filters + Quick Actions */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-ink">Asset Management Dashboard</h1>
          <p className="text-xs text-ink-muted">
            Centralized fixed asset valuation, custody overview, and operational alerts
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={officeId}
            onChange={(e) => setOfficeId(e.target.value)}
            className="h-8 rounded-md border border-line bg-surface px-2.5 text-xs text-ink shadow-2xs"
          >
            <option value="">All Branches / Offices</option>
            {(masters.data?.offices ?? []).map((o) => (
              <option key={o.id} value={o.id}>{o.name}</option>
            ))}
          </select>

          <select
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            className="h-8 rounded-md border border-line bg-surface px-2.5 text-xs text-ink shadow-2xs"
          >
            <option value="">All Categories</option>
            {(masters.data?.categories ?? []).map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>

          <Link
            href={`${assetPaths.registry}?create=1`}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 shadow-2xs"
          >
            <Plus className="size-3.5" /> Add New Asset
          </Link>
        </div>
      </div>

      {/* Quick Action Shortcuts */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
        {[
          { label: "Asset Requisitions", href: assetPaths.requisitions, icon: Boxes, color: "text-blue-600 bg-blue-50 dark:bg-blue-500/10" },
          { label: "Assign Asset", href: `${assetPaths.allocations}?create=1`, icon: UserCheck, color: "text-emerald-600 bg-emerald-50 dark:bg-emerald-500/10" },
          { label: "Transfer Asset", href: `${assetPaths.transfers}?create=1`, icon: ArrowLeftRight, color: "text-amber-600 bg-amber-50 dark:bg-amber-500/10" },
          { label: "QR / Barcode Labels", href: assetPaths.labels, icon: QrCode, color: "text-violet-600 bg-violet-50 dark:bg-violet-500/10" },
          { label: "Asset Reports", href: assetPaths.reports, icon: FileBarChart2, color: "text-rose-600 bg-rose-50 dark:bg-rose-500/10" },
        ].map((q) => (
          <Link
            key={q.href}
            href={q.href}
            className="flex items-center gap-2.5 rounded-lg border border-line/80 bg-surface p-2.5 shadow-2xs hover:border-blue-400 transition-colors"
          >
            <span className={`inline-flex size-8 items-center justify-center rounded-md ${q.color}`}>
              <q.icon className="size-4" />
            </span>
            <span className="text-xs font-semibold text-ink">{q.label}</span>
          </Link>
        ))}
      </div>

      {overview.loading ? (
        <div className="rounded-lg border border-line bg-surface py-16 text-center">
          <Spinner label="Loading asset dashboard..." />
        </div>
      ) : (
        <>
          {/* KPI Grid (8 Cards matching Spec Section 03) */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard label="Total Assets" value={String(kpis?.totalAssets ?? 0)} icon={Boxes} tone="blue" />
            <KpiCard label="Acquisition Cost" value={fmtBdt(kpis?.acquisitionCost ?? 0)} icon={Wallet} tone="slate" />
            <KpiCard label="Net Book Value" value={fmtBdt(kpis?.netBookValue ?? 0)} icon={CheckCircle2} tone="emerald" />
            <KpiCard label="Accumulated Depreciation" value={fmtBdt(kpis?.accumulatedDepreciation ?? 0)} icon={TrendingDown} tone="amber" />

            <KpiCard label="Allocated Assets" value={String(kpis?.allocatedAssets ?? 0)} icon={UserCheck} tone="indigo" />
            <KpiCard label="Available Assets" value={String(kpis?.availableAssets ?? 0)} icon={PackageCheck} tone="teal" />
            <KpiCard label="In Transit" value={String(kpis?.inTransitAssets ?? 0)} icon={ArrowLeftRight} tone="amber" />
            <KpiCard label="Damaged / Unserviceable" value={String(kpis?.damagedAssets ?? 0)} icon={AlertTriangle} tone="rose" />
          </div>

          {/* Analytics Row */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            {/* Category Distribution */}
            <div className="rounded-lg border border-line/80 bg-surface p-4 shadow-2xs lg:col-span-2">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-bold text-ink">Asset Distribution by Category</h2>
                <Link href={assetPaths.categories} className="text-xs font-medium text-blue-600 hover:underline">
                  Manage Categories
                </Link>
              </div>
              {data?.byCategory?.length ? (
                <div className="space-y-3">
                  {data.byCategory.map((c) => (
                    <div key={c.name} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-ink">{c.name}</span>
                        <span className="text-ink-muted tabular-nums">
                          {c.count} assets ({c.pct}%) · <strong className="text-ink">{fmtBdt(c.value)}</strong>
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-control">
                        <div
                          className="h-full rounded-full bg-blue-600 transition-all"
                          style={{ width: `${Math.max(4, c.pct)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="py-10 text-center text-xs text-ink-faint">
                  No assets registered yet. Click &ldquo;Add New Asset&rdquo; to register your first asset.
                </p>
              )}
            </div>

            {/* Alerts & Notifications */}
            <div className="rounded-lg border border-line/80 bg-surface p-4 shadow-2xs">
              <h2 className="mb-3 text-sm font-bold text-ink">Alerts &amp; Notifications</h2>
              <div className="space-y-2.5 text-xs">
                <AlertRow
                  icon={ShieldAlert}
                  label="Warranty expiring within 30 days"
                  count={data?.alerts.warrantyExpiring30d ?? 0}
                  href={assetPaths.warrantyInsurance}
                  tone="amber"
                />
                <AlertRow
                  icon={ShieldAlert}
                  label="Insurance expiring within 30 days"
                  count={data?.alerts.insuranceExpiring30d ?? 0}
                  href={assetPaths.warrantyInsurance}
                  tone="amber"
                />
                <AlertRow
                  icon={Clock}
                  label="Overdue asset returns"
                  count={data?.alerts.overdueReturns ?? 0}
                  href={assetPaths.returns}
                  tone="rose"
                />
                <AlertRow
                  icon={ArrowLeftRight}
                  label="Pending asset transfers"
                  count={data?.alerts.pendingTransfers ?? 0}
                  href={assetPaths.transfers}
                  tone="blue"
                />
              </div>
            </div>
          </div>

          {/* Recent Activity Log */}
          <div className="rounded-lg border border-line/80 bg-surface p-4 shadow-2xs">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-bold text-ink">Recent Asset Activity</h2>
              <Link href={assetPaths.registry} className="text-xs font-medium text-blue-600 hover:underline">
                View All Assets
              </Link>
            </div>
            {data?.recentActivities?.length ? (
              <div className="divide-y divide-line/60">
                {data.recentActivities.map((log) => (
                  <div key={log.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-blue-50 dark:bg-blue-500/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-blue-700 dark:text-blue-300">
                        {log.action}
                      </span>
                      <Link href={assetPaths.assetDetail(log.assetId)} className="font-semibold text-ink hover:text-blue-600">
                        {log.assetTag}
                      </Link>
                      <span className="text-ink-muted">{log.description}</span>
                    </div>
                    <span className="text-[11px] text-ink-faint">
                      {log.actorName ? `${log.actorName} · ` : ""}
                      {new Date(log.createdAt).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="py-6 text-center text-xs text-ink-faint">No recent asset activity yet.</p>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function KpiCard({
  label,
  value,
  icon: Icon,
  tone,
}: {
  label: string;
  value: string;
  icon: React.ComponentType<{ className?: string }>;
  tone: "blue" | "slate" | "emerald" | "amber" | "indigo" | "teal" | "rose";
}) {
  const toneMap = {
    blue: "bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-400",
    slate: "bg-slate-100 text-slate-700 dark:bg-slate-500/10 dark:text-slate-300",
    emerald: "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400",
    amber: "bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-400",
    indigo: "bg-indigo-50 text-indigo-600 dark:bg-indigo-500/10 dark:text-indigo-400",
    teal: "bg-teal-50 text-teal-600 dark:bg-teal-500/10 dark:text-teal-400",
    rose: "bg-rose-50 text-rose-600 dark:bg-rose-500/10 dark:text-rose-400",
  };

  return (
    <div className="rounded-lg border border-line/80 bg-surface p-3.5 shadow-2xs flex items-center justify-between">
      <div>
        <p className="text-[11px] font-medium text-ink-muted">{label}</p>
        <p className="mt-1 text-xl font-bold text-ink tabular-nums">{value}</p>
      </div>
      <span className={`inline-flex size-10 items-center justify-center rounded-lg ${toneMap[tone]}`}>
        <Icon className="size-5" />
      </span>
    </div>
  );
}

function AlertRow({
  icon: Icon,
  label,
  count,
  href,
  tone,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  count: number;
  href: string;
  tone: "amber" | "rose" | "blue";
}) {
  const badge = {
    amber: "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300",
    rose: "bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-300",
    blue: "bg-blue-100 text-blue-800 dark:bg-blue-500/20 dark:text-blue-300",
  };
  return (
    <Link
      href={href}
      className="flex items-center justify-between rounded-md border border-line/70 px-3 py-2 hover:bg-control transition-colors"
    >
      <span className="flex items-center gap-2 text-ink">
        <Icon className="size-3.5 text-ink-muted" />
        <span>{label}</span>
      </span>
      <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${badge[tone]}`}>
        {String(count).padStart(2, "0")}
      </span>
    </Link>
  );
}
