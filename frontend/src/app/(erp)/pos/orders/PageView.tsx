"use client";

import { useCallback, useEffect, useState } from "react";
import { ClipboardList, Eye, Loader2, Printer, RefreshCw, XCircle } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { dhakaToday } from "@/features/pos/lib/dhaka-date";
import { useToast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { printPosPreBill } from "@/features/pos/lib/pos-print";
import { posApi } from "@/features/pos/services/pos.api";
import { posOrdersApi } from "@/features/pos/services/pos-orders.api";
import { ORDER_TYPE_LABELS, type PosOrderDto } from "@/features/pos/schemas/pos-orders.schema";
import type { PosCounter } from "@/features/pos/schemas/pos.schema";

const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
const today = () => dhakaToday();

const VIEWS = [
  { id: "running", label: "Running", status: "OPEN,BILLING", from: undefined },
  { id: "held", label: "Held", status: "HELD", from: undefined },
  { id: "billed", label: "Billed today", status: "BILLED", from: "today" },
  { id: "cancelled", label: "Cancelled today", status: "CANCELLED", from: "today" },
] as const;

const STATUS_TONE: Record<PosOrderDto["status"], string> = {
  OPEN: "bg-blue-500/10 text-blue-700 dark:text-blue-300",
  BILLING: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  HELD: "bg-slate-500/10 text-slate-700 dark:text-slate-300",
  BILLED: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  CANCELLED: "bg-rose-500/10 text-rose-700 dark:text-rose-300",
  PENDING: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  MERGED: "bg-slate-500/10 text-slate-700 dark:text-slate-300",
  REJECTED: "bg-rose-500/10 text-rose-700 dark:text-rose-300",
};
const STATUS_LABEL: Record<PosOrderDto["status"], string> = { OPEN: "Running", BILLING: "Billing", HELD: "Held", BILLED: "Billed", CANCELLED: "Cancelled", PENDING: "Guest · waiting", MERGED: "Guest · added", REJECTED: "Guest · declined" };
const KITCHEN_LABEL = { QUEUED: "Queued", PREPARING: "Preparing", READY: "Ready", SERVED: "Served", CANCELLED: "Cancelled" } as const;

export default function RunningOrdersPage() {
  const toast = useToast();
  const [counters, setCounters] = useState<PosCounter[]>([]);
  const [counterId, setCounterId] = useState("");
  const [view, setView] = useState<(typeof VIEWS)[number]["id"]>("running");
  const [orders, setOrders] = useState<PosOrderDto[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<PosOrderDto | null>(null);
  const [cancelling, setCancelling] = useState<PosOrderDto | null>(null);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    posApi
      .terminalCounters()
      .then(setCounters)
      .catch(() => setCounters([]));
  }, []);

  const fetchOrders = useCallback(() => {
    const v = VIEWS.find((x) => x.id === view)!;
    return posOrdersApi.orders({ counterId: counterId || undefined, status: v.status, from: v.from ? today() : undefined });
  }, [counterId, view]);

  useEffect(() => {
    let active = true;
    fetchOrders()
      .then((rows) => active && setOrders(rows))
      .catch((error) => active && toast.error(errorMessage(error)));
    return () => {
      active = false;
    };
  }, [fetchOrders, toast]);

  async function reload() {
    setLoading(true);
    try {
      setOrders(await fetchOrders());
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }

  async function confirmCancel() {
    if (!cancelling || !reason.trim()) return;
    setSaving(true);
    try {
      await posOrdersApi.cancelOrder(cancelling.id, reason.trim());
      toast.success(`${cancelling.number} cancelled.`);
      setCancelling(null);
      setReason("");
      await reload();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  function printPreBill(o: PosOrderDto) {
    printPosPreBill({
      counterName: o.counterName,
      orderNumber: o.number,
      orderType: ORDER_TYPE_LABELS[o.orderType],
      tableRef: o.tableRef ? `Table ${o.tableRef}` : null,
      customerName: o.customerName,
      customerMobile: o.customerMobile,
      subtotal: o.total,
      discount: 0,
      vatPercent: 0,
      vatAmount: 0,
      total: o.total,
      amountDue: o.total,
      lines: o.lines.map((l) => ({
        itemName: l.itemName,
        qty: l.qty,
        rate: l.rate,
        discount: 0,
        amount: l.amount,
      })),
    });
  }

  const total = (orders ?? []).reduce((s, o) => s + o.total, 0);

  return (
    <div className="min-h-[calc(100vh-3.5rem)] space-y-4 bg-canvas p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex size-8 items-center justify-center rounded-lg border border-blue-500/15 bg-blue-500/10 text-blue-600 dark:text-blue-400" aria-hidden="true">
            <ClipboardList className="size-4" />
          </span>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">Running Orders</h1>
            <p className="text-sm text-ink-muted">Pay Later, dine-in and held orders from the POS counters.</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Counter"
            value={counterId}
            onChange={(e) => setCounterId(e.target.value)}
            className="h-9 rounded-md border border-line bg-surface px-2.5 text-xs text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20"
          >
            <option value="">All counters</option>
            {counters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} · {c.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void reload()}
            disabled={loading}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20 disabled:opacity-60"
          >
            {loading ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <RefreshCw className="size-3.5" aria-hidden="true" />}
            Refresh
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="tablist" aria-label="Order status" className="inline-flex rounded-lg border border-line bg-control p-0.5">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              role="tab"
              type="button"
              aria-selected={view === v.id}
              onClick={() => setView(v.id)}
              className={cn(
                "h-8 rounded-md px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20",
                view === v.id ? "bg-surface text-ink shadow-2xs" : "text-ink-muted hover:text-ink",
              )}
            >
              {v.label}
            </button>
          ))}
        </div>
        {orders && (
          <p className="text-xs text-ink-muted">
            {orders.length} order{orders.length === 1 ? "" : "s"} · <strong className="font-semibold tabular-nums text-ink">{money(total)}</strong>
          </p>
        )}
      </div>

      <div className="overflow-x-auto rounded-lg border border-line bg-surface shadow-2xs">
        <table className="w-full text-left text-xs">
          <thead className="bg-control text-ink">
            <tr>
              <th className="p-2.5 font-semibold">Order</th>
              <th className="p-2.5 font-semibold">Type</th>
              <th className="p-2.5 font-semibold">Table / Customer</th>
              <th className="p-2.5 font-semibold">Counter</th>
              <th className="p-2.5 font-semibold">Taken</th>
              <th className="p-2.5 font-semibold">Kitchen</th>
              <th className="p-2.5 text-right font-semibold">Amount</th>
              <th className="p-2.5 font-semibold">Status</th>
              <th className="w-24 p-2.5 text-center font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {orders === null ? (
              <tr>
                <td colSpan={9} className="p-8 text-center text-ink-muted">
                  <Loader2 className="mr-2 inline size-4 animate-spin" aria-hidden="true" />
                  Loading orders…
                </td>
              </tr>
            ) : orders.length === 0 ? (
              <tr>
                <td colSpan={9} className="p-8 text-center text-ink-faint">
                  No orders here.
                </td>
              </tr>
            ) : (
              orders.map((o) => {
                const tickets = [...new Set(o.lines.map((l) => l.kitchenStatus).filter(Boolean))] as (keyof typeof KITCHEN_LABEL)[];
                return (
                  <tr key={o.id} className="hover:bg-control/50">
                    <td className="p-2.5 font-mono font-semibold">{o.number}</td>
                    <td className="p-2.5">{ORDER_TYPE_LABELS[o.orderType]}</td>
                    <td className="p-2.5">
                      {o.tableRef ? `Table ${o.tableRef}` : ""}
                      {o.tableRef && (o.customerName || o.customerMobile) ? " · " : ""}
                      {o.customerName || o.customerMobile || (o.tableRef ? "" : "—")}
                    </td>
                    <td className="p-2.5">{o.counterName}</td>
                    <td className="whitespace-nowrap p-2.5">
                      {when(o.createdAt)} <span className="text-ink-faint">by {o.createdBy}</span>
                    </td>
                    <td className="p-2.5">
                      {o.pendingCount > 0 && <span className="mr-1 text-ink-faint">{o.pendingCount} not sent</span>}
                      {tickets.map((k) => KITCHEN_LABEL[k]).join(", ") || (o.pendingCount ? "" : "—")}
                    </td>
                    <td className="p-2.5 text-right font-semibold tabular-nums">{money(o.total)}</td>
                    <td className="p-2.5">
                      <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", STATUS_TONE[o.status])}>{STATUS_LABEL[o.status]}</span>
                    </td>
                    <td className="p-2.5">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          type="button"
                          onClick={() => setDetail(o)}
                          aria-label={`View ${o.number}`}
                          title="View items"
                          className="inline-flex size-7 items-center justify-center rounded text-ink-muted hover:bg-control hover:text-blue-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20"
                        >
                          <Eye className="size-4" />
                        </button>
                        {(o.status === "OPEN" || o.status === "BILLING" || o.status === "HELD") && (
                          <button
                            type="button"
                            onClick={() => printPreBill(o)}
                            aria-label={`Print pre-bill for ${o.number}`}
                            title="Print Pre-Bill"
                            className="inline-flex size-7 items-center justify-center rounded text-ink-muted hover:bg-control hover:text-emerald-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20"
                          >
                            <Printer className="size-4" />
                          </button>
                        )}
                        {(o.status === "OPEN" || o.status === "HELD") && (
                          <button
                            type="button"
                            onClick={() => {
                              setReason("");
                              setCancelling(o);
                            }}
                            aria-label={`Cancel ${o.number}`}
                            className="inline-flex size-7 items-center justify-center rounded text-ink-muted hover:bg-rose-500/10 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20"
                          >
                            <XCircle className="size-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <Dialog
        open={!!detail}
        onClose={() => setDetail(null)}
        title={detail ? `Order ${detail.number}` : ""}
        size="lg"
        footer={
          detail && (
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => printPreBill(detail)}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20"
              >
                <Printer className="size-3.5" aria-hidden="true" />
                Print Pre-Bill
              </button>
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="h-9 rounded-md bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700"
              >
                Close
              </button>
            </div>
          )
        }
      >
        {detail && (
          <div className="space-y-3 px-5 pb-5 text-xs">
            <p className="text-ink-muted">
              {ORDER_TYPE_LABELS[detail.orderType]}
              {detail.tableRef ? ` · Table ${detail.tableRef}` : ""}
              {detail.guestCount ? ` · ${detail.guestCount} guests` : ""}
              {detail.deliveryAddress ? ` · ${detail.deliveryAddress}` : ""}
              {detail.note ? ` · Note: ${detail.note}` : ""}
            </p>
            <table className="w-full text-left">
              <thead className="bg-control">
                <tr>
                  <th className="p-2 font-semibold">Item</th>
                  <th className="p-2 text-right font-semibold">Qty</th>
                  <th className="p-2 text-right font-semibold">Rate</th>
                  <th className="p-2 text-right font-semibold">Amount</th>
                  <th className="p-2 font-semibold">Kitchen</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {detail.lines.map((l) => (
                  <tr key={l.id}>
                    <td className="p-2">
                      {l.itemName}
                      {l.note && <span className="block text-amber-700 dark:text-amber-300">{l.note}</span>}
                    </td>
                    <td className="p-2 text-right tabular-nums">{l.qty}</td>
                    <td className="p-2 text-right tabular-nums">{money(l.rate)}</td>
                    <td className="p-2 text-right tabular-nums">{money(l.amount)}</td>
                    <td className="p-2">{l.ticketNumber ? `${l.ticketNumber} · ${KITCHEN_LABEL[l.kitchenStatus ?? "QUEUED"]}` : "Not sent"}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="font-semibold">
                <tr>
                  <td colSpan={3} className="p-2 text-right">
                    Total
                  </td>
                  <td className="p-2 text-right tabular-nums">{money(detail.total)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
            {detail.cancelReason && <p className="text-rose-700 dark:text-rose-300">Cancelled: {detail.cancelReason}</p>}
          </div>
        )}
      </Dialog>

      <Dialog
        open={!!cancelling}
        onClose={() => !saving && setCancelling(null)}
        title={cancelling ? `Cancel ${cancelling.number}?` : ""}
        size="md"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCancelling(null)}
              disabled={saving}
              className="h-9 rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20"
            >
              Keep order
            </button>
            <button
              type="button"
              onClick={() => void confirmCancel()}
              disabled={saving || !reason.trim()}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/20 disabled:opacity-60"
            >
              {saving && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
              Cancel order
            </button>
          </div>
        }
      >
        <div className="space-y-2 px-5 pb-2 text-xs">
          <p className="text-ink-muted">Its kitchen tickets are cancelled too. The reason is recorded with your name.</p>
          <label className="block">
            <span className="mb-1 block font-medium text-ink-muted">Reason</span>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              maxLength={300}
              className="w-full rounded-md border border-line bg-surface p-2 text-xs text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20"
            />
          </label>
        </div>
      </Dialog>
    </div>
  );
}
