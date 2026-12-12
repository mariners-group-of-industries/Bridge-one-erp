"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChefHat, CheckCheck, Copy, ExternalLink, Flame, Loader2, Maximize2, Minimize2, MonitorSmartphone, Printer, RefreshCw, RotateCcw, UtensilsCrossed, Volume2, VolumeX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { posApi } from "@/features/pos/services/pos.api";
import { posOrdersApi } from "@/features/pos/services/pos-orders.api";
import { playChime, unlockAudio } from "@/features/pos/lib/chime";
import { printPosKot } from "@/features/pos/lib/pos-print";
import { ORDER_TYPE_LABELS, type PosTicketDto, type PosTicketStatus } from "@/features/pos/schemas/pos-orders.schema";
import type { DisplayLink } from "@/features/pos/schemas/pos-display.schema";
import type { PosCounter } from "@/features/pos/schemas/pos.schema";

/** Refresh often enough for a kitchen screen without hammering the server. */
const POLL_MS = 8_000;

const COLUMNS: { status: PosTicketStatus; label: string; tone: string; next: PosTicketStatus; action: string; icon: typeof Flame }[] = [
  { status: "QUEUED", label: "Queued", tone: "border-t-line-strong", next: "PREPARING", action: "Start", icon: Flame },
  { status: "PREPARING", label: "Preparing", tone: "border-t-warning", next: "READY", action: "Ready", icon: ChefHat },
  { status: "READY", label: "Ready to serve", tone: "border-t-success", next: "SERVED", action: "Served", icon: CheckCheck },
];

function minutesSince(iso: string, now: number) {
  return Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
}

type StationFilter = "ALL" | "KITCHEN" | "BAR";
const BAR_RE = /coffee|latte|mocha|espresso|americano|cappuccino|macchiato|juice|shake|lassi|lemonade|mojito|lagoon|faluda|tea|drink|beverage|water|soda/i;
const isBarLine = (name: string) => BAR_RE.test(name);

/** A queued or cooking ticket is late after its unit's limit (POS setup); 20 min for an older server. */
const DEFAULT_LATE_MIN = 20;
const lateLimit = (t: PosTicketDto) => t.lateAfterMin ?? DEFAULT_LATE_MIN;

