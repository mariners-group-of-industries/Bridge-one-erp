"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  BellRing,
  Check,
  CheckCircle2,
  ChefHat,
  Clock,
  Minus,
  Plus,
  Receipt,
  RotateCcw,
  Search,
  ShoppingBag,
  Sparkles,
  Star,
  Users,
  UtensilsCrossed,
  WifiOff,
  X,
  XCircle,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { api, ApiError, Centered, focusRing, IconButton, PrimaryButton, Screen, Spinner, TopBar, tk } from "@/app/pos/_mobile/ui";
import type { GuestMenu as Menu, GuestMenuItem, GuestOrderStatus } from "@/features/pos/schemas/pos-qr.schema";

const POLL_MS = 10_000;
const KEEP_MS = 12 * 3_600_000;
const QUICK_NOTES = ["Less Spicy", "Extra Spicy", "No Onion", "Extra Cheese", "Separate Pack"];

const COPY = {
  en: {
    table: "Table",
    openNow: "Open for table ordering",
    closedNow: "Browsing only — ask staff to order",
    callWaiter: "Call Waiter",
    bill: "Bill",
    liveOrders: "Your Live Orders",
    chefsPicks: "Chef's Picks",
    searchPh: "Search dishes, drinks…",
    all: "All",
    add: "Add",
    viewOrder: "View Order",
    yourOrder: "Your Order",
    back: "Back to menu",
    yourName: "Your name (optional)",
    namePh: "e.g. Rahim",
    orderNote: "Order note for the kitchen (optional)",
    notePh: "Less spicy, serve together…",
    sendOrder: "Send Order",
    rateMeal: "How was your meal?",
    commentPh: "Optional comment…",
    submit: "Submit",
    waiterNotified: "Waiter has been notified for your table.",
    billNotified: "Bill request sent to your waiter & counter.",
    thanksFeedback: "Thank you for your feedback!",
    orderSentBanner: "Order sent! Staff are confirming it now.",
    track: ["Sent", "Confirmed", "Cooking", "Ready"],
    itemWord: (n: number) => (n === 1 ? "item" : "items"),
    saveToOrder: "Save to Order",
    quickPrefs: "Quick preferences",
    specialNotePh: "Any special instruction for the chef…",
    splitBy: "Split estimate",
    perPerson: "Per person",
    reorder: "Order again",
    estWait: "Est. 12–18 min",
  },
  bn: {
    table: "টেবিল",
    openNow: "টেবিল অর্ডার চালু আছে",
    closedNow: "শুধু মেনু দেখুন — স্টাফকে অর্ডার দিন",
    callWaiter: "ওয়েটার ডাকুন",
    bill: "বিল দিন",
    liveOrders: "আপনার লাইভ অর্ডার",
    chefsPicks: "জনপ্রিয় ডিশ",
    searchPh: "খাবার বা পানীয় খুঁজুন…",
    all: "সব",
    add: "যোগ করুন",
    viewOrder: "অর্ডার দেখুন",
    yourOrder: "আপনার অর্ডার",
    back: "মেনুতে ফিরুন",
    yourName: "আপনার নাম (ঐচ্ছিক)",
    namePh: "যেমন: রহিম",
    orderNote: "কিচেনের জন্য নোট (ঐচ্ছিক)",
    notePh: "কম ঝাল, একসাথে সার্ভ করুন…",
    sendOrder: "অর্ডার পাঠান",
    rateMeal: "খাবার কেমন লাগলো?",
    commentPh: "আপনার মতামত লিখুন…",
    submit: "জমা দিন",
    waiterNotified: "আপনার টেবিলের জন্য ওয়েটারকে জানানো হয়েছে।",
    billNotified: "বিলের অনুরোধ কাউন্টারে পাঠানো হয়েছে।",
    thanksFeedback: "মতামতের জন্য ধন্যবাদ!",
    orderSentBanner: "অর্ডার পাঠানো হয়েছে! স্টাফ কনফার্ম করছেন।",
    track: ["পাঠানো", "কনফার্ম", "রান্না", "রেডি"],
    itemWord: () => "টি আইটেম",
    saveToOrder: "অর্ডারে যোগ করুন",
    quickPrefs: "পছন্দ বেছে নিন",
    specialNotePh: "শেফের জন্য কোনো বিশেষ নির্দেশনা…",
    splitBy: "জনপ্রতি হিসাব",
    perPerson: "প্রতি জন",
    reorder: "আবার অর্ডার করুন",
    estWait: "সময় ~১২–১৮ মি.",
  },
} as const;

