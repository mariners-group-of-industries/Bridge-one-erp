"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { AlertTriangle, BadgePercent, Ban, BellRing, ChefHat, Clock, LogOut, RefreshCw, Star, Store, TrendingDown, TrendingUp, Wallet, WifiOff } from "lucide-react";
import { cn } from "@/lib/cn";
import { PosTerminal } from "@/components/icons/pos-terminal";
import { api, ApiError, BusinessUnitPicker, Centered, isModuleClosed, focusRing, IconButton, LoginScreen, PrimaryButton, Screen, Spinner, TopBar, tk } from "../_mobile/ui";
import type { OwnerAlert, OwnerOverview, OwnerTotals } from "@/features/pos/schemas/pos-owner.schema";

/** Today refreshes on its own while the screen is visible. */
const POLL_MS = 60_000;
const UNIT_KEY = "bridgeone.owner.unit";

type Phase = "checking" | "login" | "unit" | "denied" | "app";

/** Today in Bangladesh (UTC+6), as the server counts business days. */
import { dhakaToday } from "@/features/pos/lib/dhaka-date";
const dhakaTime = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Dhaka" });
const dayLabel = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** "+12%" against an earlier figure (no figure then → nothing to compare). */
function change(now: number, then: number) {
  if (then <= 0) return null;
  return Math.round(((now - then) / then) * 100);
}

function Card({ title, icon, children, className }: { title?: string; icon?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-2xl border border-line bg-surface p-4 shadow-2xs", className)}>
      {title && (
        <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-ink">
          {icon && <span className="text-ink-muted [&_svg]:size-4">{icon}</span>}
          {title}
        </h2>
      )}
      {children}
    </section>
  );
}

function Compare({ label, now, then }: { label: string; now: number; then: OwnerTotals }) {
  const pct = change(now, then.net);
  const up = pct !== null && pct >= 0;
  return (
    <div className="flex-1 rounded-xl bg-control px-3 py-2">
      <p className="text-[11px] font-medium text-ink-muted">{label}</p>
      <p className="text-sm font-semibold tabular-nums text-ink">{tk(then.net)}</p>
      {pct === null ? (
        <p className="text-[11px] text-ink-faint">No sales then</p>
      ) : (
        <p className={cn("flex items-center gap-1 text-xs font-semibold tabular-nums", up ? "text-emerald-600" : "text-rose-600")}>
          {up ? <TrendingUp className="size-3.5" aria-hidden="true" /> : <TrendingDown className="size-3.5" aria-hidden="true" />}
          {up ? "+" : ""}
          {pct}%
        </p>
      )}
    </div>
  );
}

const ALERT_STYLE: Record<OwnerAlert["kind"], { icon: ReactNode; tone: string; label: string }> = {
  VOID: { icon: <Ban />, tone: "bg-rose-500/10 text-rose-600", label: "Void" },
  DISCOUNT: { icon: <BadgePercent />, tone: "bg-amber-500/10 text-amber-600", label: "Discount" },
  VARIANCE: { icon: <Wallet />, tone: "bg-rose-500/10 text-rose-600", label: "Cash" },
  CANCELLED: { icon: <AlertTriangle />, tone: "bg-amber-500/10 text-amber-600", label: "Cancelled" },
};

