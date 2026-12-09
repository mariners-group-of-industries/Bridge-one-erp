"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy, ExternalLink, Loader2, Printer, QrCode, RefreshCw, X } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { posApi } from "@/features/pos/services/pos.api";
import { posQrApi } from "@/features/pos/services/pos-qr.api";
import type { PosOrderDto } from "@/features/pos/schemas/pos-orders.schema";
import type { PosCounter } from "@/features/pos/schemas/pos.schema";
import type { QrLinks } from "@/features/pos/schemas/pos-qr.schema";
import { TableQr } from "./TableQr";

const POLL_MS = 10_000;
const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const since = (iso: string) => {
  const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  return min < 1 ? "just now" : `${min} min ago`;
};
const QUICK_REASONS = ["This item is finished for today", "The kitchen is closing", "Please order at the counter"];
const control = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20";

export default function QrMenuPage() {
  const toast = useToast();
  const [counters, setCounters] = useState<PosCounter[]>([]);
  const [counterId, setCounterId] = useState("");
  const [waiting, setWaiting] = useState<PosOrderDto[] | null>(null);
  const [links, setLinks] = useState<QrLinks | null>(null);
  const [linksBusy, setLinksBusy] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [declining, setDeclining] = useState<PosOrderDto | null>(null);
  const [reason, setReason] = useState("");
  const [copied, setCopied] = useState("");

  useEffect(() => {
    posApi
      .terminalCounters()
      .then((list) => {
        setCounters(list);
        setCounterId((cur) => cur || list[0]?.id || "");
      })
      .catch(() => setCounters([]));
  }, []);

  const fetchWaiting = useCallback(() => posQrApi.waiting(counterId || undefined), [counterId]);

  useEffect(() => {
    let active = true;
    const tick = () =>
      fetchWaiting()
        .then((rows) => active && setWaiting(rows))
        .catch((error) => active && toast.error(errorMessage(error)));
    void tick();
    const t = window.setInterval(() => !document.hidden && void tick(), POLL_MS);
    return () => {
      active = false;
      window.clearInterval(t);
    };
  }, [fetchWaiting, toast]);

  function chooseCounter(id: string) {
    setCounterId(id);
    setLinks(null);
    setWaiting(null);
  }

  async function reload() {
    try {
      setWaiting(await fetchWaiting());
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  async function makeLinks() {
    if (!counterId) return;
    setLinksBusy(true);
    try {
      setLinks(await posQrApi.links(counterId));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setLinksBusy(false);
    }
  }

  async function accept(o: PosOrderDto) {
    setBusyId(o.id);
    try {
      const { order, merged } = await posQrApi.accept(o.id);
      toast.success(merged ? `Added to ${order.number} at table ${order.tableRef}. Sent to the kitchen.` : `Table ${order.tableRef}: ${order.number} sent to the kitchen.`);
      await reload();
    } catch (error) {
      toast.error(errorMessage(error));
      await reload();
    } finally {
      setBusyId("");
    }
  }

  async function confirmDecline() {
    if (!declining || reason.trim().length < 2) return;
    setBusyId(declining.id);
    try {
      await posQrApi.decline(declining.id, reason.trim());
      toast.success(`Declined. The guest at table ${declining.tableRef} sees your reason.`);
      setDeclining(null);
      await reload();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusyId("");
    }
  }

  // With the guest menu on its own address (NEXT_PUBLIC_POS_MENU_URL, see src/proxy.ts), printed codes use it: menu.example.com/<token>.
  const urlOf = (path: string) => {
    const menuSite = (process.env.NEXT_PUBLIC_POS_MENU_URL ?? "").replace(/\/+$/, "");
    return menuSite ? `${menuSite}${path.replace(/^\/menu(?=\/)/, "")}` : `${window.location.origin}${path}`;
  };

  async function copy(tableId: string, path: string) {
    try {
      await navigator.clipboard.writeText(urlOf(path));
      setCopied(tableId);
      window.setTimeout(() => setCopied((c) => (c === tableId ? "" : c)), 1500);
    } catch {
      toast.error("Could not copy. Open the link and copy it from the address bar.");
    }
  }

  return (
    <div className="min-h-[calc(100vh-3.5rem)] space-y-5 bg-canvas p-4 sm:p-6 print:bg-white print:p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex items-center gap-2.5">
          <span className="flex size-8 items-center justify-center rounded-lg border border-blue-500/15 bg-blue-500/10 text-blue-600 dark:text-blue-400" aria-hidden="true">
            <QrCode className="size-4" />
          </span>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">QR Menu</h1>
            <p className="text-sm text-ink-muted">Guests scan the code on their table, see the menu and send an order. It reaches the kitchen once you accept it.</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <label className="sr-only" htmlFor="qr-counter">
            Counter
          </label>
          <select
            id="qr-counter"
            value={counterId}
            onChange={(e) => chooseCounter(e.target.value)}
            className={cn("h-9 rounded-md border border-line bg-surface px-2.5 text-xs text-ink", control)}
          >
            {counters.length === 0 && <option value="">No counters</option>}
            {counters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} · {c.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* ── Guest orders waiting ── */}
      <section aria-labelledby="qr-waiting" className="space-y-3 print:hidden">
        <div className="flex items-center justify-between gap-2">
          <h2 id="qr-waiting" className="text-sm font-semibold text-ink">
            Guest orders waiting {waiting && waiting.length > 0 && <span className="ml-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">{waiting.length}</span>}
          </h2>
          <button type="button" onClick={() => void reload()} className={cn("inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-ink hover:bg-control", control)}>
            <RefreshCw className="size-3.5" aria-hidden="true" />
            Refresh
          </button>
        </div>
        {waiting === null ? (
          <p className="flex items-center gap-2 rounded-lg border border-line bg-surface p-4 text-xs text-ink-muted">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Loading…
          </p>
        ) : waiting.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line bg-surface p-4 text-xs text-ink-muted">No guest order is waiting. New ones show up here on their own.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {waiting.map((o) => (
              <article key={o.id} className="flex flex-col gap-2 rounded-lg border border-amber-500/30 bg-surface p-4 shadow-2xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-base font-bold text-ink">Table {o.tableRef}</p>
                    <p className="text-xs text-ink-muted">
                      {o.number} · {since(o.createdAt)}
                      {o.customerName ? ` · ${o.customerName}` : ""}
                      {counterId ? "" : ` · ${o.counterName}`}
                    </p>
                  </div>
                  <p className="text-sm font-semibold tabular-nums text-ink">{money(o.total)}</p>
                </div>
                <ul className="space-y-0.5 text-xs text-ink">
                  {o.lines.map((l) => (
                    <li key={l.id} className="flex justify-between gap-2">
                      <span>
                        <span className="font-semibold tabular-nums">{l.qty} ×</span> {l.itemName}
                        {l.note && <span className="block text-amber-700 dark:text-amber-300">{l.note}</span>}
                      </span>
                      <span className="tabular-nums text-ink-muted">{money(l.amount)}</span>
                    </li>
                  ))}
                </ul>
                {o.note && <p className="rounded-md bg-amber-500/10 px-2 py-1 text-xs text-amber-800 dark:text-amber-200">Note: {o.note}</p>}
                <div className="mt-auto flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => void accept(o)}
                    disabled={!!busyId}
                    className={cn("inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-md bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60", control)}
                  >
                    {busyId === o.id ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <Check className="size-3.5" aria-hidden="true" />}
                    Accept · send to kitchen
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setReason("");
                      setDeclining(o);
                    }}
                    disabled={!!busyId}
                    className={cn("inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-rose-500/10 hover:text-rose-600 disabled:opacity-60", control)}
                  >
                    <X className="size-3.5" aria-hidden="true" />
                    Decline
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* ── Table QR codes ── */}
      <section aria-labelledby="qr-codes" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
          <div>
            <h2 id="qr-codes" className="text-sm font-semibold text-ink">
              Table QR codes
            </h2>
            <p className="text-xs text-ink-muted">One code per table of the counter&apos;s floor (POS › Setup › Floor &amp; Table). Print them and stick them on the tables.</p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void makeLinks()}
              disabled={!counterId || linksBusy}
              className={cn("inline-flex h-9 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-control disabled:opacity-60", control)}
            >
              {linksBusy ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <QrCode className="size-3.5" aria-hidden="true" />}
              {links ? "Refresh codes" : "Show QR codes"}
            </button>
            {links && links.tables.length > 0 && (
              <button type="button" onClick={() => window.print()} className={cn("inline-flex h-9 items-center gap-1.5 rounded-md bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700", control)}>
                <Printer className="size-3.5" aria-hidden="true" />
                Print
              </button>
            )}
          </div>
        </div>
        {links &&
          (links.tables.length === 0 ? (
            <p className="rounded-lg border border-dashed border-line bg-surface p-4 text-xs text-ink-muted print:hidden">
              {links.counterName} has no tables. Add them in POS › Setup › Floor &amp; Table (and the counter&apos;s floor in Counter Setup).
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 print:grid-cols-3 print:gap-4">
              {links.tables.map((t) => (
                <article key={t.tableId} className="flex flex-col items-center gap-2 rounded-lg border border-line bg-surface p-4 text-center print:break-inside-avoid print:border-black/30">
                  <p className="text-xs font-medium text-ink-muted">{links.counterName}</p>
                  <p className="text-lg font-bold text-ink">Table {t.tableName}</p>
                  <TableQr url={urlOf(t.path)} label={`QR code for table ${t.tableName}`} />
                  <p className="text-xs font-medium text-ink">Scan to see the menu and order</p>
                  {t.floorName && <p className="text-[11px] text-ink-faint">{t.floorName}</p>}
                  <div className="flex gap-1.5 print:hidden">
                    <button
                      type="button"
                      onClick={() => void copy(t.tableId, t.path)}
                      className={cn("inline-flex h-8 items-center gap-1.5 rounded-md border border-line px-2.5 text-xs font-medium text-ink hover:bg-control", control)}
                    >
                      {copied === t.tableId ? <Check className="size-3.5 text-emerald-600" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
                      {copied === t.tableId ? "Copied" : "Copy link"}
                    </button>
                    <a
                      href={urlOf(t.path)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={cn("inline-flex h-8 items-center gap-1.5 rounded-md border border-line px-2.5 text-xs font-medium text-ink hover:bg-control", control)}
                    >
                      <ExternalLink className="size-3.5" aria-hidden="true" />
                      Open
                    </a>
                  </div>
                </article>
              ))}
            </div>
          ))}
      </section>

      <Dialog open={!!declining} onClose={() => !busyId && setDeclining(null)} title={declining ? `Decline table ${declining.tableRef}'s order?` : ""} size="md">
        {declining && (
          <div className="space-y-3 px-5 pb-5 text-xs">
            <p className="text-ink-muted">The guest&apos;s phone shows this reason. Nothing goes to the kitchen.</p>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_REASONS.map((r) => (
                <button key={r} type="button" onClick={() => setReason(r)} className={cn("min-h-8 rounded-full border border-line px-3 text-xs text-ink hover:bg-control", reason === r && "border-blue-500 bg-blue-500/10", control)}>
                  {r}
                </button>
              ))}
            </div>
            <label htmlFor="qr-reason" className="block font-medium text-ink">
              Reason
            </label>
            <textarea
              id="qr-reason"
              value={reason}
              maxLength={200}
              rows={2}
              onChange={(e) => setReason(e.target.value)}
              className={cn("w-full rounded-md border border-line bg-surface px-2.5 py-2 text-xs text-ink", control)}
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDeclining(null)} disabled={!!busyId} className={cn("h-9 rounded-md border border-line px-3 text-xs font-medium text-ink hover:bg-control", control)}>
                Keep it
              </button>
              <button
                type="button"
                onClick={() => void confirmDecline()}
                disabled={!!busyId || reason.trim().length < 2}
                className={cn("inline-flex h-9 items-center gap-1.5 rounded-md bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60", control)}
              >
                {busyId === declining.id && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
                Decline order
              </button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}
