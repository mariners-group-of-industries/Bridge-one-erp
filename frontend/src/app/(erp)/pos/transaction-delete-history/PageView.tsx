"use client";

import { useState } from "react";
import { Eye, Loader2 } from "lucide-react";
import { NativeDateInput } from "@/components/ui/date-input";
import { Dialog } from "@/components/ui/dialog";
import { dhakaToday } from "@/features/pos/lib/dhaka-date";
import { useToast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/api/client";
import { posHistoryApi, type DeletedSale, type DeleteHistoryRow } from "@/features/pos/services/pos.api";

const today = () => dhakaToday();
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const labelCls = "mb-1 block text-xs font-medium text-ink-muted";
const controlCls =
  "h-9 w-full rounded border border-line bg-surface px-2.5 text-xs text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20";

export default function TransactionDeleteHistoryPage() {
  const toast = useToast();
  const [from, setFrom] = useState(`${today().slice(0, 7)}-01`);
  const [to, setTo] = useState(today());
  const [deletedBy, setDeletedBy] = useState("");
  const [users, setUsers] = useState<string[]>([]);
  const [rows, setRows] = useState<DeleteHistoryRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<DeletedSale | null>(null);
  const [opening, setOpening] = useState<string | null>(null);

  const run = async () => {
    if (!from || !to || from > to) {
      toast.error("Choose a valid date range.");
      return;
    }
    setLoading(true);
    try {
      const data = await posHistoryApi.deleteHistory({ from, to, deletedBy: deletedBy || undefined });
      setRows(data.rows);
      setUsers(data.users);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setLoading(false);
    }
  };

  const open = async (saleId: string) => {
    setOpening(saleId);
    try {
      setDetail(await posHistoryApi.deletedSale(saleId));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setOpening(null);
    }
  };

  return (
    <div className="min-h-[calc(100vh-3.5rem)] space-y-4 bg-canvas p-4 sm:p-6">
      <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">Transaction Delete History</h1>

      <form
        className="grid grid-cols-1 items-end gap-3 rounded border border-line bg-surface p-4 shadow-2xs sm:grid-cols-2 lg:grid-cols-5"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <label>
          <span className={labelCls}>Deleted By</span>
          <select value={deletedBy} onChange={(e) => setDeletedBy(e.target.value)} className={controlCls}>
            <option value="">All</option>
            {users.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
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
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded bg-blue-600 px-4 text-xs font-semibold text-white transition hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20 disabled:opacity-60 cursor-pointer"
        >
          {loading && <Loader2 className="size-3.5 animate-spin" />}
          View
        </button>
      </form>

      {rows && (
        <div className="overflow-x-auto rounded border border-line bg-surface shadow-2xs">
          <table className="w-full text-left text-xs">
            <thead className="bg-control text-ink">
              <tr>
                <th className="w-12 p-2.5 font-semibold">SL</th>
                <th className="p-2.5 font-semibold">Date</th>
                <th className="p-2.5 font-semibold">Transaction Code</th>
                <th className="p-2.5 font-semibold">Transaction Type</th>
                <th className="p-2.5 text-right font-semibold">Amount</th>
                <th className="p-2.5 font-semibold">Action By</th>
                <th className="p-2.5 font-semibold">Delete Reason</th>
                <th className="w-20 p-2.5 text-center font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-ink-faint">
                    No transaction was deleted in this period.
                  </td>
                </tr>
              ) : (
                rows.map((r, i) => (
                  <tr key={r.id} className="hover:bg-control/50">
                    <td className="p-2.5 text-ink-faint">{i + 1}</td>
                    <td className="whitespace-nowrap p-2.5">{when(r.date)}</td>
                    <td className="p-2.5 font-mono font-semibold">{r.transactionCode || "-"}</td>
                    <td className="p-2.5">{r.transactionType}</td>
                    <td className="p-2.5 text-right tabular-nums">{money(r.amount)}</td>
                    <td className="p-2.5">{r.actionBy}</td>
                    <td className="p-2.5">{r.reason}</td>
                    <td className="p-2.5 text-center">
                      {r.saleId && (
                        <button
                          type="button"
                          onClick={() => void open(r.saleId!)}
                          disabled={opening === r.saleId}
                          aria-label={`View ${r.transactionCode}`}
                          className="inline-flex size-7 items-center justify-center rounded text-ink-muted hover:bg-control hover:text-blue-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20 disabled:opacity-60 cursor-pointer"
                        >
                          {opening === r.saleId ? <Loader2 className="size-4 animate-spin" /> : <Eye className="size-4" />}
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      <Dialog open={!!detail} onClose={() => setDetail(null)} title={detail ? `Sale ${detail.number}` : ""} size="lg">
        {detail && (
          <div className="space-y-3 px-5 pb-5 text-xs">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
              <div>
                <dt className="text-ink-muted">Sold</dt>
                <dd>{when(detail.soldAt)}</dd>
              </div>
              <div>
                <dt className="text-ink-muted">Counter</dt>
                <dd>{detail.counter}</dd>
              </div>
              <div>
                <dt className="text-ink-muted">Customer</dt>
                <dd>{detail.customer}</dd>
              </div>
              <div>
                <dt className="text-ink-muted">Cashier</dt>
                <dd>{detail.createdBy}</dd>
              </div>
              <div>
                <dt className="text-ink-muted">Voided</dt>
                <dd>
                  {detail.voidedAt ? when(detail.voidedAt) : "-"} {detail.voidedBy ? `by ${detail.voidedBy}` : ""}
                </dd>
              </div>
              <div>
                <dt className="text-ink-muted">Reason</dt>
                <dd>{detail.voidReason ?? "-"}</dd>
              </div>
            </dl>
            <table className="w-full text-left">
              <thead className="bg-control">
                <tr>
                  <th className="p-2 font-semibold">Item</th>
                  <th className="p-2 text-right font-semibold">Qty</th>
                  <th className="p-2 text-right font-semibold">Rate</th>
                  <th className="p-2 text-right font-semibold">Discount</th>
                  <th className="p-2 text-right font-semibold">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {detail.lines.map((l, i) => (
                  <tr key={i}>
                    <td className="p-2">
                      {l.name} <span className="text-ink-faint">({l.code})</span>
                    </td>
                    <td className="p-2 text-right tabular-nums">
                      {l.qty} {l.uom}
                    </td>
                    <td className="p-2 text-right tabular-nums">{money(l.rate)}</td>
                    <td className="p-2 text-right tabular-nums">{money(l.discount)}</td>
                    <td className="p-2 text-right tabular-nums">{money(l.amount)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="font-semibold">
                <tr>
                  <td colSpan={4} className="p-2 text-right">
                    Total (incl. VAT {money(detail.vatAmount)}, less discount {money(detail.discount)})
                  </td>
                  <td className="p-2 text-right tabular-nums">{money(detail.total)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Dialog>
    </div>
  );
}
