"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Building2, CheckCircle2, Landmark, RefreshCw, ShoppingBag, TrendingUp } from "lucide-react";

interface UnitSummary {
  businessUnitId: string;
  code: string;
  name: string;
  posSalesToday: number;
  posBillsToday: number;
  runningOrders: number;
  pendingApprovals: number;
  pendingPrs: number;
  pendingJournals: number;
  bankBalance: number;
}

interface ExecutiveSummary {
  date: string;
  totals: {
    posSalesToday: number;
    posBillsToday: number;
    runningOrders: number;
    pendingApprovals: number;
    bankBalance: number;
  };
  units: UnitSummary[];
}

const taka = (n: number) => `৳${Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function ExecutivePageView() {
  const [data, setData] = useState<ExecutiveSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function fetchSummary() {
    const res = await fetch("/api/executive/summary");
    const json = (await res.json()) as { data?: ExecutiveSummary; error?: string };
    if (!res.ok || !json.data) throw new Error(json.error || "Could not load executive summary.");
    return json.data;
  }

  async function load() {
    setLoading(true);
    setError("");
    try {
      setData(await fetchSummary());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load executive summary.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    fetch("/api/executive/summary")
      .then(async (res) => {
        const json = (await res.json()) as { data?: ExecutiveSummary; error?: string };
        if (!res.ok || !json.data) throw new Error(json.error || "Could not load executive summary.");
        if (active) setData(json.data);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : "Could not load executive summary.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink">Group Executive Dashboard</h1>
          <p className="text-sm text-ink-muted">Consolidated multi-company pulse with strict business-unit isolation ({data?.date ?? "Today"}).</p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-semibold text-ink hover:bg-control"
        >
          <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
      </div>

      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}

      {data && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-line bg-surface p-4">
              <div className="flex items-center justify-between text-xs font-medium text-ink-muted">
                <span>Group Bank Balance</span>
                <Landmark className="size-4 text-blue-600" />
              </div>
              <p className="mt-2 text-2xl font-bold tabular-nums text-ink">{taka(data.totals.bankBalance)}</p>
              <p className="mt-1 text-xs text-ink-muted">{data.units.length} active companies</p>
            </div>
            <div className="rounded-2xl border border-line bg-surface p-4">
              <div className="flex items-center justify-between text-xs font-medium text-ink-muted">
                <span>POS Sales Today</span>
                <TrendingUp className="size-4 text-emerald-600" />
              </div>
              <p className="mt-2 text-2xl font-bold tabular-nums text-emerald-700">{taka(data.totals.posSalesToday)}</p>
              <p className="mt-1 text-xs text-ink-muted">{data.totals.posBillsToday} bills settled</p>
            </div>
            <div className="rounded-2xl border border-line bg-surface p-4">
              <div className="flex items-center justify-between text-xs font-medium text-ink-muted">
                <span>Running POS Orders</span>
                <ShoppingBag className="size-4 text-amber-600" />
              </div>
              <p className="mt-2 text-2xl font-bold tabular-nums text-ink">{data.totals.runningOrders}</p>
              <p className="mt-1 text-xs text-ink-muted">Across all outlets</p>
            </div>
            <div className="rounded-2xl border border-line bg-surface p-4">
              <div className="flex items-center justify-between text-xs font-medium text-ink-muted">
                <span>Pending Approvals</span>
                <CheckCircle2 className="size-4 text-rose-600" />
              </div>
              <p className="mt-2 text-2xl font-bold tabular-nums text-rose-700">{data.totals.pendingApprovals}</p>
              <p className="mt-1 text-xs text-ink-muted">Requisitions & Journal Vouchers</p>
            </div>
          </div>

          <section className="overflow-hidden rounded-2xl border border-line bg-surface">
            <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
              <h2 className="flex items-center gap-2 text-sm font-bold text-ink">
                <Building2 className="size-4 text-ink-muted" /> Business Unit Breakdown
              </h2>
              <Link href="/pos" className="text-xs font-semibold text-blue-600 hover:underline">
                Open POS Hub →
              </Link>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-line bg-control/60 text-xs font-semibold text-ink-muted">
                  <tr>
                    <th className="px-4 py-3">Company / Unit</th>
                    <th className="px-4 py-3 text-right">POS Sales Today</th>
                    <th className="px-4 py-3 text-right">Bills</th>
                    <th className="px-4 py-3 text-right">Running Orders</th>
                    <th className="px-4 py-3 text-right">Bank Balance</th>
                    <th className="px-4 py-3 text-right">Pending Approvals</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data.units.map((u) => (
                    <tr key={u.businessUnitId} className="hover:bg-control/40">
                      <td className="px-4 py-3 font-semibold text-ink">
                        {u.name} <span className="ml-1 font-mono text-xs text-ink-faint">({u.code})</span>
                      </td>
                      <td className="px-4 py-3 text-right font-bold tabular-nums text-emerald-700">{taka(u.posSalesToday)}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-ink-muted">{u.posBillsToday}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-ink">{u.runningOrders}</td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums text-ink">{taka(u.bankBalance)}</td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        <span className={u.pendingApprovals > 0 ? "rounded-full bg-rose-50 px-2 py-0.5 text-xs font-bold text-rose-700" : "text-ink-faint"}>
                          {u.pendingApprovals}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
