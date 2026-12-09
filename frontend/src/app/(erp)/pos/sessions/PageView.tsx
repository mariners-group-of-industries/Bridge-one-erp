"use client";

import { useCallback, useEffect, useState } from "react";
import { Eye, Loader2, Printer, Wallet } from "lucide-react";
import { NativeDateInput } from "@/components/ui/date-input";
import { Dialog } from "@/components/ui/dialog";
import { dhakaToday } from "@/features/pos/lib/dhaka-date";
import { useToast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { posApi } from "@/features/pos/services/pos.api";
import { posOrdersApi } from "@/features/pos/services/pos-orders.api";
import type { PosSessionDto } from "@/features/pos/schemas/pos-orders.schema";
import { PAYMENT_LABELS, type PosCounter } from "@/features/pos/schemas/pos.schema";
import { printHtmlDocument } from "@/features/pos/lib/pos-print";

const money = (n: number | null | undefined) => (n ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
const today = () => dhakaToday();
const controlCls = "h-9 w-full rounded-md border border-line bg-surface px-2.5 text-xs text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20";
const labelCls = "mb-1 block text-xs font-medium text-ink-muted";

function varianceTone(v: number | null) {
  if (v === null || Math.abs(v) < 0.005) return "text-ink";
  return v < 0 ? "text-rose-700 dark:text-rose-300" : "text-amber-700 dark:text-amber-300";
}

/** Z report as plain HTML for an 80mm printer or A4. */
function zReportHtml(s: PosSessionDto) {
  const row = (k: string, v: string) => `<tr><td>${k}</td><td style="text-align:right">${v}</td></tr>`;
  const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(s.number)}</title>
<style>body{font:12px/1.4 system-ui,sans-serif;width:76mm;margin:0 auto;color:#000}h1{font-size:15px;text-align:center;margin:6px 0}
p{text-align:center;margin:0 0 6px}table{width:100%;border-collapse:collapse}td{padding:2px 0}tr.b td{border-top:1px dashed #000;font-weight:700}</style></head>
<body><h1>${s.status === "CLOSED" ? "Z REPORT" : "X REPORT"}</h1><p>${esc(s.counterName)} · ${esc(s.number)}</p><table>
${row("Opened", esc(when(s.openedAt)))}${row("Opened by", esc(s.openedBy))}${row("Closed", esc(when(s.closedAt)))}${row("Closed by", esc(s.closedBy ?? "—"))}
<tr class="b"><td>Sales (${s.totals.saleCount})</td><td style="text-align:right">${money(s.totals.salesTotal)}</td></tr>
${Object.entries(s.totals.byMethod).map(([m, v]) => row(PAYMENT_LABELS[m as keyof typeof PAYMENT_LABELS] ?? m, money(v))).join("")}
${row("Discount", money(s.totals.discountTotal))}${row("VAT", money(s.totals.vatTotal))}${row(`Voided (${s.totals.voidCount})`, money(s.totals.voidTotal))}
${row(`Open orders (${s.totals.openOrders})`, money(s.totals.openOrdersTotal))}
<tr class="b"><td>Opening cash</td><td style="text-align:right">${money(s.openingCash)}</td></tr>
${s.totals.cashIn ? row("Cash In (+)", money(s.totals.cashIn)) : ""}${s.totals.cashOut ? row("Cash Out (−)", money(s.totals.cashOut)) : ""}${s.totals.dueCashCollected ? row("Due Cash Collected (+)", money(s.totals.dueCashCollected)) : ""}
${row("Expected cash", money(s.expectedCash ?? s.openingCash + s.totals.byMethod.CASH + (s.totals.cashIn ?? 0) - (s.totals.cashOut ?? 0) + (s.totals.dueCashCollected ?? 0)))}${row("Counted cash", s.closingCash === null ? "—" : money(s.closingCash))}
<tr class="b"><td>Variance</td><td style="text-align:right">${s.variance === null ? "—" : money(s.variance)}</td></tr></table>
${s.closingNote ? `<p style="margin-top:8px">${esc(s.closingNote)}</p>` : ""}</body></html>`;
}

export default function CashSessionsPage() {
  const toast = useToast();
  const [counters, setCounters] = useState<PosCounter[]>([]);
  const [counterId, setCounterId] = useState("");
  const [status, setStatus] = useState("");
  const [from, setFrom] = useState(`${today().slice(0, 7)}-01`);
  const [to, setTo] = useState(today());
  const [rows, setRows] = useState<PosSessionDto[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<PosSessionDto | null>(null);

  useEffect(() => {
    posApi
      .terminalCounters()
      .then(setCounters)
      .catch(() => setCounters([]));
  }, []);

  const fetchRows = useCallback(
    () => posOrdersApi.sessions({ from, to, counterId: counterId || undefined, status: status || undefined }),
    [from, to, counterId, status],
  );

  useEffect(() => {
    let active = true;
    fetchRows()
      .then((r) => active && setRows(r))
      .catch((error) => active && toast.error(errorMessage(error)));
    return () => {
      active = false;
    };
    // Only on first load; later searches go through the View button.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function run() {
    if (!from || !to || from > to) {
      toast.error("Choose a valid date range.");
      return;
    }
    setLoading(true);
    try {
      setRows(await fetchRows());
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }

  function print(s: PosSessionDto) {
    printHtmlDocument(zReportHtml(s));
  }

  return (
    <div className="min-h-[calc(100vh-3.5rem)] space-y-4 bg-canvas p-4 sm:p-6">
      <div className="flex items-center gap-2.5">
        <span className="flex size-8 items-center justify-center rounded-lg border border-blue-500/15 bg-blue-500/10 text-blue-600 dark:text-blue-400" aria-hidden="true">
          <Wallet className="size-4" />
        </span>
        <div>
          <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">Cash Sessions</h1>
          <p className="text-sm text-ink-muted">Counter shifts opened and closed on the POS, with their cash count.</p>
        </div>
      </div>

      <form
        className="grid grid-cols-1 items-end gap-3 rounded-lg border border-line bg-surface p-4 shadow-2xs sm:grid-cols-2 lg:grid-cols-5"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <label>
          <span className={labelCls}>Counter</span>
          <select value={counterId} onChange={(e) => setCounterId(e.target.value)} className={controlCls}>
            <option value="">All counters</option>
            {counters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} · {c.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className={labelCls}>Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value)} className={controlCls}>
            <option value="">All</option>
            <option value="OPEN">Open</option>
            <option value="CLOSED">Closed</option>
          </select>
        </label>
        <div>
          <span className={labelCls}>From Date</span>
          <NativeDateInput value={from} onChange={(e) => setFrom(e.target.value)} className={controlCls} aria-label="From date" />
        </div>
        <div>
          <span className={labelCls}>To Date</span>
          <NativeDateInput value={to} onChange={(e) => setTo(e.target.value)} className={controlCls} aria-label="To date" />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-blue-600 px-4 text-xs font-semibold text-white transition hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20 disabled:opacity-60"
        >
          {loading && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
          View
        </button>
      </form>

      <div className="overflow-x-auto rounded-lg border border-line bg-surface shadow-2xs">
        <table className="w-full text-left text-xs">
          <thead className="bg-control text-ink">
            <tr>
              <th className="p-2.5 font-semibold">Session</th>
              <th className="p-2.5 font-semibold">Counter</th>
              <th className="p-2.5 font-semibold">Opened</th>
              <th className="p-2.5 font-semibold">Closed</th>
              <th className="p-2.5 text-right font-semibold">Sales</th>
              <th className="p-2.5 text-right font-semibold">Cash</th>
              <th className="p-2.5 text-right font-semibold">Card / MFS</th>
              <th className="p-2.5 text-right font-semibold">Expected</th>
              <th className="p-2.5 text-right font-semibold">Counted</th>
              <th className="p-2.5 text-right font-semibold">Variance</th>
              <th className="p-2.5 font-semibold">Status</th>
              <th className="w-20 p-2.5 text-center font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows === null ? (
              <tr>
                <td colSpan={12} className="p-8 text-center text-ink-muted">
                  <Loader2 className="mr-2 inline size-4 animate-spin" aria-hidden="true" />
                  Loading sessions…
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={12} className="p-8 text-center text-ink-faint">
                  No session in this period. Sessions are opened from the POS terminal.
                </td>
              </tr>
            ) : (
              rows.map((s) => (
                <tr key={s.id} className="hover:bg-control/50">
                  <td className="p-2.5 font-mono font-semibold">{s.number}</td>
                  <td className="p-2.5">{s.counterName}</td>
                  <td className="whitespace-nowrap p-2.5">
                    {when(s.openedAt)} <span className="block text-ink-faint">{s.openedBy}</span>
                  </td>
                  <td className="whitespace-nowrap p-2.5">
                    {when(s.closedAt)} {s.closedBy && <span className="block text-ink-faint">{s.closedBy}</span>}
                  </td>
                  <td className="p-2.5 text-right tabular-nums">
                    {money(s.totals.salesTotal)} <span className="block text-ink-faint">{s.totals.saleCount} sales</span>
                  </td>
                  <td className="p-2.5 text-right tabular-nums">{money(s.totals.byMethod.CASH)}</td>
                  <td className="p-2.5 text-right tabular-nums">{money(s.totals.byMethod.CARD + s.totals.byMethod.MFS)}</td>
                  <td className="p-2.5 text-right tabular-nums">{s.expectedCash === null ? "—" : money(s.expectedCash)}</td>
                  <td className="p-2.5 text-right tabular-nums">{s.closingCash === null ? "—" : money(s.closingCash)}</td>
                  <td className={cn("p-2.5 text-right font-semibold tabular-nums", varianceTone(s.variance))}>{s.variance === null ? "—" : money(s.variance)}</td>
                  <td className="p-2.5">
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[11px] font-semibold",
                        s.status === "OPEN" ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "bg-slate-500/10 text-slate-700 dark:text-slate-300",
                      )}
                    >
                      {s.status === "OPEN" ? "Open" : "Closed"}
                    </span>
                  </td>
                  <td className="p-2.5">
                    <div className="flex items-center justify-center gap-1">
                      <button
                        type="button"
                        onClick={() => setDetail(s)}
                        aria-label={`View ${s.number}`}
                        className="inline-flex size-7 items-center justify-center rounded text-ink-muted hover:bg-control hover:text-blue-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20"
                      >
                        <Eye className="size-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => print(s)}
                        aria-label={`Print ${s.status === "CLOSED" ? "Z" : "X"} report for ${s.number}`}
                        className="inline-flex size-7 items-center justify-center rounded text-ink-muted hover:bg-control hover:text-blue-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20"
                      >
                        <Printer className="size-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <Dialog open={!!detail} onClose={() => setDetail(null)} title={detail ? `${detail.status === "CLOSED" ? "Z" : "X"} report · ${detail.number}` : ""} size="md">
        {detail && (
          <div className="space-y-3 px-5 pb-5 text-xs">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5">
              {(
                [
                  ["Counter", detail.counterName],
                  ["Opened", `${when(detail.openedAt)} · ${detail.openedBy}`],
                  ["Closed", detail.closedAt ? `${when(detail.closedAt)} · ${detail.closedBy}` : "Still open"],
                  ["Opening note", detail.openingNote ?? "—"],
                ] as const
              ).map(([k, v]) => (
                <div key={k}>
                  <dt className="text-ink-muted">{k}</dt>
                  <dd className="text-ink">{v}</dd>
                </div>
              ))}
            </dl>
            <table className="w-full">
              <tbody className="divide-y divide-line">
                <tr className="font-semibold">
                  <td className="py-1.5">Sales ({detail.totals.saleCount})</td>
                  <td className="py-1.5 text-right tabular-nums">{money(detail.totals.salesTotal)}</td>
                </tr>
                {Object.entries(detail.totals.byMethod).map(([m, v]) => (
                  <tr key={m}>
                    <td className="py-1.5 pl-3 text-ink-muted">{PAYMENT_LABELS[m as keyof typeof PAYMENT_LABELS] ?? m}</td>
                    <td className="py-1.5 text-right tabular-nums">{money(v)}</td>
                  </tr>
                ))}
                <tr>
                  <td className="py-1.5">Discount / VAT</td>
                  <td className="py-1.5 text-right tabular-nums">
                    {money(detail.totals.discountTotal)} / {money(detail.totals.vatTotal)}
                  </td>
                </tr>
                <tr>
                  <td className="py-1.5">Voided ({detail.totals.voidCount})</td>
                  <td className="py-1.5 text-right tabular-nums">{money(detail.totals.voidTotal)}</td>
                </tr>
                <tr>
                  <td className="py-1.5">Open orders ({detail.totals.openOrders})</td>
                  <td className="py-1.5 text-right tabular-nums">{money(detail.totals.openOrdersTotal)}</td>
                </tr>
                <tr className="font-semibold">
                  <td className="py-1.5">Opening cash → expected cash</td>
                  <td className="py-1.5 text-right tabular-nums">
                    {money(detail.openingCash)} → {money(detail.expectedCash ?? detail.openingCash + detail.totals.byMethod.CASH + (detail.totals.cashIn ?? 0) - (detail.totals.cashOut ?? 0) + (detail.totals.dueCashCollected ?? 0))}
                  </td>
                </tr>
                {(detail.totals.cashIn || detail.totals.cashOut) ? (
                  <tr>
                    <td className="py-1.5 pl-3 text-ink-muted">Drawer movements (+In / −Out)</td>
                    <td className="py-1.5 text-right tabular-nums">
                      +{money(detail.totals.cashIn ?? 0)} / −{money(detail.totals.cashOut ?? 0)}
                    </td>
                  </tr>
                ) : null}
                <tr className="font-semibold">
                  <td className="py-1.5">Counted cash / variance</td>
                  <td className={cn("py-1.5 text-right tabular-nums", varianceTone(detail.variance))}>
                    {detail.closingCash === null ? "—" : money(detail.closingCash)} / {detail.variance === null ? "—" : money(detail.variance)}
                  </td>
                </tr>
              </tbody>
            </table>
            {detail.closingNote && <p className="text-ink-muted">Closing note: {detail.closingNote}</p>}
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => print(detail)}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20"
              >
                <Printer className="size-3.5" aria-hidden="true" />
                Print
              </button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}
