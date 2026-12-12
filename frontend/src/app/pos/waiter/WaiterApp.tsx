"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  BellRing,
  Check,
  ChefHat,
  LayoutGrid,
  Loader2,
  LogOut,
  MessageSquare,
  Minus,
  Plus,
  QrCode,
  Search,
  Users,
  WifiOff,
  X,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { api, ApiError, BusinessUnitPicker, Centered, isModuleClosed, focusRing, IconButton, LoginScreen, PrimaryButton, Screen, TopBar, tk } from "../_mobile/ui";
import { playChime, unlockAudio } from "@/features/pos/lib/chime";
import type { PosOrderDto, PosTableStatus, PosTicketDto, PosTicketStatus } from "@/features/pos/schemas/pos-orders.schema";
import type { WaiterBoard, WaiterCounter, WaiterMenuItem } from "@/features/pos/schemas/pos-waiter.schema";

const POLL_MS = 5_000;
const COUNTER_KEY = "bridgeone.waiter.counter";
const FLOOR_KEY = "bridgeone.waiter.floor";
/** Quick answers for declining a guest's QR order; the guest's phone shows the reason. */
const DECLINE_REASONS = ["This item is finished", "Kitchen is closing", "Please order with the waiter"];

type Tab = "tables" | "ready" | "guests";