export default function OwnerApp() {
  const [phase, setPhase] = useState<Phase>("checking");
  const [deniedMsg, setDeniedMsg] = useState("");
  const [userName, setUserName] = useState("");
  const [date, setDate] = useState("");
  const [unitId, setUnitId] = useState("");
  const [data, setData] = useState<OwnerOverview | null>(null);
  const [feedbacks, setFeedbacks] = useState<{ id: string; name: string; payload?: { actionType?: string; tableName?: string; rating?: number | null; comment?: string | null; createdAt?: string } }[]>([]);
  const [loading, setLoading] = useState(false);
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState("");
  const [loginError, setLoginError] = useState("");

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

  const load = useCallback(
    async (forDate: string, forUnit: string) => {
      setLoading(true);
      try {
        const q = new URLSearchParams();
        if (forDate) q.set("date", forDate);
        if (forUnit) q.set("businessUnitId", forUnit);
        const next = await api<OwnerOverview>(`/api/pos/owner?${q}`);
        setData(next);
        const fbUnit = forUnit || next.units[0]?.id || "";
        if (fbUnit) {
          api<{ id: string; name: string; payload?: { actionType?: string; tableName?: string; rating?: number | null; comment?: string | null; createdAt?: string } }[]>(
            `/api/pos/setup?kind=CUSTOMER_FEEDBACK&businessUnitId=${encodeURIComponent(fbUnit)}`,
          )
            .then((rows) => setFeedbacks(Array.isArray(rows) ? rows.slice(-8).reverse() : []))
            .catch(() => setFeedbacks([]));
        }
        setOffline(false);
        setPhase("app");
      } catch (err) {
        if (handleAuthError(err)) return;
        // A saved business unit that is no longer visible: fall back to all units.
        if (err instanceof ApiError && err.status === 400 && forUnit) {
          window.localStorage.removeItem(UNIT_KEY);
          setUnitId("");
          try {
            setData(await api<OwnerOverview>(forDate ? `/api/pos/owner?date=${forDate}` : "/api/pos/owner"));
            setPhase("app");
          } catch (retryErr) {
            if (!handleAuthError(retryErr)) setOffline(true);
          }
          return;
        }
        if (err instanceof ApiError && err.status === 0) setOffline(true);
        else {
          setDeniedMsg(err instanceof Error ? err.message : "Could not load the day.");
          setPhase((p) => (p === "app" ? p : "denied"));
        }
      } finally {
        setLoading(false);
      }
    },
    [handleAuthError],
  );

  const start = useCallback(async () => {
    try {
      const me = await api<{ name?: string }>("/api/auth/me");
      setUserName(me?.name ?? "");
      const savedUnit = window.localStorage.getItem(UNIT_KEY) ?? "";
      setUnitId(savedUnit);
      setDate(dhakaToday());
      await load("", savedUnit);
    } catch (err) {
      if (!handleAuthError(err)) {
        setDeniedMsg(err instanceof Error ? err.message : "Could not start.");
        setPhase("denied");
      }
    }
  }, [handleAuthError, load]);

  useEffect(() => {
    // The session check is a network call; its result lands asynchronously.
    void Promise.resolve().then(start);
  }, [start]);

  // Today keeps itself fresh while visible.
  useEffect(() => {
    if (phase !== "app" || !data?.isToday) return;
    const t = window.setInterval(() => {
      if (!document.hidden) void load(date, unitId);
    }, POLL_MS);
    const onShow = () => !document.hidden && void load(date, unitId);
    document.addEventListener("visibilitychange", onShow);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [phase, data?.isToday, date, unitId, load]);

  async function signIn(phone: string, password: string) {
    setBusy("login");
    setLoginError("");
    try {
      await api("/api/auth/login", { method: "POST", body: { phone, password } });
      await start();
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : "Sign in failed.");
    } finally {
      setBusy("");
    }
  }

  async function signOut() {
    await api("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    setData(null);
    setPhase("login");
  }

  function chooseUnit(id: string) {
    if (id) window.localStorage.setItem(UNIT_KEY, id);
    else window.localStorage.removeItem(UNIT_KEY);
    setUnitId(id);
    void load(date, id);
  }

  function chooseDate(next: string) {
    if (!next) return;
    setDate(next);
    void load(next, unitId);
  }

  if (phase === "checking") {
    return (
      <Centered>
        <Spinner />
        <p className="text-sm text-ink-muted">Loading…</p>
      </Centered>
    );
  }
  if (phase === "login") {
    return (
      <>
        <LoginScreen title="Owner App" icon={<PosTerminal className="size-6" aria-hidden="true" />} busy={busy === "login"} onSubmit={signIn} />
        {loginError && (
          <p role="alert" className="fixed inset-x-4 bottom-6 mx-auto max-w-sm rounded-xl bg-rose-600 px-4 py-3 text-sm font-medium text-white shadow-lg">
            {loginError}
          </p>
        )}
      </>
    );
  }
  if (phase === "unit") {
    return (
      <BusinessUnitPicker
        title="Owner App"
        onPicked={() => {
          setPhase("checking");
          void start();
        }}
        onSignOut={() => void signOut()}
      />
    );
  }
  if (phase === "denied" || !data) {
    return (
      <Centered>
        <p className="text-base font-semibold text-ink">Owner App is not available</p>
        <p className="max-w-sm text-sm text-ink-muted">{deniedMsg || "Ask your administrator to give your login the Owner App permission (POS › Owner App)."}</p>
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
  }

  const unitName = data.units.find((u) => u.id === data.businessUnitId)?.name ?? (data.units.length === 1 ? data.units[0].name : "All business units");
  const maxHour = Math.max(1, ...data.hours.map((h) => h.net));
  // Show the trading hours: first to last hour with sales (at least 9 am – 9 pm).
  const active = data.hours.filter((h) => h.bills > 0).map((h) => h.hour);
  const from = Math.min(9, ...active);
  const to = Math.max(21, ...active);
  const shownHours = data.hours.filter((h) => h.hour >= from && h.hour <= to);
  const methodTotal = data.methods.reduce((s, m) => s + m.amount, 0);
  const methods = data.methods.filter((m) => m.amount > 0 || m.bills > 0);

  return (
    <Screen>
      <TopBar
        title="Owner App"
        sub={`${unitName}${userName ? ` · ${userName}` : ""}`}
        right={
          <>
            <IconButton label="Refresh" onClick={() => void load(date, unitId)} disabled={loading}>
              <RefreshCw className={cn("size-5", loading && "animate-spin")} aria-hidden="true" />
            </IconButton>
            <IconButton label="Sign out" onClick={() => void signOut()}>
              <LogOut className="size-5" aria-hidden="true" />
            </IconButton>
          </>
        }
      />

      <main className="flex flex-col gap-3 p-3 pb-8" style={{ paddingBottom: "max(2rem, env(safe-area-inset-bottom))" }}>
        {offline && (
          <p role="status" className="flex items-center gap-2 rounded-xl bg-amber-500/10 px-3 py-2 text-sm font-medium text-amber-700 dark:text-amber-300">
            <WifiOff className="size-4" aria-hidden="true" /> No connection — showing the last figures.
          </p>
        )}

        {/* Day and business unit */}
        <div className="flex gap-2">
          <label className="flex-1">
            <span className="sr-only">Day</span>
            <input
              type="date"
              value={date}
              max={dhakaToday()}
              onChange={(e) => chooseDate(e.target.value)}
              className={cn("min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink", focusRing)}
            />
          </label>
          {data.units.length > 1 && (
            <label className="flex-1">
              <span className="sr-only">Business unit</span>
              <select value={unitId} onChange={(e) => chooseUnit(e.target.value)} className={cn("min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink", focusRing)}>
                <option value="">All business units</option>
                {data.units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {/* Sales */}
        <Card>
          <p className="text-xs font-medium text-ink-muted">
            {data.isToday ? `Today so far · updated ${dhakaTime(data.asOf)}` : dayLabel(data.date)}
          </p>
          <p className="mt-1 text-3xl font-bold tracking-tight tabular-nums text-ink">{tk(data.sales.net)}</p>
          <p className="mt-1 text-sm text-ink-muted">
            {data.sales.bills} bill{data.sales.bills === 1 ? "" : "s"} · average {tk(data.sales.avgBill)}
          </p>
          <div className="mt-3 flex gap-2">
            <Compare label={data.compare.upToNow ? "Yesterday, same time" : "Day before"} now={data.sales.net} then={data.compare.yesterday} />
            <Compare label={data.compare.upToNow ? "Last week, same time" : "Same day last week"} now={data.sales.net} then={data.compare.lastWeek} />
          </div>
          <dl className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
            <div className="rounded-lg bg-control px-2 py-1.5">
              <dt className="text-ink-muted">Discount</dt>
              <dd className="font-semibold tabular-nums text-ink">{tk(data.sales.discount)}</dd>
            </div>
            <div className="rounded-lg bg-control px-2 py-1.5">
              <dt className="text-ink-muted">VAT</dt>
              <dd className="font-semibold tabular-nums text-ink">{tk(data.sales.vat)}</dd>
            </div>
            <div className="rounded-lg bg-control px-2 py-1.5">
              <dt className="text-ink-muted">Voids</dt>
              <dd className={cn("font-semibold tabular-nums", data.sales.voids ? "text-rose-600" : "text-ink")}>
                {data.sales.voids} · {tk(data.sales.voidTotal)}
              </dd>
            </div>
          </dl>
        </Card>

        {/* Now (today only) */}
        {data.live && (
          <Card title="Right now" icon={<ChefHat />}>
            <div className="grid grid-cols-2 gap-2 text-sm">
              <div className="rounded-xl bg-control px-3 py-2">
                <p className="text-xs text-ink-muted">Running orders</p>
                <p className="font-semibold tabular-nums text-ink">
                  {data.live.runningOrders} · {tk(data.live.runningValue)}
                </p>
              </div>
              <div className="rounded-xl bg-control px-3 py-2">
                <p className="text-xs text-ink-muted">Kitchen</p>
                <p className="font-semibold tabular-nums text-ink">
                  {data.live.queued} waiting · {data.live.preparing} cooking · {data.live.ready} ready
                </p>
              </div>
              <div className="rounded-xl bg-control px-3 py-2">
                <p className="text-xs text-ink-muted">Longest wait</p>
                <p className={cn("font-semibold tabular-nums", (data.live.oldestWaitMin ?? 0) >= 20 ? "text-rose-600" : "text-ink")}>
                  {data.live.oldestWaitMin === null ? "—" : `${data.live.oldestWaitMin} min`}
                </p>
              </div>
              <div className="rounded-xl bg-control px-3 py-2">
                <p className="text-xs text-ink-muted">Average cooking time</p>
                <p className="font-semibold tabular-nums text-ink">{data.live.avgPrepMin === null ? "—" : `${data.live.avgPrepMin} min`}</p>
              </div>
            </div>
          </Card>
        )}

        {/* Alerts */}
        <Card title={`Look at${data.alerts.length ? ` (${data.alerts.length})` : ""}`} icon={<AlertTriangle />}>
          {data.alerts.length === 0 ? (
            <p className="text-sm text-ink-muted">Nothing unusual — no voids, big discounts or cash differences.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line">
              {data.alerts.map((a, i) => {
                const style = ALERT_STYLE[a.kind];
                return (
                  <li key={`${a.kind}-${a.at}-${i}`} className="flex items-start gap-3 py-2.5">
                    <span className={cn("mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg [&_svg]:size-4", style.tone)} aria-label={style.label}>
                      {style.icon}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-ink">{a.title}</p>
                      <p className="truncate text-xs text-ink-muted">
                        {dhakaTime(a.at)} · {a.detail}
                      </p>
                    </div>
                    <span className="shrink-0 text-sm font-semibold tabular-nums text-ink">{tk(a.amount)}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        {/* Guest Feedback & Table Requests */}
        {feedbacks.length > 0 && (
          <Card title={`Guest Pulse (${feedbacks.length})`} icon={<BellRing />}>
            <ul className="flex flex-col divide-y divide-line">
              {feedbacks.map((f) => {
                const p = f.payload ?? {};
                return (
                  <li key={f.id} className="flex items-start justify-between gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-ink">{f.name}</p>
                      {p.comment && <p className="text-xs text-ink-muted">{p.comment}</p>}
                    </div>
                    {typeof p.rating === "number" && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-xs font-bold text-amber-700">
                        <Star className="size-3 fill-amber-400 text-amber-400" aria-hidden="true" /> {p.rating}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>
        )}

        {/* Counters and cash */}
        <Card title="Counters and cash" icon={<Store />}>
          {data.counters.length === 0 ? (
            <p className="text-sm text-ink-muted">No POS counters.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line">
              {data.counters.map((c) => {
                const s = c.session;
                return (
                  <li key={c.id} className="py-2.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="truncate text-sm font-semibold text-ink">{c.name}</p>
                      <p className="shrink-0 text-sm font-semibold tabular-nums text-ink">{tk(c.net)}</p>
                    </div>
                    <p className="text-xs text-ink-muted">
                      {c.bills} bill{c.bills === 1 ? "" : "s"}
                      {s.status === "OPEN" && ` · open since ${dhakaTime(s.openedAt!)}${s.openedBy ? ` by ${s.openedBy}` : ""} · cash in drawer ${tk(s.expectedCash ?? 0)}`}
                      {s.status === "CLOSED" && ` · closed ${s.closedAt ? dhakaTime(s.closedAt) : ""}`}
                      {s.status === "NONE" && " · no session"}
                    </p>
                    {s.status === "CLOSED" && s.variance !== null && Math.abs(s.variance) >= 1 && (
                      <p className={cn("text-xs font-semibold", s.variance < 0 ? "text-rose-600" : "text-amber-600")}>
                        Cash {s.variance < 0 ? "short" : "over"} {tk(Math.abs(s.variance))}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        {/* Sales by hour */}
        <Card title="Sales by hour" icon={<Clock />}>
          {data.sales.bills === 0 ? (
            <p className="text-sm text-ink-muted">No sales yet.</p>
          ) : (
            <div className="flex h-32 items-end gap-0.5" role="img" aria-label="Sales by hour">
              {shownHours.map((h) => (
                <div key={h.hour} className="flex flex-1 flex-col items-center justify-end gap-1" title={`${h.hour}:00 · ${tk(h.net)} · ${h.bills} bills`}>
                  <div className="w-full rounded-t bg-blue-500/80" style={{ height: `${Math.max(h.net > 0 ? 4 : 0, (h.net / maxHour) * 100)}%` }} />
                  <span className="text-[9px] tabular-nums text-ink-faint">{h.hour % 3 === 0 ? h.hour : ""}</span>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Payment methods */}
        <Card title="How guests paid" icon={<Wallet />}>
          {methods.length === 0 ? (
            <p className="text-sm text-ink-muted">No payments yet.</p>
          ) : (
            <ul className="flex flex-col gap-2.5">
              {methods.map((m) => (
                <li key={m.method}>
                  <div className="flex items-baseline justify-between text-sm">
                    <span className="text-ink">
                      {m.label} <span className="text-xs text-ink-muted">· {m.bills}</span>
                    </span>
                    <span className="font-semibold tabular-nums text-ink">{tk(m.amount)}</span>
                  </div>
                  <div className="mt-1 h-1.5 rounded-full bg-control">
                    <div className="h-1.5 rounded-full bg-blue-500" style={{ width: `${methodTotal ? (m.amount / methodTotal) * 100 : 0}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {/* Best sellers */}
        <Card title="Best sellers" icon={<TrendingUp />}>
          {data.topItems.length === 0 ? (
            <p className="text-sm text-ink-muted">Nothing sold yet.</p>
          ) : (
            <ol className="flex flex-col divide-y divide-line">
              {data.topItems.map((it, i) => (
                <li key={`${it.name}-${i}`} className="flex items-center gap-3 py-2">
                  <span className="w-5 text-center text-xs font-semibold tabular-nums text-ink-faint">{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-ink">{it.name}</p>
                    <p className="text-xs text-ink-muted">
                      {it.category} · {it.qty.toLocaleString("en-IN")} sold
                    </p>
                  </div>
                  <span className="shrink-0 text-sm font-semibold tabular-nums text-ink">{tk(it.amount)}</span>
                </li>
              ))}
            </ol>
          )}
        </Card>
      </main>
    </Screen>
  );
}