type Saved = { id: string; at: number };
const storeKey = (token: string) => `bridgeone.qr.${token.slice(-16)}`;

function readSaved(token: string): Saved[] {
  try {
    const list = JSON.parse(window.localStorage.getItem(storeKey(token)) ?? "[]") as Saved[];
    return Array.isArray(list) ? list.filter((s) => typeof s?.id === "string" && Date.now() - s.at < KEEP_MS) : [];
  } catch {
    return [];
  }
}

function writeSaved(token: string, list: Saved[]) {
  try {
    window.localStorage.setItem(storeKey(token), JSON.stringify(list.slice(-10)));
  } catch {
    // Private mode: kept in memory only.
  }
}

const STEP: Record<string, { label: string; tone: string; stepIndex: number; icon: ReactNode }> = {
  WAITING: { label: "Waiting for staff confirmation", tone: "bg-amber-500/10 text-amber-700 dark:text-amber-300", stepIndex: 0, icon: <Clock className="size-4" aria-hidden="true" /> },
  ACCEPTED: { label: "Confirmed by staff", tone: "bg-blue-500/10 text-blue-700 dark:text-blue-300", stepIndex: 1, icon: <CheckCircle2 className="size-4" aria-hidden="true" /> },
  QUEUED: { label: "In kitchen queue", tone: "bg-blue-500/10 text-blue-700 dark:text-blue-300", stepIndex: 1, icon: <ChefHat className="size-4" aria-hidden="true" /> },
  PREPARING: { label: "Cooking now", tone: "bg-amber-500/10 text-amber-700 dark:text-amber-300", stepIndex: 2, icon: <ChefHat className="size-4" aria-hidden="true" /> },
  READY: { label: "Ready, coming to your table", tone: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300", stepIndex: 3, icon: <CheckCircle2 className="size-4" aria-hidden="true" /> },
  SERVED: { label: "Served", tone: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300", stepIndex: 3, icon: <CheckCircle2 className="size-4" aria-hidden="true" /> },
  DECLINED: { label: "Not accepted", tone: "bg-rose-500/10 text-rose-700 dark:text-rose-300", stepIndex: -1, icon: <XCircle className="size-4" aria-hidden="true" /> },
};
const stepOf = (o: GuestOrderStatus) => (o.state === "ACCEPTED" ? (o.kitchen ?? "ACCEPTED") : o.state);
const settled = (o: GuestOrderStatus) => o.state === "DECLINED" || o.kitchen === "SERVED";

function Stepper({ qty, name, addLabel, onChange }: { qty: number; name: string; addLabel: string; onChange: (qty: number) => void }) {
  if (qty === 0) {
    return (
      <button
        type="button"
        onClick={() => onChange(1)}
        aria-label={`Add ${name}`}
        className={cn(
          "inline-flex min-h-9 items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 transition-all duration-150 hover:bg-rose-600 hover:text-white active:scale-95 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300",
          focusRing,
        )}
      >
        <Plus className="size-3.5" aria-hidden="true" /> {addLabel}
      </button>
    );
  }
  return (
    <div className="flex items-center gap-0.5 rounded-xl bg-rose-600 text-white shadow-xs transition-transform duration-150">
      <IconButton label={`One less ${name}`} onClick={() => onChange(qty - 1)} className="size-9 min-h-9 min-w-9 text-white hover:bg-rose-700 active:scale-90">
        <Minus className="size-3.5" aria-hidden="true" />
      </IconButton>
      <span className="min-w-5 text-center text-xs font-bold tabular-nums" aria-live="polite">
        {qty}
      </span>
      <IconButton label={`One more ${name}`} onClick={() => onChange(qty + 1)} disabled={qty >= 20} className="size-9 min-h-9 min-w-9 text-white hover:bg-rose-700 active:scale-90 disabled:opacity-50">
        <Plus className="size-3.5" aria-hidden="true" />
      </IconButton>
    </div>
  );
}

export default function GuestMenu({ token }: { token: string }) {
  const [lang, setLang] = useState<"en" | "bn">("en");
  const t = COPY[lang];
  const [menu, setMenu] = useState<Menu | null>(null);
  const [error, setError] = useState("");
  const [offline, setOffline] = useState(false);
  const [cart, setCart] = useState<Record<string, { qty: number; note: string }>>({});
  const [view, setView] = useState<"menu" | "cart">("menu");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [splitPeople, setSplitPeople] = useState(1);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const [orders, setOrders] = useState<GuestOrderStatus[]>([]);
  const [activeDish, setActiveDish] = useState<GuestMenuItem | null>(null);
  const [dishNote, setDishNote] = useState("");
  const [notice, setNotice] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [rating, setRating] = useState(0);
  const [feedbackComment, setFeedbackComment] = useState("");
  const [feedbackSent, setFeedbackSent] = useState(false);

  const loadMenu = useCallback(async () => {
    try {
      setMenu(await api<Menu>(`/api/pos/qr/${encodeURIComponent(token)}`));
      setOffline(false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) setOffline(true);
      else setError(err instanceof Error ? err.message : "Could not open the menu.");
    }
  }, [token]);

  const refreshOrders = useCallback(async () => {
    const saved = readSaved(token);
    if (saved.length === 0) return;
    const found = await Promise.all(
      saved.map((s) =>
        api<GuestOrderStatus>(`/api/pos/qr/${encodeURIComponent(token)}/orders/${s.id}`).catch((err: unknown) => (err instanceof ApiError && err.status === 404 ? null : undefined)),
      ),
    );
    writeSaved(token, saved.filter((_, i) => found[i] !== null));
    setOrders((prev) => {
      const next = found.map((o, i) => (o === undefined ? prev.find((p) => p.id === saved[i].id) : o)).filter((o): o is GuestOrderStatus => !!o);
      return next.reverse();
    });
  }, [token]);

  useEffect(() => {
    void Promise.resolve().then(() => Promise.all([loadMenu(), refreshOrders()]));
  }, [loadMenu, refreshOrders]);

  const following = orders.some((o) => !settled(o));
  useEffect(() => {
    if (!following) return;
    const timer = window.setInterval(() => !document.hidden && void refreshOrders(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [following, refreshOrders]);

  const items = useMemo(() => menu?.items ?? [], [menu]);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const categories = useMemo(() => [...new Set(items.map((i) => i.category))].sort(), [items]);
  const featured = useMemo(() => items.filter((i) => !!i.imageUrl).slice(0, 6), [items]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((i) => (!category || i.category === category) && (!q || i.name.toLowerCase().includes(q)));
  }, [items, query, category]);
  const grouped = useMemo(() => {
    const map = new Map<string, GuestMenuItem[]>();
    for (const i of shown) map.set(i.category, [...(map.get(i.category) ?? []), i]);
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [shown]);

  const cartLines = Object.entries(cart)
    .filter(([id, l]) => l.qty > 0 && byId.has(id))
    .map(([id, l]) => ({ item: byId.get(id)!, qty: l.qty, note: l.note }));
  const cartCount = cartLines.reduce((s, l) => s + l.qty, 0);
  const cartTotal = cartLines.reduce((s, l) => s + l.qty * l.item.rate, 0);

  const setQty = (id: string, qty: number, itemNote?: string) =>
    setCart((c) => {
      const nextQty = Math.max(0, Math.min(20, qty));
      if (nextQty === 0) {
        const copy = { ...c };
        delete copy[id];
        return copy;
      }
      const prev = c[id];
      return { ...c, [id]: { qty: nextQty, note: itemNote !== undefined ? itemNote : (prev?.note ?? "") } };
    });

  function reorderPast(o: GuestOrderStatus) {
    const next: Record<string, { qty: number; note: string }> = { ...cart };
    for (const line of o.lines) {
      const match = items.find((it) => it.name === line.name);
      if (match) {
        const cur = next[match.id]?.qty ?? 0;
        next[match.id] = { qty: Math.min(20, cur + line.qty), note: line.note ?? "" };
      }
    }
    setCart(next);
    setView("cart");
  }

  async function triggerGuestAction(kind: "WAITER_CALL" | "BILL_REQUEST" | "FEEDBACK") {
    setActionBusy(true);
    try {
      await api(`/api/pos/qr/${encodeURIComponent(token)}/feedback`, {
        method: "POST",
        body: {
          kind,
          ...(kind === "FEEDBACK" ? { rating: rating || 5, comment: feedbackComment.trim() || undefined } : {}),
        },
      });
      if (kind === "WAITER_CALL") setNotice(t.waiterNotified);
      else if (kind === "BILL_REQUEST") setNotice(t.billNotified);
      else {
        setFeedbackSent(true);
        setNotice(t.thanksFeedback);
      }
      window.setTimeout(() => setNotice(""), 4500);
    } catch {
      setNotice("Could not reach the counter right now. Please wave to a waiter.");
    } finally {
      setActionBusy(false);
    }
  }

  async function send() {
    setSending(true);
    setSendError("");
    try {
      const sent = await api<GuestOrderStatus>(`/api/pos/qr/${encodeURIComponent(token)}/orders`, {
        method: "POST",
        body: {
          lines: cartLines.map((l) => ({ itemId: l.item.id, qty: l.qty, note: l.note.trim() || null })),
          customerName: name || null,
          note: note || null,
        },
      });
      writeSaved(token, [...readSaved(token), { id: sent.id, at: Date.parse(sent.createdAt) }]);
      setOrders((prev) => [sent, ...prev]);
      setCart({});
      setNote("");
      setView("menu");
      setNotice(t.orderSentBanner);
      window.setTimeout(() => setNotice(""), 4500);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setSendError(err instanceof Error ? err.message : "Could not send the order.");
    } finally {
      setSending(false);
    }
  }

  if (error) {
    return (
      <Centered>
        <XCircle className="size-10 text-rose-500" aria-hidden="true" />
        <p className="max-w-xs text-sm text-ink">{error}</p>
      </Centered>
    );
  }
  if (!menu) {
    return (
      <Centered>
        {offline ? (
          <>
            <WifiOff className="size-8 text-ink-muted" aria-hidden="true" />
            <p className="text-sm text-ink">No internet connection.</p>
            <PrimaryButton onClick={() => void loadMenu()} className="bg-rose-600 hover:bg-rose-700">
              Try again
            </PrimaryButton>
          </>
        ) : (
          <>
            <Spinner />
            <p className="text-sm text-ink-muted">Opening the menu…</p>
          </>
        )}
      </Centered>
    );
  }

  if (view === "cart") {
    return (
      <Screen>
        <TopBar
          title={t.yourOrder}
          sub={`${t.table} ${menu.tableName}`}
          left={
            <IconButton label={t.back} onClick={() => setView("menu")}>
              <ArrowLeft className="size-5" aria-hidden="true" />
            </IconButton>
          }
          right={
            <button
              type="button"
              onClick={() => setLang((l) => (l === "en" ? "bn" : "en"))}
              className={cn("min-h-9 rounded-xl border border-line bg-surface px-2.5 text-xs font-bold text-ink transition-colors hover:bg-control", focusRing)}
            >
              {lang === "en" ? "বাং" : "EN"}
            </button>
          }
        />
        <main className="flex flex-1 flex-col gap-4 p-4 pb-32 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200">
          {cartLines.length === 0 ? (
            <p className="py-10 text-center text-sm text-ink-muted">Nothing added yet.</p>
          ) : (
            <ul className="divide-y divide-line rounded-2xl border border-line bg-surface shadow-2xs">
              {cartLines.map(({ item, qty, note: lineNote }) => (
                <li key={item.id} className="flex items-center gap-3 px-3 py-3">
                  {item.imageUrl ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img src={item.imageUrl} alt={item.name} className="size-14 shrink-0 rounded-xl bg-control object-cover" />
                  ) : (
                    <div className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-control text-xs font-bold text-ink-muted">
                      {item.name.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-semibold text-ink">{item.name}</p>
                    {lineNote && <p className="text-xs font-medium text-amber-700 dark:text-amber-300">{lineNote}</p>}
                    <p className="text-xs tabular-nums text-emerald-700 dark:text-emerald-400">
                      {tk(item.rate)} × {qty} = <span className="font-bold">{tk(item.rate * qty)}</span>
                    </p>
                  </div>
                  <Stepper qty={qty} name={item.name} addLabel={t.add} onChange={(n) => setQty(item.id, n)} />
                </li>
              ))}
            </ul>
          )}

          {cartTotal > 0 && (
            <section className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-3.5 shadow-2xs">
              <div className="flex items-center gap-2 text-xs font-semibold text-ink-muted">
                <Users className="size-4 text-rose-600" aria-hidden="true" />
                <span>{t.splitBy}</span>
              </div>
              <div className="flex items-center gap-1">
                {[1, 2, 3, 4].map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setSplitPeople(p)}
                    className={cn(
                      "min-w-8 rounded-lg border px-2 py-1 text-xs font-bold transition-colors",
                      splitPeople === p ? "border-rose-600 bg-rose-600 text-white" : "border-line bg-control text-ink",
                    )}
                  >
                    {p}×
                  </button>
                ))}
              </div>
              {splitPeople > 1 && (
                <span className="text-xs font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                  {t.perPerson}: {tk(cartTotal / splitPeople)}
                </span>
              )}
            </section>
          )}

          <div className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
            <label htmlFor="g-name" className="text-xs font-semibold text-ink-muted">
              {t.yourName}
            </label>
            <input
              id="g-name"
              value={name}
              maxLength={60}
              autoComplete="given-name"
              placeholder={t.namePh}
              onChange={(e) => setName(e.target.value)}
              className={cn("min-h-11 rounded-xl border border-line bg-control px-3 text-base text-ink", focusRing)}
            />
            <label htmlFor="g-note" className="text-xs font-semibold text-ink-muted">
              {t.orderNote}
            </label>
            <textarea
              id="g-note"
              value={note}
              maxLength={200}
              rows={2}
              placeholder={t.notePh}
              onChange={(e) => setNote(e.target.value)}
              className={cn("rounded-xl border border-line bg-control px-3 py-2 text-base text-ink", focusRing)}
            />
          </div>
        </main>
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface/95 backdrop-blur" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
          <div className="mx-auto flex max-w-xl flex-col gap-2 p-3">
            {sendError && (
              <p role="alert" className="text-sm text-rose-600">
                {sendError}
              </p>
            )}
            <PrimaryButton busy={sending} disabled={cartLines.length === 0 || !menu.ordering} onClick={() => void send()} className="w-full rounded-2xl bg-rose-600 shadow-md transition-transform active:scale-[0.99] hover:bg-rose-700">
              {t.sendOrder} · {tk(cartTotal)}
            </PrimaryButton>
          </div>
        </div>
      </Screen>
    );
  }

  const hasServedOrder = orders.some((o) => o.kitchen === "READY" || o.kitchen === "SERVED");

  return (
    <Screen>
      <TopBar
        title={menu.counterName}
        sub={`${t.table} ${menu.tableName}`}
        right={
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setLang((l) => (l === "en" ? "bn" : "en"))}
              className={cn("min-h-9 rounded-xl border border-line bg-surface px-2.5 text-xs font-bold text-ink transition-colors hover:bg-control", focusRing)}
            >
              {lang === "en" ? "বাং" : "EN"}
            </button>
            <button
              type="button"
              disabled={actionBusy}
              onClick={() => void triggerGuestAction("WAITER_CALL")}
              className={cn("inline-flex min-h-9 items-center gap-1 rounded-xl border border-line bg-surface px-2.5 text-xs font-semibold text-ink transition-transform active:scale-95 hover:bg-control", focusRing)}
            >
              <BellRing className="size-3.5 text-rose-600" aria-hidden="true" /> {t.callWaiter}
            </button>
            <button
              type="button"
              disabled={actionBusy}
              onClick={() => void triggerGuestAction("BILL_REQUEST")}
              className={cn("inline-flex min-h-9 items-center gap-1 rounded-xl border border-line bg-surface px-2.5 text-xs font-semibold text-ink transition-transform active:scale-95 hover:bg-control", focusRing)}
            >
              <Receipt className="size-3.5 text-emerald-600" aria-hidden="true" /> {t.bill}
            </button>
          </div>
        }
      />
      <main className={cn("flex flex-1 flex-col gap-4 p-4", cartCount > 0 && "pb-28")}>
        {/* Restaurant Hero Card with subtle entrance animation */}
        <section className="rounded-3xl border border-rose-200/70 bg-gradient-to-br from-rose-50 via-white to-amber-50/40 p-4 shadow-xs motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-300 dark:border-rose-900/50 dark:from-rose-950/40 dark:via-surface dark:to-surface">
          <div className="flex items-center justify-between gap-3">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-2.5 py-0.5 text-[11px] font-bold text-white shadow-2xs">
                {t.table} {menu.tableName}
              </span>
              <h1 className="mt-2 text-xl font-bold tracking-tight text-ink">{menu.counterName}</h1>
              <p className="mt-0.5 flex items-center gap-1.5 text-xs font-medium text-ink-muted">
                <span className={cn("size-2 rounded-full", menu.ordering ? "bg-emerald-500 motion-safe:animate-pulse" : "bg-amber-500")} />
                {menu.ordering ? t.openNow : t.closedNow}
              </p>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="" onError={(e) => (e.currentTarget.style.display = "none")} className="size-14 rounded-2xl border border-line bg-white object-contain p-1.5 shadow-2xs" />
          </div>
        </section>

        {notice && (
          <p role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800 shadow-2xs motion-safe:animate-in motion-safe:zoom-in-95 motion-safe:duration-200 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
            {notice}
          </p>
        )}

        {orders.length > 0 && (
          <section aria-labelledby="g-orders" className="flex flex-col gap-2.5">
            <h2 id="g-orders" className="text-sm font-bold text-ink">
              {t.liveOrders}
            </h2>
            {orders.map((o) => {
              const step = STEP[stepOf(o)] ?? STEP.ACCEPTED;
              const isPreparing = stepOf(o) === "QUEUED" || stepOf(o) === "PREPARING";
              return (
                <article key={o.id} className="rounded-2xl border border-line bg-surface p-4 shadow-xs transition-all">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-bold text-ink">Order #{o.code}</p>
                      {isPreparing && <span className="rounded-full bg-control px-2 py-0.5 text-[10px] font-semibold text-ink-muted">{t.estWait}</span>}
                    </div>
                    <p className="text-sm font-bold tabular-nums text-emerald-700 dark:text-emerald-400">{tk(o.total)}</p>
                  </div>
                  <p className={cn("mt-2 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold", step.tone)}>
                    {step.icon}
                    {step.label}
                  </p>
                  {step.stepIndex >= 0 && (
                    <div className="mt-3 grid grid-cols-4 gap-1.5" aria-label="Order progress">
                      {t.track.map((lbl, idx) => {
                        const done = idx <= step.stepIndex;
                        return (
                          <div key={lbl} className="flex flex-col gap-1">
                            <div className={cn("h-1.5 rounded-full transition-all duration-500", done ? "bg-rose-600" : "bg-control")} />
                            <span className={cn("text-[10px] font-semibold", done ? "text-ink" : "text-ink-faint")}>{lbl}</span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {o.declineReason && <p className="mt-2 text-xs font-medium text-rose-600">{o.declineReason}</p>}
                  <div className="mt-2.5 flex items-center justify-between gap-2">
                    <p className="text-xs text-ink-muted">{o.lines.map((l) => `${l.qty} × ${l.name}`).join(", ")}</p>
                    {menu.ordering && (
                      <button
                        type="button"
                        onClick={() => reorderPast(o)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-line bg-control px-2 py-1 text-[11px] font-semibold text-ink transition-colors hover:bg-rose-50 hover:text-rose-700"
                      >
                        <RotateCcw className="size-3" aria-hidden="true" /> {t.reorder}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </section>
        )}

        {hasServedOrder && !feedbackSent && (
          <section className="rounded-2xl border border-line bg-surface p-4 shadow-2xs motion-safe:animate-in motion-safe:fade-in">
            <p className="text-sm font-bold text-ink">{t.rateMeal}</p>
            <div className="mt-2 flex items-center gap-1.5">
              {[1, 2, 3, 4, 5].map((s) => (
                <button key={s} type="button" onClick={() => setRating(s)} aria-label={`${s} stars`} className="rounded-lg p-1.5 transition-transform active:scale-125 hover:bg-control">
                  <Star className={cn("size-6 transition-colors", s <= rating ? "fill-amber-400 text-amber-400" : "text-ink-faint")} />
                </button>
              ))}
            </div>
            {rating > 0 && (
              <div className="mt-2.5 flex gap-2">
                <input
                  value={feedbackComment}
                  onChange={(e) => setFeedbackComment(e.target.value)}
                  placeholder={t.commentPh}
                  className="min-h-10 flex-1 rounded-xl border border-line bg-control px-3 text-xs text-ink"
                />
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void triggerGuestAction("FEEDBACK")}
                  className="min-h-10 rounded-xl bg-rose-600 px-3.5 text-xs font-semibold text-white transition-transform active:scale-95 hover:bg-rose-700"
                >
                  {t.submit}
                </button>
              </div>
            )}
          </section>
        )}

        <div className="sticky top-14 z-10 -mx-4 flex flex-col gap-2 bg-canvas/95 px-4 pb-2 pt-1 backdrop-blur">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-faint" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t.searchPh}
              aria-label={t.searchPh}
              className={cn("min-h-11 w-full rounded-xl border border-line bg-surface pl-9 pr-3 text-sm text-ink shadow-2xs transition-shadow", focusRing)}
            />
          </div>
          {categories.length > 1 && (
            <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1" role="group" aria-label="Categories">
              {["", ...categories].map((c) => (
                <button
                  key={c || "all"}
                  type="button"
                  onClick={() => setCategory(c)}
                  aria-pressed={category === c}
                  className={cn(
                    "min-h-9 shrink-0 rounded-full border px-3.5 text-xs font-semibold transition-all duration-150 active:scale-95",
                    category === c ? "border-rose-600 bg-rose-600 text-white shadow-xs" : "border-line bg-surface text-ink hover:bg-control",
                    focusRing,
                  )}
                >
                  {c || `${t.all} (${items.length})`}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Chef's Picks horizontal strip when browsing All without search */}
        {!category && !query.trim() && featured.length > 0 && (
          <section aria-label={t.chefsPicks}>
            <div className="mb-2 flex items-center gap-1.5">
              <Sparkles className="size-4 text-rose-600" aria-hidden="true" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-ink">{t.chefsPicks}</h2>
            </div>
            <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-2">
              {featured.map((item) => {
                const qty = cart[item.id]?.qty ?? 0;
                return (
                  <article key={`feat-${item.id}`} className="group w-44 shrink-0 overflow-hidden rounded-2xl border border-line bg-surface shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveDish(item);
                        setDishNote(cart[item.id]?.note ?? "");
                      }}
                      className="relative aspect-[16/10] w-full overflow-hidden bg-control"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={item.imageUrl!} alt={item.name} loading="lazy" className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.04]" />
                    </button>
                    <div className="p-2.5">
                      <p className="line-clamp-1 text-xs font-semibold text-ink">{item.name}</p>
                      <div className="mt-1.5 flex items-center justify-between gap-2">
                        <span className="text-xs font-bold tabular-nums text-emerald-700 dark:text-emerald-400">{tk(item.rate)}</span>
                        {menu.ordering && <Stepper qty={qty} name={item.name} addLabel={t.add} onChange={(n) => setQty(item.id, n)} />}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {grouped.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <UtensilsCrossed className="size-8 text-ink-faint" aria-hidden="true" />
            <p className="text-sm text-ink-muted">{items.length === 0 ? "The menu is empty right now." : "Nothing matches your search."}</p>
          </div>
        ) : (
          grouped.map(([cat, list]) => (
            <section key={cat} aria-label={cat}>
              <h2 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-ink-muted">{cat}</h2>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {list.map((item) => {
                  const qty = cart[item.id]?.qty ?? 0;
                  return (
                    <article
                      key={item.id}
                      className={cn(
                        "group flex flex-col overflow-hidden rounded-2xl border bg-surface shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md",
                        qty > 0 ? "border-rose-500 ring-1 ring-rose-500/30" : "border-line",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setActiveDish(item);
                          setDishNote(cart[item.id]?.note ?? "");
                        }}
                        className="relative aspect-[16/10] w-full overflow-hidden bg-control text-left"
                      >
                        {item.imageUrl ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={item.imageUrl}
                            alt={item.name}
                            loading="lazy"
                            onError={(e) => {
                              e.currentTarget.style.display = "none";
                            }}
                            className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.04]"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-lg font-bold text-ink-faint">
                            {item.name.slice(0, 2).toUpperCase()}
                          </div>
                        )}
                      </button>
                      <div className="flex flex-1 flex-col gap-2 p-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveDish(item);
                            setDishNote(cart[item.id]?.note ?? "");
                          }}
                          className="line-clamp-2 text-left text-sm font-semibold leading-snug text-ink"
                        >
                          {item.name}
                        </button>
                        <div className="mt-auto flex items-center justify-between gap-2 pt-1">
                          <span className="text-sm font-bold tabular-nums text-emerald-700 dark:text-emerald-400">{tk(item.rate)}</span>
                          {menu.ordering && <Stepper qty={qty} name={item.name} addLabel={t.add} onChange={(n) => setQty(item.id, n)} />}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          ))
        )}
      </main>

      {activeDish && (
        <div className="fixed inset-0 z-30 flex items-end justify-center bg-black/50 p-0 backdrop-blur-[2px] sm:items-center sm:p-4 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-150" role="dialog" aria-modal="true" aria-label={activeDish.name}>
          <div className="w-full max-w-md rounded-t-3xl bg-surface p-5 shadow-xl sm:rounded-3xl motion-safe:animate-in motion-safe:slide-in-from-bottom-6 motion-safe:duration-200">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold text-ink">{activeDish.name}</h3>
                <p className="text-sm font-bold tabular-nums text-emerald-700 dark:text-emerald-400">{tk(activeDish.rate)}</p>
              </div>
              <IconButton label="Close" onClick={() => setActiveDish(null)}>
                <X className="size-5" />
              </IconButton>
            </div>
            {activeDish.imageUrl && (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img src={activeDish.imageUrl} alt={activeDish.name} className="mt-3 aspect-[16/9] w-full rounded-2xl bg-control object-cover" />
            )}
            <div className="mt-4">
              <p className="text-xs font-semibold text-ink-muted">{t.quickPrefs}</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {QUICK_NOTES.map((chip) => {
                  const active = dishNote.toLowerCase().includes(chip.toLowerCase());
                  return (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => {
                        const parts = dishNote.split(",").map((s) => s.trim()).filter(Boolean);
                        setDishNote(
                          active
                            ? parts.filter((p) => p.toLowerCase() !== chip.toLowerCase()).join(", ")
                            : [...parts, chip].join(", "),
                        );
                      }}
                      className={cn(
                        "rounded-full border px-3 py-1 text-xs font-semibold transition-all active:scale-95",
                        active ? "border-rose-600 bg-rose-50 text-rose-700" : "border-line bg-canvas text-ink-muted",
                      )}
                    >
                      {active && <Check className="mr-1 inline size-3" />}
                      {chip}
                    </button>
                  );
                })}
              </div>
              <input
                value={dishNote}
                onChange={(e) => setDishNote(e.target.value)}
                maxLength={120}
                placeholder={t.specialNotePh}
                className="mt-3 min-h-10 w-full rounded-xl border border-line bg-control px-3 text-sm text-ink"
              />
            </div>
            <div className="mt-4 flex items-center justify-between gap-3">
              <Stepper qty={cart[activeDish.id]?.qty ?? 0} name={activeDish.name} addLabel={t.add} onChange={(n) => setQty(activeDish.id, n, dishNote)} />
              <PrimaryButton
                onClick={() => {
                  const curQty = cart[activeDish.id]?.qty ?? 0;
                  setQty(activeDish.id, curQty > 0 ? curQty : 1, dishNote);
                  setActiveDish(null);
                }}
                className="flex-1 rounded-2xl bg-rose-600 transition-transform active:scale-[0.98] hover:bg-rose-700"
              >
                {t.saveToOrder}
              </PrimaryButton>
            </div>
          </div>
        </div>
      )}

      {cartCount > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-20 p-3 motion-safe:animate-in motion-safe:slide-in-from-bottom-4 motion-safe:duration-200" style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 0.75rem)" }}>
          <div className="mx-auto max-w-xl">
            <PrimaryButton onClick={() => setView("cart")} className="w-full justify-between rounded-2xl bg-rose-600 shadow-lg transition-transform active:scale-[0.99] hover:bg-rose-700">
              <span className="inline-flex items-center gap-2">
                <ShoppingBag className="size-5" aria-hidden="true" />
                {cartCount} {t.itemWord(cartCount)}
              </span>
              <span>
                {t.viewOrder} · {tk(cartTotal)}
              </span>
            </PrimaryButton>
          </div>
        </div>
      )}
    </Screen>
  );
}