export default function KitchenDisplayPage() {
  const toast = useToast();
  const [counters, setCounters] = useState<PosCounter[]>([]);
  const [counterId, setCounterId] = useState("");
  const [tickets, setTickets] = useState<PosTicketDto[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [tv, setTv] = useState(false);
  const [sound, setSound] = useState(false);
  const [station, setStation] = useState<StationFilter>("ALL");
  const [showTally, setShowTally] = useState(false);
  const [lastBumped, setLastBumped] = useState<{ id: string; prevStatus: PosTicketStatus; number: string } | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(() => new Set());
  const rootRef = useRef<HTMLDivElement>(null);
  const known = useRef<Set<string> | null>(null);
  const alertedLate = useRef<Set<string>>(new Set());
  const soundRef = useRef(false);

  // Customer screen link
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkCounter, setLinkCounter] = useState("");
  const [linkDineIn, setLinkDineIn] = useState(false);
  const [link, setLink] = useState<DisplayLink | null>(null);
  const [linkBusy, setLinkBusy] = useState(false);

  useEffect(() => {
    soundRef.current = sound;
  }, [sound]);

  useEffect(() => {
    posApi
      .terminalCounters()
      .then(setCounters)
      .catch(() => setCounters([]));
  }, []);

  /** Store the tickets and note which ones are new since the last refresh (chime + highlight). */
  const apply = useCallback((rows: PosTicketDto[]) => {
    const ids = new Set(rows.map((t) => t.id));
    if (known.current) {
      const added = rows.filter((t) => t.status === "QUEUED" && !known.current!.has(t.id)).map((t) => t.id);
      if (added.length) {
        setFresh((prev) => new Set([...prev, ...added]));
        if (soundRef.current) playChime("new");
      }
    }
    known.current = ids;
    setTickets(rows);
    setNow(Date.now());
  }, []);

  const load = useCallback(async () => {
    try {
      apply(await posOrdersApi.tickets({ counterId: counterId || undefined }));
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }, [apply, counterId, toast]);

  useEffect(() => {
    let active = true;
    known.current = null; // a different counter is not "new tickets"
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      posOrdersApi
        .tickets({ counterId: counterId || undefined })
        .then((rows) => {
          if (active) apply(rows);
        })
        .catch(() => undefined);
    };
    tick();
    const timer = window.setInterval(tick, POLL_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [apply, counterId]);

  // Leaving full screen with Esc also leaves TV mode.
  useEffect(() => {
    const onChange = () => {
      if (!document.fullscreenElement) setTv(false);
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const filteredTickets = useMemo(() => {
    const list = tickets ?? [];
    if (station === "ALL") return list;
    return list
      .map((t) => ({
        ...t,
        lines: t.lines.filter((l) => (station === "BAR" ? isBarLine(l.itemName) : !isBarLine(l.itemName))),
      }))
      .filter((t) => t.lines.length > 0);
  }, [tickets, station]);

  const byStatus = useMemo(() => {
    const map = new Map<PosTicketStatus, PosTicketDto[]>();
    for (const t of filteredTickets) map.set(t.status, [...(map.get(t.status) ?? []), t]);
    return map;
  }, [filteredTickets]);

  const lateCount = useMemo(
    () => filteredTickets.filter((t) => (t.status === "QUEUED" || t.status === "PREPARING") && minutesSince(t.createdAt, now) >= lateLimit(t)).length,
    [filteredTickets, now],
  );
  // The late limit of the tickets shown (POS setup); one number unless units differ.
  const lateLabel = useMemo(() => {
    const limits = [...new Set(filteredTickets.map(lateLimit))];
    return limits.length > 1 ? `${Math.min(...limits)}–${Math.max(...limits)}m` : `${limits[0] ?? DEFAULT_LATE_MIN}m`;
  }, [filteredTickets]);

  const dishTally = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of filteredTickets) {
      if (t.status !== "QUEUED" && t.status !== "PREPARING") continue;
      for (const l of t.lines) {
        counts.set(l.itemName, (counts.get(l.itemName) ?? 0) + l.qty);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [filteredTickets]);


  useEffect(() => {
    if (!tickets) return;
    let newlyLate = false;
    for (const t of tickets) {
      if ((t.status === "QUEUED" || t.status === "PREPARING") && minutesSince(t.createdAt, now) >= lateLimit(t) && !alertedLate.current.has(t.id)) {
        alertedLate.current.add(t.id);
        newlyLate = true;
      }
    }
    if (newlyLate && soundRef.current) playChime("ready");
  }, [tickets, now]);

  async function advance(ticket: PosTicketDto, status: PosTicketStatus) {
    setBusy(ticket.id);
    try {
      await posOrdersApi.setTicketStatus(ticket.id, status);
      setLastBumped({ id: ticket.id, prevStatus: ticket.status, number: ticket.number });
      setFresh((prev) => {
        const next = new Set(prev);
        next.delete(ticket.id);
        return next;
      });
      await load();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  }

  async function recallLast() {
    if (!lastBumped) return;
    setBusy(lastBumped.id);
    try {
      await posOrdersApi.setTicketStatus(lastBumped.id, lastBumped.prevStatus);
      toast.success(`Recalled ${lastBumped.number} back to ${lastBumped.prevStatus}.`);
      setLastBumped(null);
      await load();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  }

  async function refresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  async function toggleSound() {
    if (sound) return setSound(false);
    const ok = await unlockAudio();
    setSound(ok);
    if (ok) playChime("new");
    else toast.error("This browser blocked sound. Click the page once and try again.");
  }

  async function toggleTv() {
    if (tv) {
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => undefined);
      setTv(false);
      return;
    }
    setTv(true);
    // TV mode is for a kitchen screen: turn the chime on with the same click.
    if (!sound && (await unlockAudio())) setSound(true);
    await rootRef.current?.requestFullscreen?.().catch(() => undefined);
  }

  function openLinkDialog() {
    setLink(null);
    setLinkCounter(counterId || counters[0]?.id || "");
    setLinkOpen(true);
  }

  async function createLink() {
    if (!linkCounter) return;
    setLinkBusy(true);
    try {
      setLink(await posOrdersApi.displayLink(linkCounter, linkDineIn));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setLinkBusy(false);
    }
  }

  const linkUrl = link ? `${window.location.origin}${link.path}` : "";

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(linkUrl);
      toast.success("Display link copied.");
    } catch {
      toast.error("Could not copy. Select the link and copy it.");
    }
  }

  return (
    <div ref={rootRef} className={cn("flex min-h-[calc(100vh-3.5rem)] flex-col gap-4 bg-canvas p-4 sm:p-6", tv && "h-dvh min-h-dvh overflow-hidden")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex size-8 items-center justify-center rounded-lg border border-accent-line bg-accent-soft text-accent-strong" aria-hidden="true">
            <UtensilsCrossed className="size-4" />
          </span>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight text-ink sm:text-2xl">Kitchen Display</h1>
              {lateCount > 0 && (
                <span className="rounded-md bg-danger/10 px-2 py-0.5 text-xs font-semibold text-danger tabular-nums">
                  {lateCount} late (≥{lateLabel})
                </span>
              )}
            </div>
            {!tv && <p className="text-sm text-ink-muted">Kitchen tickets (KOT) from the counters. Updates every few seconds.</p>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-md border border-line bg-surface p-0.5" role="group" aria-label="Station filter">
            {(
              [
                ["ALL", "All"],
                ["KITCHEN", "Kitchen"],
                ["BAR", "Bar / Drinks"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setStation(id)}
                className={cn(
                  "h-7 rounded px-2.5 text-xs font-semibold",
                  station === id ? "bg-rose-600 text-white" : "text-ink-muted hover:text-ink",
                )}
              >
                {label}
              </button>
            ))}
          </div>
          {lateCount > 0 && (
            <span className="inline-flex h-9 items-center rounded-md bg-rose-500/15 px-2.5 text-xs font-bold text-rose-700 dark:text-rose-300">
              {lateCount} Late ({lateLabel}+)
            </span>
          )}
          {lastBumped && (
            <button
              type="button"
              onClick={() => void recallLast()}
              disabled={busy === lastBumped.id}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-800 hover:bg-amber-100"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" /> Recall {lastBumped.number}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowTally((v) => !v)}
            aria-pressed={showTally}
            className={cn(
              "inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-xs font-medium",
              showTally ? "border-rose-500/30 bg-rose-500/10 text-rose-700" : "border-line bg-surface text-ink hover:bg-control",
            )}
          >
            All-Day Tally ({dishTally.reduce((s, [, q]) => s + q, 0)})
          </button>
          <label className="sr-only" htmlFor="kds-counter">
            Counter
          </label>
          <select
            id="kds-counter"
            value={counterId}
            onChange={(e) => setCounterId(e.target.value)}
            className="h-9 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink focus:border-primary focus:outline-none"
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
            onClick={() => void toggleSound()}
            aria-pressed={sound}
            title={sound ? "Chime on new tickets is on" : "Turn on the chime for new tickets"}
            className={cn(
              "inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors",
              sound ? "border-accent-line bg-accent-soft text-accent-strong" : "border-line bg-surface text-ink hover:bg-control",
            )}
          >
            {sound ? <Volume2 className="size-3.5" aria-hidden="true" /> : <VolumeX className="size-3.5" aria-hidden="true" />}
            Sound
          </button>
          {!tv && (
            <button
              type="button"
              onClick={openLinkDialog}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-medium text-ink transition-colors hover:bg-control"
            >
              <MonitorSmartphone className="size-3.5" aria-hidden="true" />
              Customer screen
            </button>
          )}
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={refreshing}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-medium text-ink transition-colors hover:bg-control disabled:opacity-60"
          >
            {refreshing ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <RefreshCw className="size-3.5" aria-hidden="true" />}
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void toggleTv()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-fg transition-colors hover:bg-primary-hover"
          >
            {tv ? <Minimize2 className="size-3.5" aria-hidden="true" /> : <Maximize2 className="size-3.5" aria-hidden="true" />}
            {tv ? "Exit TV mode" : "TV mode"}
          </button>
        </div>
      </div>

      {showTally && (
        <section className="rounded-xl border border-line bg-surface p-3">
          <p className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-muted">Pending Items Summary</p>
          {dishTally.length === 0 ? (
            <p className="text-xs text-ink-faint">No pending items in queue or preparing.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {dishTally.map(([itemName, qty]) => (
                <span key={itemName} className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-control px-2.5 py-1 text-xs font-semibold text-ink">
                  <span className="rounded bg-rose-600 px-1.5 py-0.5 text-[11px] font-bold text-white tabular-nums">{qty}×</span>
                  {itemName}
                </span>
              ))}
            </div>
          )}
        </section>
      )}

      {tickets === null ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-sm text-ink-muted">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Loading kitchen tickets…
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-3">
          {COLUMNS.map((col) => {
            const list = byStatus.get(col.status) ?? [];
            return (
              <section key={col.status} aria-label={`${col.label} (${list.length})`} className={cn("flex min-h-64 flex-col overflow-hidden rounded-xl border border-t-[3px] border-line bg-surface/60", col.tone)}>
                <header className="flex items-center justify-between border-b border-line bg-surface px-3 py-2.5">
                  <h2 className={cn("flex items-center gap-2 font-semibold text-ink", tv ? "text-lg" : "text-sm")}>
                    <col.icon className={cn("text-ink-muted", tv ? "size-5" : "size-4")} aria-hidden="true" />
                    {col.label}
                  </h2>
                  <span className={cn("rounded-full bg-control px-2 py-0.5 font-semibold tabular-nums text-ink", tv ? "text-sm" : "text-[11px]")}>{list.length}</span>
                </header>
                <div className={cn("flex flex-col gap-2 overflow-y-auto p-2.5", tv ? "flex-1" : "max-h-[calc(100dvh-14rem)]")}>
                  {list.length === 0 && <p className="py-10 text-center text-xs text-ink-faint">Nothing here.</p>}
                  {list.map((t) => {
                    const mins = minutesSince(t.createdAt, now);
                    const isNew = fresh.has(t.id) && t.status === "QUEUED";
                    const limit = lateLimit(t);
                    const isLate = (t.status === "QUEUED" || t.status === "PREPARING") && mins >= limit;
                    return (
                      <article key={t.id} className={cn("rounded-lg border bg-surface p-3 shadow-2xs", isNew ? "border-primary ring-2 ring-primary/25" : isLate ? "border-danger/60 ring-1 ring-danger/25" : "border-line")}>
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className={cn("flex items-center gap-2 font-mono font-semibold text-ink", tv ? "text-lg" : "text-sm")}>
                              {t.number}
                              {isNew && <span className="rounded bg-primary px-1.5 py-px font-sans text-[10px] font-semibold text-primary-fg">New</span>}
                            </p>
                            <p className={cn("truncate text-ink-muted", tv ? "text-sm" : "text-xs")}>
                              {ORDER_TYPE_LABELS[t.orderType]}
                              {t.tableRef ? ` · Table ${t.tableRef}` : ""}
                              {t.customerName ? ` · ${t.customerName}` : ""}
                            </p>
                          </div>
                          <span
                            className={cn(
                              "shrink-0 rounded-md px-2 py-0.5 font-semibold tabular-nums",
                              tv ? "text-sm" : "text-[11px]",
                              mins >= limit ? "bg-danger/10 text-danger" : mins >= limit / 2 ? "bg-warning/10 text-warning" : "bg-control text-ink-muted",
                            )}
                            title="Minutes since the ticket was sent"
                          >
                            {mins} min
                          </span>
                        </div>
                        <ul className="mt-2 space-y-1 border-t border-line/70 pt-2">
                          {t.lines.map((l, i) => (
                            <li key={i} className={cn("text-ink", tv ? "text-lg" : "text-sm")}>
                              <span className="font-semibold tabular-nums">{l.qty} ×</span> {l.itemName}
                              {l.note && <span className={cn("block pl-6 font-medium text-warning", tv ? "text-sm" : "text-xs")}>{l.note}</span>}
                            </li>
                          ))}
                        </ul>
                        <div className="mt-2.5 flex items-center justify-between gap-2">
                          <span className="truncate text-[11px] text-ink-faint">
                            {t.orderNumber} · {t.counterName}
                          </span>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              title="Print 80mm KOT slip"
                              aria-label={`Print KOT ${t.number}`}
                              onClick={() =>
                                printPosKot({
                                  number: t.number,
                                  orderNumber: t.orderNumber,
                                  orderType: ORDER_TYPE_LABELS[t.orderType],
                                  tableRef: t.tableRef,
                                  customerName: t.customerName,
                                  counterName: t.counterName,
                                  createdBy: t.createdBy,
                                  createdAt: t.createdAt,
                                  lines: t.lines,
                                })
                              }
                              className={cn(
                                "inline-flex items-center justify-center rounded-md border border-line bg-surface text-ink-muted hover:text-ink",
                                tv ? "h-11 px-3" : "h-8 px-2",
                              )}
                            >
                              <Printer className={tv ? "size-4" : "size-3.5"} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              disabled={busy === t.id}
                              onClick={() => void advance(t, col.next)}
                              className={cn(
                                "inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-primary font-semibold text-primary-fg transition-colors hover:bg-primary-hover disabled:opacity-60",
                                tv ? "h-11 px-5 text-sm" : "h-8 px-3 text-xs",
                              )}
                            >
                              {busy === t.id && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
                              {col.action}
                            </button>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}

      <Dialog
        open={linkOpen}
        onClose={() => !linkBusy && setLinkOpen(false)}
        title="Customer screen"
        description="A screen at the counter that shows which orders are being prepared and which are ready to collect. It needs no login: open the link on the TV or second monitor."
        size="lg"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setLinkOpen(false)} disabled={linkBusy}>
              Close
            </Button>
            <Button variant="primary" onClick={() => void createLink()} loading={linkBusy} disabled={!linkCounter}>
              {link ? "Create a new link" : "Create link"}
            </Button>
          </div>
        }
      >
        <div className="space-y-3 pb-1 text-sm">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-ink-muted">Counter</span>
              <select
                value={linkCounter}
                onChange={(e) => {
                  setLinkCounter(e.target.value);
                  setLink(null);
                }}
                className="h-9 w-full rounded-md border border-line bg-surface px-2.5 text-sm text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20"
              >
                {counters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} · {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex min-h-9 items-center gap-2 self-end text-sm text-ink">
              <input
                type="checkbox"
                checked={linkDineIn}
                onChange={(e) => {
                  setLinkDineIn(e.target.checked);
                  setLink(null);
                }}
                className="size-4"
              />
              Also show dine-in orders
            </label>
          </div>
          {link && (
            <div className="space-y-2 rounded-lg border border-line bg-canvas p-3">
              <p className="text-xs text-ink-muted">
                Link for <b className="text-ink">{link.counterName}</b>, valid until {new Date(link.expiresAt).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}.
                Anyone with the link sees order numbers only.
              </p>
              <input readOnly value={linkUrl} onFocus={(e) => e.currentTarget.select()} className="h-9 w-full rounded-md border border-line bg-surface px-2.5 font-mono text-xs text-ink" aria-label="Display link" />
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" onClick={() => void copyLink()}>
                  <Copy className="size-3.5" aria-hidden="true" /> Copy link
                </Button>
                <a
                  href={link.path}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20"
                >
                  <ExternalLink className="size-3.5" aria-hidden="true" /> Open
                </a>
              </div>
            </div>
          )}
        </div>
      </Dialog>
    </div>
  );
}