function minutesSince(iso: string | null, now: number) {
  if (!iso) return "";
  const m = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

type CartLine = { qty: number; note: string };
type Cart = Record<string, CartLine>;

const STATUS_STYLE: Record<PosTicketStatus, string> = {
  QUEUED: "bg-slate-500/10 text-slate-600 dark:text-slate-300",
  PREPARING: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  READY: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  SERVED: "bg-blue-500/10 text-blue-700 dark:text-blue-300",
  CANCELLED: "bg-rose-500/10 text-rose-700 dark:text-rose-300",
};
const STATUS_LABEL: Record<PosTicketStatus, string> = { QUEUED: "Queued", PREPARING: "Cooking", READY: "Ready", SERVED: "Served", CANCELLED: "Cancelled" };

function StatusPill({ status }: { status: PosTicketStatus | null }) {
  if (!status) return <span className="rounded-full bg-control px-2 py-0.5 text-[11px] font-semibold tracking-wide text-ink-muted">Not sent</span>;
  return <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold tracking-wide", STATUS_STYLE[status])}>{STATUS_LABEL[status]}</span>;
}

function Stepper({ value, onChange, min = 0, label }: { value: number; onChange: (n: number) => void; min?: number; label: string }) {
  return (
    <div className="flex items-center gap-1" role="group" aria-label={label}>
      <IconButton label={`Less ${label}`} onClick={() => onChange(Math.max(min, value - 1))} disabled={value <= min} className="border border-line bg-surface">
        <Minus className="size-4" aria-hidden="true" />
      </IconButton>
      <span className="w-8 text-center text-base font-semibold tabular-nums text-ink" aria-live="polite">
        {value}
      </span>
      <IconButton label={`More ${label}`} onClick={() => onChange(value + 1)} className="border border-line bg-surface text-rose-600">
        <Plus className="size-4" aria-hidden="true" />
      </IconButton>
    </div>
  );
}

// ── App ──────────────────────────────────────────────────────────────────────

type Phase = "checking" | "login" | "unit" | "denied" | "counters" | "app";
type View = { kind: "floor" } | { kind: "table"; tableId: string } | { kind: "menu"; tableId: string } | { kind: "review"; tableId: string };

export default function WaiterApp() {
  const [phase, setPhase] = useState<Phase>("checking");
  const [userName, setUserName] = useState("");
  const [deniedMsg, setDeniedMsg] = useState("");
  const [counters, setCounters] = useState<WaiterCounter[]>([]);
  const [counterId, setCounterId] = useState("");
  const [board, setBoard] = useState<WaiterBoard | null>(null);
  const [menu, setMenu] = useState<WaiterMenuItem[]>([]);
  const [offline, setOffline] = useState(false);
  const [tab, setTab] = useState<Tab>("tables");
  const [view, setView] = useState<View>({ kind: "floor" });
  const [cart, setCart] = useState<Cart>({});
  const [guests, setGuests] = useState(2);
  const [orderNote, setOrderNote] = useState("");
  const [busy, setBusy] = useState("");
  const [toast, setToast] = useState<{ msg: string; kind: "ok" | "error" } | null>(null);
  // "Seated 25 min" clock; set with each board load (nothing time-based renders before the board).
  const [now, setNow] = useState(0);
  const knownReady = useRef<Set<string> | null>(null);
  const knownGuests = useRef<Set<string> | null>(null);
  const [freshReady, setFreshReady] = useState<Set<string>>(new Set());

  const say = useCallback((msg: string, kind: "ok" | "error" = "ok") => setToast({ msg, kind }), []);
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), toast.kind === "error" ? 6000 : 3000);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  // Browsers allow sound only after a tap; unlock it on the first one.
  useEffect(() => {
    const unlock = () => void unlockAudio();
    window.addEventListener("pointerdown", unlock, { once: true });
    return () => window.removeEventListener("pointerdown", unlock);
  }, []);

  const handleAuthError = useCallback((err: unknown) => {
    if (err instanceof ApiError && err.status === 401) {
      setPhase("login");
      return true;
    }
    if (isModuleClosed(err)) {
      setPhase("unit");
      return true;
    }
    if (err instanceof ApiError && err.status === 403) {
      setDeniedMsg(err.message);
      setPhase("denied");
      return true;
    }
    return false;
  }, []);

  // ── Start: who is signed in, which counter ──
  const start = useCallback(async () => {
    try {
      const me = await api<{ name?: string }>("/api/auth/me");
      setUserName(me?.name ?? "");
      const list = await api<WaiterCounter[]>("/api/pos/waiter");
      setCounters(list);
      const saved = window.localStorage.getItem(COUNTER_KEY) ?? "";
      const pick = list.find((c) => c.id === saved) ?? (list.length === 1 ? list[0] : null);
      if (pick) {
        setCounterId(pick.id);
        setPhase("app");
      } else {
        setPhase("counters");
      }
    } catch (err) {
      if (!handleAuthError(err)) {
        setDeniedMsg(err instanceof Error ? err.message : "Could not start.");
        setPhase("denied");
      }
    }
  }, [handleAuthError]);

  useEffect(() => {
    // The session check is a network call; its result lands asynchronously.
    void Promise.resolve().then(start);
  }, [start]);

  // ── Live board ──
  const loadBoard = useCallback(async () => {
    if (!counterId) return;
    try {
      const next = await api<WaiterBoard>(`/api/pos/waiter/board?counterId=${encodeURIComponent(counterId)}`);
      const ready = new Set(next.tickets.filter((t) => t.status === "READY").map((t) => t.id));
      if (knownReady.current) {
        const added = [...ready].filter((id) => !knownReady.current!.has(id));
        if (added.length) {
          playChime("ready");
          navigator.vibrate?.([180, 80, 180]);
          setFreshReady((s) => new Set([...s, ...added]));
        }
      }
      knownReady.current = ready;
      const guests = new Set(next.guestOrders.map((o) => o.id));
      if (knownGuests.current && [...guests].some((id) => !knownGuests.current!.has(id))) {
        playChime("ready");
        navigator.vibrate?.([120, 60, 120, 60, 120]);
      }
      knownGuests.current = guests;
      setNow(Date.now());
      setBoard(next);
      setOffline(false);
    } catch (err) {
      if (!handleAuthError(err)) setOffline(true);
    }
  }, [counterId, handleAuthError]);

  useEffect(() => {
    if (phase !== "app" || !counterId) return;
    knownReady.current = null;
    knownGuests.current = null;
    void loadBoard();
    api<WaiterMenuItem[]>(`/api/pos/waiter/menu?counterId=${encodeURIComponent(counterId)}`)
      .then(setMenu)
      .catch((err) => !handleAuthError(err) && say(err instanceof Error ? err.message : "Could not load the menu.", "error"));
    const t = window.setInterval(() => {
      if (!document.hidden) void loadBoard();
    }, POLL_MS);
    const onShow = () => !document.hidden && void loadBoard();
    document.addEventListener("visibilitychange", onShow);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [phase, counterId, loadBoard, handleAuthError, say]);

  // ── Actions ──
  async function signIn(phone: string, password: string) {
    setBusy("login");
    try {
      await api("/api/auth/login", { method: "POST", body: { phone: phone.trim(), password } });
      await start();
    } catch (err) {
      say(err instanceof Error ? err.message : "Sign in failed.", "error");
    } finally {
      setBusy("");
    }
  }

  async function signOut() {
    if (Object.keys(cart).length && !window.confirm("Items not sent to the kitchen will be lost. Sign out?")) return;
    await api("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    setCart({});
    setView({ kind: "floor" });
    setPhase("login");
  }

  function chooseCounter(id: string) {
    window.localStorage.setItem(COUNTER_KEY, id);
    if (id !== counterId) {
      setBoard(null);
      setMenu([]);
      setFreshReady(new Set());
    }
    setCounterId(id);
    setCart({});
    setView({ kind: "floor" });
    setPhase("app");
  }

  function openTable(t: PosTableStatus) {
    setCart({});
    setOrderNote("");
    setGuests(t.guestCount || Math.min(Math.max(t.capacity || 2, 1), 4));
    setView(t.orderId ? { kind: "table", tableId: t.id } : { kind: "menu", tableId: t.id });
  }

  function setQty(itemId: string, qty: number) {
    setCart((c) => {
      const next = { ...c };
      if (qty <= 0) delete next[itemId];
      else next[itemId] = { qty, note: c[itemId]?.note ?? "" };
      return next;
    });
  }

  async function sendToKitchen(table: PosTableStatus) {
    const lines = Object.entries(cart).map(([itemId, l]) => ({ itemId, qty: l.qty, note: l.note.trim() || null }));
    if (lines.length === 0) return;
    setBusy("send");
    try {
      const order = table.orderId
        ? await api<PosOrderDto>(`/api/pos/waiter/orders/${table.orderId}`, { method: "PATCH", body: { lines } })
        : await api<PosOrderDto>("/api/pos/waiter/orders", {
            method: "POST",
            body: { counterId, tableId: table.id, guestCount: guests, note: orderNote.trim() || null, lines },
          });
      setCart({});
      setView({ kind: "floor" });
      say(`Sent to the kitchen · ${table.tableName} · ${order.number}`);
      void loadBoard();
    } catch (err) {
      if (!handleAuthError(err)) say(err instanceof Error ? err.message : "Could not send the order.", "error");
    } finally {
      setBusy("");
    }
  }

  async function markServed(ticket: PosTicketDto) {
    setBusy(`served:${ticket.id}`);
    try {
      await api(`/api/pos/waiter/tickets/${ticket.id}/served`, { method: "POST" });
      setFreshReady((s) => {
        const next = new Set(s);
        next.delete(ticket.id);
        return next;
      });
      say(`${ticket.tableRef ?? ticket.orderNumber} served.`);
      await loadBoard();
    } catch (err) {
      if (!handleAuthError(err)) say(err instanceof Error ? err.message : "Could not update the token.", "error");
    } finally {
      setBusy("");
    }
  }

  async function acceptGuest(o: PosOrderDto) {
    setBusy(`guest:${o.id}`);
    try {
      const res = await api<{ order: PosOrderDto; merged: boolean }>(`/api/pos/qr-menu/orders/${o.id}/accept`, { method: "POST" });
      say(res.merged ? `Added to ${res.order.number} · ${o.tableRef} · sent to the kitchen` : `${o.tableRef} · sent to the kitchen`);
    } catch (err) {
      if (!handleAuthError(err)) say(err instanceof Error ? err.message : "Could not accept the order.", "error");
    } finally {
      setBusy("");
      void loadBoard();
    }
  }

  async function declineGuest(o: PosOrderDto, reason: string) {
    setBusy(`guest:${o.id}`);
    try {
      await api(`/api/pos/qr-menu/orders/${o.id}/decline`, { method: "POST", body: { reason } });
      say(`Declined · ${o.tableRef}`);
    } catch (err) {
      if (!handleAuthError(err)) say(err instanceof Error ? err.message : "Could not decline the order.", "error");
    } finally {
      setBusy("");
      void loadBoard();
    }
  }

  const counter = counters.find((c) => c.id === counterId);
  const readyTickets = useMemo(() => (board?.tickets ?? []).filter((t) => t.status === "READY").sort((a, b) => (a.readyAt ?? "").localeCompare(b.readyAt ?? "")), [board]);

  // ── Screens ──
  let body: ReactNode;
  if (phase === "checking") {
    body = (
      <Centered>
        <Loader2 className="size-6 animate-spin text-blue-600" aria-hidden="true" />
        <p className="text-sm text-ink-muted">Loading…</p>
      </Centered>
    );
  } else if (phase === "login") {
    body = <LoginScreen title="Waiter App" icon={<ChefHat className="size-6" aria-hidden="true" />} busy={busy === "login"} onSubmit={signIn} />;
  } else if (phase === "unit") {
    body = (
      <BusinessUnitPicker
        title="Waiter App"
        onPicked={() => {
          setPhase("checking");
          void start();
        }}
        onSignOut={() => void signOut()}
      />
    );
  } else if (phase === "denied") {
    body = (
      <Centered>
        <p className="text-base font-semibold text-ink">Waiter App is not available</p>
        <p className="max-w-sm text-sm text-ink-muted">{deniedMsg || "Ask your manager to give your login the Waiter App permission (POS › Waiter App)."}</p>
        <div className="mt-2 flex gap-2">
          <PrimaryButton
            onClick={() => {
              setPhase("checking");
              void start();
            }}
          >
            Try again
          </PrimaryButton>
          <button type="button" onClick={() => void signOut()} className={cn("min-h-12 rounded-xl border border-line px-5 text-sm font-semibold text-ink", focusRing)}>
            Sign out
          </button>
        </div>
      </Centered>
    );
  } else if (phase === "counters") {
    body = (
      <Screen>
        <TopBar title="Pick your counter" sub={userName} right={<IconButton label="Sign out" onClick={() => void signOut()}><LogOut className="size-5" aria-hidden="true" /></IconButton>} />
        <main className="flex flex-col gap-2 p-4">
          {counters.length === 0 && <p className="text-sm text-ink-muted">No active POS counter. Set one up in ERP › POS › Setup.</p>}
          {counters.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => chooseCounter(c.id)}
              className={cn("flex min-h-14 items-center justify-between rounded-xl border border-line bg-surface px-4 text-left shadow-2xs hover:border-blue-300 active:bg-control", focusRing)}
            >
              <span className="text-[15px] font-semibold text-ink">{c.name}</span>
              <span className="font-mono text-xs font-semibold text-ink-muted">{c.code}</span>
            </button>
          ))}
        </main>
      </Screen>
    );
  } else {
    const tableId = view.kind === "floor" ? null : view.tableId;
    const table = tableId ? board?.floor.find((t) => t.id === tableId) ?? null : null;
    const order = table?.orderId ? board?.orders.find((o) => o.id === table.orderId) ?? null : null;

    if (view.kind === "table" && table) {
      body = (
        <TableScreen
          table={table}
          order={order}
          tickets={(board?.tickets ?? []).filter((t) => t.orderId === table.orderId)}
          now={now}
          busy={busy}
          onBack={() => setView({ kind: "floor" })}
          onAdd={() => setView({ kind: "menu", tableId: table.id })}
          onServed={(t) => void markServed(t)}
        />
      );
    } else if (view.kind === "menu" && table) {
      body = (
        <MenuScreen
          table={table}
          menu={menu}
          cart={cart}
          onQty={setQty}
          onBack={() => {
            if (Object.keys(cart).length && !window.confirm("Discard the items you picked?")) return;
            setCart({});
            setView(table.orderId ? { kind: "table", tableId: table.id } : { kind: "floor" });
          }}
          onReview={() => setView({ kind: "review", tableId: table.id })}
        />
      );
    } else if (view.kind === "review" && table) {
      body = (
        <ReviewScreen
          table={table}
          order={order}
          menu={menu}
          cart={cart}
          guests={guests}
          orderNote={orderNote}
          busy={busy === "send"}
          onGuests={setGuests}
          onOrderNote={setOrderNote}
          onQty={setQty}
          onNote={(itemId, note) => setCart((c) => (c[itemId] ? { ...c, [itemId]: { ...c[itemId], note } } : c))}
          onBack={() => setView({ kind: "menu", tableId: table.id })}
          onSend={() => void sendToKitchen(table)}
        />
      );
    } else {
      body = (
        <FloorScreen
          counterName={counter?.name ?? ""}
          userName={userName}
          board={board}
          offline={offline}
          tab={tab}
          readyTickets={readyTickets}
          freshReady={freshReady}
          now={now}
          busy={busy}
          canSwitch={counters.length > 1}
          onTab={setTab}
          onOpen={openTable}
          onServed={(t) => void markServed(t)}
          onAcceptGuest={(o) => void acceptGuest(o)}
          onDeclineGuest={(o, reason) => void declineGuest(o, reason)}
          onSwitch={() => setPhase("counters")}
          onSignOut={() => void signOut()}
        />
      );
    }
  }

  return (
    <>
      {body}
      {toast && (
        <div className="pointer-events-none fixed inset-x-0 bottom-24 z-50 flex justify-center px-4" role="status" aria-live="polite">
          <p
            className={cn(
              "pointer-events-auto max-w-md rounded-xl px-4 py-3 text-sm font-medium shadow-lg",
              toast.kind === "error" ? "bg-rose-600 text-white" : "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900",
            )}
          >
            {toast.msg}
          </p>
        </div>
      )}
    </>
  );
}

// ── Floor: tables and ready food ─────────────────────────────────────────────

const TABLE_STYLE: Record<PosTableStatus["state"], { card: string; label: string; dot: string }> = {
  FREE: { card: "border-line bg-surface", label: "Free", dot: "bg-slate-300 dark:bg-slate-600" },
  OCCUPIED: { card: "border-blue-200 bg-blue-500/5 dark:border-blue-900", label: "Seated", dot: "bg-blue-600" },
  READY: { card: "border-emerald-300 bg-emerald-500/10 dark:border-emerald-800", label: "Food ready", dot: "bg-emerald-600" },
  RESERVED: { card: "border-amber-200 bg-amber-500/5 dark:border-amber-900", label: "Reserved", dot: "bg-amber-500" },
};

function FloorScreen(props: {
  counterName: string;
  userName: string;
  board: WaiterBoard | null;
  offline: boolean;
  tab: Tab;
  readyTickets: PosTicketDto[];
  freshReady: Set<string>;
  now: number;
  busy: string;
  canSwitch: boolean;
  onTab: (t: Tab) => void;
  onOpen: (t: PosTableStatus) => void;
  onServed: (t: PosTicketDto) => void;
  onAcceptGuest: (o: PosOrderDto) => void;
  onDeclineGuest: (o: PosOrderDto, reason: string) => void;
  onSwitch: () => void;
  onSignOut: () => void;
}) {
  const { board, tab, readyTickets } = props;
  const floors = useMemo(() => [...new Set((board?.floor ?? []).map((t) => t.floorName || "Floor"))], [board]);
  const [floor, setFloor] = useState<string>(() => (typeof window === "undefined" ? "" : window.localStorage.getItem(FLOOR_KEY) ?? ""));
  const activeFloor = floors.includes(floor) ? floor : "";
  const tables = (board?.floor ?? []).filter((t) => !activeFloor || (t.floorName || "Floor") === activeFloor);
  const guestOrders = board?.guestOrders ?? [];
  const [declineFor, setDeclineFor] = useState("");

  function pickFloor(f: string) {
    setFloor(f);
    window.localStorage.setItem(FLOOR_KEY, f);
  }

  return (
    <Screen>
      <TopBar
        title={props.counterName || "Waiter"}
        sub={props.userName}
        right={
          <>
            {props.offline && (
              <span className="mr-1 inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                <WifiOff className="size-3.5" aria-hidden="true" /> Offline
              </span>
            )}
            {props.canSwitch && (
              <button type="button" onClick={props.onSwitch} className={cn("min-h-11 rounded-xl px-3 text-xs font-semibold text-blue-600 hover:bg-control", focusRing)}>
                Counter
              </button>
            )}
            <IconButton label="Sign out" onClick={props.onSignOut}>
              <LogOut className="size-5" aria-hidden="true" />
            </IconButton>
          </>
        }
      />

      <main className="flex-1 p-3 pb-28">
        {!board && (
          <div className="flex justify-center py-16">
            <Loader2 className="size-6 animate-spin text-blue-600" aria-hidden="true" />
          </div>
        )}

        {board && tab === "tables" && (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-1.5">
              <span className="rounded-full bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                Free {tables.filter((t) => t.state === "FREE").length}
              </span>
              <span className="rounded-full bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                Occupied {tables.filter((t) => t.state === "OCCUPIED").length}
              </span>
              <span className="rounded-full bg-rose-500/10 px-2.5 py-1 text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                Ready {tables.filter((t) => t.state === "READY").length}
              </span>
            </div>
            {floors.length > 1 && (
              <div className="-mx-3 mb-3 flex gap-2 overflow-x-auto px-3 pb-1" role="tablist" aria-label="Floor">
                {["", ...floors].map((f) => (
                  <button
                    key={f || "all"}
                    type="button"
                    role="tab"
                    aria-selected={activeFloor === f}
                    onClick={() => pickFloor(f)}
                    className={cn(
                      "min-h-10 shrink-0 rounded-full border px-4 text-xs font-semibold",
                      activeFloor === f ? "border-rose-600 bg-rose-600 text-white" : "border-line bg-surface text-ink-muted",
                      focusRing,
                    )}
                  >
                    {f || "All"}
                  </button>
                ))}
              </div>
            )}
            {tables.length === 0 && <p className="py-10 text-center text-sm text-ink-muted">No tables on this counter&apos;s floor. Add them in ERP › POS › Setup › Floor &amp; Table.</p>}
            <ul className="grid grid-cols-2 gap-2.5 min-[420px]:grid-cols-3">
              {tables.map((t) => {
                const s = TABLE_STYLE[t.state];
                return (
                  <li key={t.id}>
                    <button
                      type="button"
                      onClick={() => props.onOpen(t)}
                      className={cn("flex min-h-24 w-full flex-col items-start justify-between rounded-2xl border p-3 text-left shadow-2xs active:scale-[0.98]", s.card, focusRing)}
                    >
                      <span className="flex w-full items-center justify-between gap-2">
                        <span className="truncate text-lg font-bold tracking-tight text-ink">{t.tableName}</span>
                        <span className={cn("size-2.5 shrink-0 rounded-full", s.dot, t.state === "READY" && "motion-safe:animate-pulse")} aria-hidden="true" />
                      </span>
                      <span className="text-xs font-medium text-ink-muted">
                        {t.orderId ? (
                          <>
                            {s.label} · {minutesSince(t.since, props.now)}
                            <br />
                            <span className="font-semibold text-ink">{tk(t.orderTotal)}</span>
                            {t.guestCount ? <> · {t.guestCount} guests</> : null}
                          </>
                        ) : (
                          <>
                            {s.label}
                            {t.capacity ? <> · {t.capacity} seats</> : null}
                          </>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}

        {board && tab === "ready" && (
          <section aria-label="Food ready to serve" className="flex flex-col gap-2.5">
            {readyTickets.length === 0 && <p className="py-10 text-center text-sm text-ink-muted">Nothing waiting at the pass. You will hear a chime when food is ready.</p>}
            {readyTickets.map((t) => (
              <article
                key={t.id}
                className={cn(
                  "rounded-2xl border bg-surface p-4 shadow-2xs",
                  props.freshReady.has(t.id) ? "border-emerald-400 ring-2 ring-emerald-500/20" : "border-line",
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-lg font-bold tracking-tight text-ink">{t.tableRef || t.customerName || t.orderNumber}</p>
                    <p className="font-mono text-xs font-semibold text-ink-muted">
                      {t.number} · ready {minutesSince(t.readyAt, props.now)} ago
                    </p>
                  </div>
                  <PrimaryButton busy={props.busy === `served:${t.id}`} disabled={!!props.busy} onClick={() => props.onServed(t)} className="min-h-11 bg-emerald-600 px-4 hover:bg-emerald-700 active:bg-emerald-800">
                    {props.busy !== `served:${t.id}` && <Check className="size-4" aria-hidden="true" />}
                    Served
                  </PrimaryButton>
                </div>
                <ul className="mt-3 space-y-1 border-t border-line pt-3 text-sm text-ink">
                  {t.lines.map((l, i) => (
                    <li key={i}>
                      <span className="font-semibold tabular-nums">{l.qty}×</span> {l.itemName}
                      {l.note && <span className="block pl-6 text-xs text-amber-700 dark:text-amber-300">{l.note}</span>}
                    </li>
                  ))}
                </ul>
              </article>
            ))}
          </section>
        )}

        {board && tab === "guests" && (
          <section aria-label="Guest orders from the table QR code" className="flex flex-col gap-2.5">
            {guestOrders.length === 0 && <p className="py-10 text-center text-sm text-ink-muted">No guest order is waiting. Orders sent from a table&apos;s QR code show up here; you will hear a chime.</p>}
            {guestOrders.map((o) => {
              const busy = props.busy === `guest:${o.id}`;
              return (
                <article key={o.id} className="rounded-2xl border border-amber-300 bg-surface p-4 shadow-2xs dark:border-amber-800">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-lg font-bold tracking-tight text-ink">{o.tableRef}</p>
                      <p className="text-xs font-medium text-ink-muted">
                        {minutesSince(o.createdAt, props.now)} ago{o.customerName ? ` · ${o.customerName}` : ""}
                      </p>
                    </div>
                    <p className="text-base font-bold tabular-nums text-ink">{tk(o.total)}</p>
                  </div>
                  <ul className="mt-3 space-y-1 border-t border-line pt-3 text-sm text-ink">
                    {o.lines.map((l) => (
                      <li key={l.id}>
                        <span className="font-semibold tabular-nums">{l.qty}×</span> {l.itemName}
                        {l.note && <span className="block pl-6 text-xs text-amber-700 dark:text-amber-300">{l.note}</span>}
                      </li>
                    ))}
                  </ul>
                  {o.note && <p className="mt-2 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">{o.note}</p>}
                  {declineFor === o.id ? (
                    <div className="mt-3 flex flex-col gap-2">
                      <p className="text-xs font-semibold text-ink-muted">Why? The guest sees this.</p>
                      {DECLINE_REASONS.map((r) => (
                        <button
                          key={r}
                          type="button"
                          disabled={!!props.busy}
                          onClick={() => {
                            setDeclineFor("");
                            props.onDeclineGuest(o, r);
                          }}
                          className={cn("min-h-11 rounded-xl border border-line px-4 text-left text-sm font-medium text-ink hover:bg-rose-500/10 disabled:opacity-60", focusRing)}
                        >
                          {r}
                        </button>
                      ))}
                      <button type="button" onClick={() => setDeclineFor("")} className={cn("min-h-11 rounded-xl px-4 text-sm font-semibold text-ink-muted hover:bg-control", focusRing)}>
                        Keep the order
                      </button>
                    </div>
                  ) : (
                    <div className="mt-3 flex gap-2">
                      <PrimaryButton busy={busy} disabled={!!props.busy} onClick={() => props.onAcceptGuest(o)} className="min-h-11 flex-1">
                        {!busy && <Check className="size-4" aria-hidden="true" />}
                        Accept
                      </PrimaryButton>
                      <button
                        type="button"
                        disabled={!!props.busy}
                        onClick={() => setDeclineFor(o.id)}
                        className={cn("inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-line px-4 text-sm font-semibold text-ink hover:bg-rose-500/10 disabled:opacity-60", focusRing)}
                      >
                        <X className="size-4" aria-hidden="true" />
                        Decline
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </section>
        )}
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 backdrop-blur" style={{ paddingBottom: "env(safe-area-inset-bottom)" }} aria-label="Waiter">
        <div className="mx-auto grid max-w-xl grid-cols-3">
          {(
            [
              { id: "tables", label: "Tables", icon: LayoutGrid, count: 0, tone: "" },
              { id: "ready", label: "Ready to serve", icon: BellRing, count: readyTickets.length, tone: "bg-emerald-600" },
              { id: "guests", label: "Guest orders", icon: QrCode, count: guestOrders.length, tone: "bg-amber-600" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              aria-current={tab === t.id ? "page" : undefined}
              onClick={() => props.onTab(t.id)}
              className={cn("flex min-h-16 flex-col items-center justify-center gap-1 text-xs font-semibold", tab === t.id ? "text-blue-600" : "text-ink-muted", focusRing)}
            >
              <span className="relative">
                <t.icon className="size-5" aria-hidden="true" />
                {t.count > 0 && (
                  <span className={cn("absolute -top-2 -right-3 min-w-5 rounded-full px-1.5 text-center text-[11px] leading-5 font-bold text-white tabular-nums", t.tone)}>{t.count}</span>
                )}
              </span>
              {t.label}
            </button>
          ))}
        </div>
      </nav>
    </Screen>
  );
}

// ── One table: what was ordered and its kitchen state ───────────────────────

function TableScreen(props: {
  table: PosTableStatus;
  order: PosOrderDto | null;
  tickets: PosTicketDto[];
  now: number;
  busy: string;
  onBack: () => void;
  onAdd: () => void;
  onServed: (t: PosTicketDto) => void;
}) {
  const { table, order } = props;
  const ready = props.tickets.filter((t) => t.status === "READY");
  return (
    <Screen>
      <TopBar
        title={`Table ${table.tableName}`}
        sub={order ? `${order.number} · ${minutesSince(order.createdAt, props.now)}${order.guestCount ? ` · ${order.guestCount} guests` : ""}` : "Loading order…"}
        left={
          <IconButton label="Back to tables" onClick={props.onBack}>
            <ArrowLeft className="size-5" aria-hidden="true" />
          </IconButton>
        }
      />
      <main className="flex-1 p-3 pb-28">
        {ready.map((t) => (
          <div key={t.id} className="mb-3 flex items-center justify-between gap-3 rounded-2xl border border-emerald-300 bg-emerald-500/10 p-3 dark:border-emerald-800">
            <p className="text-sm font-semibold text-emerald-800 dark:text-emerald-200">
              {t.number} is ready · {t.lines.reduce((s, l) => s + l.qty, 0)} items
            </p>
            <PrimaryButton busy={props.busy === `served:${t.id}`} disabled={!!props.busy} onClick={() => props.onServed(t)} className="min-h-11 bg-emerald-600 px-4 hover:bg-emerald-700">
              Served
            </PrimaryButton>
          </div>
        ))}
        {order && (
          <section className="rounded-2xl border border-line bg-surface shadow-2xs" aria-label="Ordered items">
            <ul className="divide-y divide-line">
              {order.lines.map((l) => (
                <li key={l.id} className="flex items-start justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-sm text-ink">
                      <span className="font-semibold tabular-nums">{l.qty}×</span> {l.itemName}
                    </p>
                    {l.note && <p className="text-xs text-amber-700 dark:text-amber-300">{l.note}</p>}
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className="text-sm font-semibold tabular-nums text-ink">{tk(l.amount)}</span>
                    <StatusPill status={l.kitchenStatus} />
                  </div>
                </li>
              ))}
            </ul>
            <div className="flex items-center justify-between border-t border-line px-4 py-3">
              <span className="text-sm font-semibold text-ink-muted">Total so far</span>
              <span className="text-base font-bold tabular-nums text-ink">{tk(order.total)}</span>
            </div>
          </section>
        )}
        <p className="mt-3 px-1 text-xs text-ink-muted">The bill is printed and paid at the till.</p>
      </main>
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 p-3 backdrop-blur" style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 0.75rem)" }}>
        <div className="mx-auto max-w-xl">
          <PrimaryButton onClick={props.onAdd} disabled={!order || order.status === "BILLING"} className="w-full">
            <Plus className="size-5" aria-hidden="true" /> Add items
          </PrimaryButton>
        </div>
      </div>
    </Screen>
  );
}

// ── Menu: pick items ─────────────────────────────────────────────────────────

function cartTotals(cart: Cart, menu: WaiterMenuItem[]) {
  const byId = new Map(menu.map((m) => [m.id, m]));
  let items = 0;
  let total = 0;
  for (const [id, l] of Object.entries(cart)) {
    items += l.qty;
    total += l.qty * (byId.get(id)?.rate ?? 0);
  }
  return { items, total: Math.round(total * 100) / 100 };
}

function MenuScreen(props: {
  table: PosTableStatus;
  menu: WaiterMenuItem[];
  cart: Cart;
  onQty: (itemId: string, qty: number) => void;
  onBack: () => void;
  onReview: () => void;
}) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const categories = useMemo(() => [...new Set(props.menu.map((m) => m.category))].sort(), [props.menu]);
  const q = search.trim().toLowerCase();
  const items = props.menu.filter((m) => (!category || m.category === category) && (!q || m.name.toLowerCase().includes(q) || m.code.toLowerCase().includes(q)));
  const { items: count, total } = cartTotals(props.cart, props.menu);

  return (
    <Screen>
      <TopBar
        title={`Table ${props.table.tableName}`}
        sub={props.table.orderId ? "Add items" : "New order"}
        left={
          <IconButton label="Back" onClick={props.onBack}>
            <ArrowLeft className="size-5" aria-hidden="true" />
          </IconButton>
        }
      />
      <div className="sticky top-14 z-10 border-b border-line bg-canvas/95 px-3 pt-3 pb-2 backdrop-blur">
        <label className="relative block">
          <span className="sr-only">Search the menu</span>
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-faint" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search item or code"
            className={cn("min-h-12 w-full rounded-xl border border-line bg-surface pr-3 pl-9 text-base text-ink", focusRing)}
          />
        </label>
        {categories.length > 1 && (
          <div className="-mx-3 mt-2 flex gap-2 overflow-x-auto px-3 pb-1" role="tablist" aria-label="Category">
            {["", ...categories].map((c) => (
              <button
                key={c || "all"}
                type="button"
                role="tab"
                aria-selected={category === c}
                onClick={() => setCategory(c)}
                className={cn(
                  "min-h-10 shrink-0 rounded-full border px-4 text-xs font-semibold",
                  category === c ? "border-rose-600 bg-rose-600 text-white" : "border-line bg-surface text-ink-muted",
                  focusRing,
                )}
              >
                {c || "All"}
              </button>
            ))}
          </div>
        )}
      </div>
      <main className="flex-1 px-3 pt-2 pb-28">
        {props.menu.length === 0 && (
          <div className="flex justify-center py-16">
            <Loader2 className="size-6 animate-spin text-blue-600" aria-hidden="true" />
          </div>
        )}
        {props.menu.length > 0 && items.length === 0 && <p className="py-10 text-center text-sm text-ink-muted">No item matches “{search}”.</p>}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {items.map((m) => {
            const qty = props.cart[m.id]?.qty ?? 0;
            return (
              <article
                key={m.id}
                className={cn(
                  "flex flex-col overflow-hidden rounded-2xl border bg-surface shadow-2xs",
                  qty > 0 ? "border-rose-500 ring-1 ring-rose-500/30" : "border-line",
                )}
              >
                <button
                  type="button"
                  onClick={() => props.onQty(m.id, qty + 1)}
                  className="relative aspect-[16/10] w-full overflow-hidden bg-control text-left"
                  aria-label={`Add ${m.name}`}
                >
                  {m.imageUrl ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={m.imageUrl}
                      alt={m.name}
                      loading="lazy"
                      onError={(e) => {
                        e.currentTarget.style.display = "none";
                      }}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-base font-bold text-ink-faint">
                      {m.name.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                </button>
                <div className="flex flex-1 flex-col gap-2 p-2.5">
                  <button
                    type="button"
                    onClick={() => props.onQty(m.id, qty + 1)}
                    className={cn("line-clamp-2 text-left text-sm font-semibold leading-snug text-ink", focusRing)}
                  >
                    {m.name}
                  </button>
                  <div className="mt-auto flex items-center justify-between gap-2 pt-1">
                    <span className="text-sm font-bold text-emerald-700 tabular-nums dark:text-emerald-400">{tk(m.rate)}</span>
                    {qty > 0 ? (
                      <Stepper value={qty} onChange={(n) => props.onQty(m.id, n)} label={m.name} />
                    ) : (
                      <button
                        type="button"
                        onClick={() => props.onQty(m.id, 1)}
                        aria-label={`Add ${m.name}`}
                        className={cn(
                          "inline-flex min-h-9 items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-600 hover:text-white dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300",
                          focusRing,
                        )}
                      >
                        <Plus className="size-3.5" aria-hidden="true" /> Add
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </main>
      {count > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 p-3 backdrop-blur" style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 0.75rem)" }}>
          <div className="mx-auto max-w-xl">
            <PrimaryButton onClick={props.onReview} className="w-full justify-between rounded-2xl bg-rose-600 shadow-lg hover:bg-rose-700">
              <span>Review order</span>
              <span className="tabular-nums">
                {count} items · {tk(total)}
              </span>
            </PrimaryButton>
          </div>
        </div>
      )}
    </Screen>
  );
}

// ── Review and send ──────────────────────────────────────────────────────────

function ReviewScreen(props: {
  table: PosTableStatus;
  order: PosOrderDto | null;
  menu: WaiterMenuItem[];
  cart: Cart;
  guests: number;
  orderNote: string;
  busy: boolean;
  onGuests: (n: number) => void;
  onOrderNote: (s: string) => void;
  onQty: (itemId: string, qty: number) => void;
  onNote: (itemId: string, note: string) => void;
  onBack: () => void;
  onSend: () => void;
}) {
  const byId = new Map(props.menu.map((m) => [m.id, m]));
  const lines = Object.entries(props.cart);
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const { items, total } = cartTotals(props.cart, props.menu);
  const isNew = !props.table.orderId;
  const unsent = props.order?.lines.filter((l) => !l.ticketId) ?? [];

  useEffect(() => {
    if (lines.length === 0) props.onBack();
  });

  return (
    <Screen>
      <TopBar
        title={`Table ${props.table.tableName}`}
        sub={isNew ? "Check the order, then send it" : "Check the new items, then send them"}
        left={
          <IconButton label="Back to the menu" onClick={props.onBack} disabled={props.busy}>
            <ArrowLeft className="size-5" aria-hidden="true" />
          </IconButton>
        }
      />
      <main className="flex flex-1 flex-col gap-3 p-3 pb-28">
        {isNew && (
          <section className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-3 shadow-2xs">
            <span className="flex items-center gap-2 text-sm font-semibold text-ink">
              <Users className="size-4 text-ink-muted" aria-hidden="true" /> Guests
            </span>
            <Stepper value={props.guests} onChange={props.onGuests} min={1} label="guests" />
          </section>
        )}

        <section className="rounded-2xl border border-line bg-surface shadow-2xs" aria-label="Items to send">
          <ul className="divide-y divide-line">
            {lines.map(([itemId, l]) => {
              const m = byId.get(itemId);
              return (
                <li key={itemId} className="px-3 py-2">
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[15px] font-medium text-ink">{m?.name ?? "Item"}</p>
                      <p className="text-xs text-ink-muted tabular-nums">{tk((m?.rate ?? 0) * l.qty)}</p>
                    </div>
                    <IconButton label={`Note for ${m?.name ?? "item"}`} onClick={() => setNoteFor(noteFor === itemId ? null : itemId)} className={cn(l.note && "text-amber-600")}>
                      <MessageSquare className="size-4" aria-hidden="true" />
                    </IconButton>
                    <Stepper value={l.qty} onChange={(n) => props.onQty(itemId, n)} label={m?.name ?? "item"} />
                  </div>
                  {(noteFor === itemId || l.note) && (
                    <div className="mt-2 space-y-2 rounded-xl border border-line bg-control/60 p-2.5">
                      <div className="flex flex-wrap gap-1">
                        {["Starter", "Main", "Dessert", "Drinks", "S1", "S2", "S3", "S4", "Less Spicy", "Extra Spicy", "No Onion"].map((tag) => {
                          const has = l.note.toLowerCase().includes(tag.toLowerCase());
                          return (
                            <button
                              key={tag}
                              type="button"
                              onClick={() => {
                                const parts = l.note.split(",").map((s) => s.trim()).filter(Boolean);
                                const next = has
                                  ? parts.filter((p) => p.toLowerCase() !== tag.toLowerCase()).join(", ")
                                  : [...parts, tag].join(", ");
                                props.onNote(itemId, next.slice(0, 200));
                              }}
                              className={cn(
                                "rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                                has ? "border-rose-600 bg-rose-50 text-rose-700" : "border-line bg-surface text-ink-muted",
                              )}
                            >
                              {tag}
                            </button>
                          );
                        })}
                      </div>
                      <input
                        value={l.note}
                        onChange={(e) => props.onNote(itemId, e.target.value.slice(0, 200))}
                        placeholder="Course, seat or kitchen note…"
                        aria-label={`Kitchen note for ${m?.name ?? "item"}`}
                        autoFocus={noteFor === itemId && !l.note}
                        className={cn("min-h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink", focusRing)}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="flex items-center justify-between border-t border-line px-4 py-3">
            <span className="text-sm font-semibold text-ink-muted">{items} items</span>
            <span className="text-base font-bold tabular-nums text-ink">{tk(total)}</span>
          </div>
        </section>

        {unsent.length > 0 && (
          <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-800 dark:text-amber-200">
            The till also saved {unsent.length} item{unsent.length > 1 ? "s" : ""} for this table that did not go to the kitchen yet. They go with this round.
          </p>
        )}

        {isNew && (
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-ink-muted">Order note (optional)</span>
            <input
              value={props.orderNote}
              onChange={(e) => props.onOrderNote(e.target.value.slice(0, 300))}
              placeholder="Birthday, allergy, VIP…"
              className={cn("min-h-12 w-full rounded-xl border border-line bg-surface px-3 text-base text-ink", focusRing)}
            />
          </label>
        )}
      </main>
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 p-3 backdrop-blur" style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 0.75rem)" }}>
        <div className="mx-auto flex max-w-xl">
          <PrimaryButton busy={props.busy} onClick={props.onSend} className="flex-1 rounded-2xl bg-rose-600 hover:bg-rose-700">
            {!props.busy && <ChefHat className="size-5" aria-hidden="true" />}
            Send to kitchen
          </PrimaryButton>
        </div>
      </div>
    </Screen>
  );
}
