"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowLeft, CheckCircle2, ChefHat, Clock, Minus, Plus, Search, ShoppingBag, UtensilsCrossed, WifiOff, XCircle } from "lucide-react";
import { cn } from "@/lib/cn";
import { api, ApiError, Centered, focusRing, IconButton, PrimaryButton, Screen, Spinner, TopBar, tk } from "@/app/pos/_mobile/ui";
import type { GuestMenu as Menu, GuestMenuItem, GuestOrderStatus } from "@/features/pos/schemas/pos-qr.schema";

/** Sent orders are followed while something is still on its way. */
const POLL_MS = 10_000;
/** Orders older than this drop off the guest's list. */
const KEEP_MS = 12 * 3_600_000;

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
    // Private mode: the list lives for this visit only.
  }
}

const STEP: Record<string, { label: string; tone: string; icon: ReactNode }> = {
  WAITING: { label: "Waiting for the staff to confirm", tone: "bg-amber-500/10 text-amber-700 dark:text-amber-300", icon: <Clock className="size-4" aria-hidden="true" /> },
  QUEUED: { label: "Confirmed: in the kitchen queue", tone: "bg-blue-500/10 text-blue-700 dark:text-blue-300", icon: <ChefHat className="size-4" aria-hidden="true" /> },
  PREPARING: { label: "Being prepared", tone: "bg-blue-500/10 text-blue-700 dark:text-blue-300", icon: <ChefHat className="size-4" aria-hidden="true" /> },
  READY: { label: "Ready, on its way to you", tone: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300", icon: <CheckCircle2 className="size-4" aria-hidden="true" /> },
  SERVED: { label: "Served", tone: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300", icon: <CheckCircle2 className="size-4" aria-hidden="true" /> },
  ACCEPTED: { label: "Confirmed", tone: "bg-blue-500/10 text-blue-700 dark:text-blue-300", icon: <CheckCircle2 className="size-4" aria-hidden="true" /> },
  DECLINED: { label: "Not accepted", tone: "bg-rose-500/10 text-rose-700 dark:text-rose-300", icon: <XCircle className="size-4" aria-hidden="true" /> },
};
const stepOf = (o: GuestOrderStatus) => (o.state === "ACCEPTED" ? (o.kitchen ?? "ACCEPTED") : o.state);
const settled = (o: GuestOrderStatus) => o.state === "DECLINED" || o.kitchen === "SERVED";

function Stepper({ qty, name, onChange }: { qty: number; name: string; onChange: (qty: number) => void }) {
  if (qty === 0) {
    return (
      <button
        type="button"
        onClick={() => onChange(1)}
        aria-label={`Add ${name}`}
        className={cn("inline-flex min-h-11 items-center gap-1 rounded-xl border border-blue-600 px-4 text-sm font-semibold text-blue-600 hover:bg-blue-600/10", focusRing)}
      >
        <Plus className="size-4" aria-hidden="true" /> Add
      </button>
    );
  }
  return (
    <div className="flex items-center gap-1 rounded-xl bg-blue-600 text-white">
      <IconButton label={`One less ${name}`} onClick={() => onChange(qty - 1)} className="text-white hover:bg-blue-700 active:bg-blue-800">
        <Minus className="size-4" aria-hidden="true" />
      </IconButton>
      <span className="min-w-6 text-center text-sm font-semibold tabular-nums" aria-live="polite">
        {qty}
      </span>
      <IconButton label={`One more ${name}`} onClick={() => onChange(qty + 1)} disabled={qty >= 20} className="text-white hover:bg-blue-700 active:bg-blue-800 disabled:opacity-50">
        <Plus className="size-4" aria-hidden="true" />
      </IconButton>
    </div>
  );
}

export default function GuestMenu({ token }: { token: string }) {
  const [menu, setMenu] = useState<Menu | null>(null);
  const [error, setError] = useState("");
  const [offline, setOffline] = useState(false);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [view, setView] = useState<"menu" | "cart">("menu");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const [orders, setOrders] = useState<GuestOrderStatus[]>([]);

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
    // Forget orders the server no longer knows; keep the rest (a failed poll keeps the old view).
    writeSaved(token, saved.filter((_, i) => found[i] !== null));
    setOrders((prev) => {
      const next = found.map((o, i) => (o === undefined ? prev.find((p) => p.id === saved[i].id) : o)).filter((o): o is GuestOrderStatus => !!o);
      return next.reverse();
    });
  }, [token]);

  useEffect(() => {
    // Both are network calls; their results land asynchronously.
    void Promise.resolve().then(() => Promise.all([loadMenu(), refreshOrders()]));
  }, [loadMenu, refreshOrders]);

  const following = orders.some((o) => !settled(o));
  useEffect(() => {
    if (!following) return;
    const t = window.setInterval(() => !document.hidden && void refreshOrders(), POLL_MS);
    return () => window.clearInterval(t);
  }, [following, refreshOrders]);

  const items = useMemo(() => menu?.items ?? [], [menu]);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const categories = useMemo(() => [...new Set(items.map((i) => i.category))].sort(), [items]);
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
    .filter(([id, qty]) => qty > 0 && byId.has(id))
    .map(([id, qty]) => ({ item: byId.get(id)!, qty }));
  const cartCount = cartLines.reduce((s, l) => s + l.qty, 0);
  const cartTotal = cartLines.reduce((s, l) => s + l.qty * l.item.rate, 0);

  const setQty = (id: string, qty: number) => setCart((c) => ({ ...c, [id]: Math.max(0, Math.min(20, qty)) }));

  async function send() {
    setSending(true);
    setSendError("");
    try {
      const sent = await api<GuestOrderStatus>(`/api/pos/qr/${encodeURIComponent(token)}/orders`, {
        method: "POST",
        body: { lines: cartLines.map((l) => ({ itemId: l.item.id, qty: l.qty })), customerName: name || null, note: note || null },
      });
      writeSaved(token, [...readSaved(token), { id: sent.id, at: Date.parse(sent.createdAt) }]);
      setOrders((prev) => [sent, ...prev]);
      setCart({});
      setNote("");
      setView("menu");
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
            <PrimaryButton onClick={() => void loadMenu()}>Try again</PrimaryButton>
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
          title="Your order"
          sub={`Table ${menu.tableName}`}
          left={
            <IconButton label="Back to the menu" onClick={() => setView("menu")}>
              <ArrowLeft className="size-5" aria-hidden="true" />
            </IconButton>
          }
        />
        <main className="flex flex-1 flex-col gap-4 p-4 pb-32">
          {cartLines.length === 0 ? (
            <p className="py-10 text-center text-sm text-ink-muted">Nothing added yet.</p>
          ) : (
            <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">
              {cartLines.map(({ item, qty }) => (
                <li key={item.id} className="flex items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-medium text-ink">{item.name}</p>
                    <p className="text-xs tabular-nums text-ink-muted">
                      {tk(item.rate)} × {qty} = <span className="font-semibold text-ink">{tk(item.rate * qty)}</span>
                    </p>
                  </div>
                  <Stepper qty={qty} name={item.name} onChange={(n) => setQty(item.id, n)} />
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4">
            <label htmlFor="g-name" className="text-xs font-medium text-ink-muted">
              Your name (optional)
            </label>
            <input
              id="g-name"
              value={name}
              maxLength={60}
              autoComplete="given-name"
              onChange={(e) => setName(e.target.value)}
              className={cn("min-h-12 rounded-xl border border-line bg-control px-3 text-base text-ink", focusRing)}
            />
            <label htmlFor="g-note" className="text-xs font-medium text-ink-muted">
              Note for the kitchen (optional)
            </label>
            <textarea
              id="g-note"
              value={note}
              maxLength={200}
              rows={2}
              placeholder="Less spicy, no onion…"
              onChange={(e) => setNote(e.target.value)}
              className={cn("rounded-xl border border-line bg-control px-3 py-2 text-base text-ink", focusRing)}
            />
          </div>
          <p className="text-xs text-ink-muted">The staff confirm your order before it goes to the kitchen. You pay at the counter; VAT and offers are added on the bill.</p>
        </main>
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface/95 backdrop-blur" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
          <div className="mx-auto flex max-w-xl flex-col gap-2 p-3">
            {sendError && (
              <p role="alert" className="text-sm text-rose-600">
                {sendError}
              </p>
            )}
            <PrimaryButton busy={sending} disabled={cartLines.length === 0 || !menu.ordering} onClick={() => void send()} className="w-full">
              Send order · {tk(cartTotal)}
            </PrimaryButton>
          </div>
        </div>
      </Screen>
    );
  }

  return (
    <Screen>
      <TopBar title={menu.counterName} sub={`Table ${menu.tableName}`} />
      <main className={cn("flex flex-1 flex-col gap-4 p-4", cartCount > 0 && "pb-28")}>
        {!menu.ordering && (
          <p role="status" className="rounded-xl bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-200">
            Ordering from the table is closed right now. You can still look at the menu; please ask the staff to order.
          </p>
        )}

        {orders.length > 0 && (
          <section aria-labelledby="g-orders" className="flex flex-col gap-2">
            <h2 id="g-orders" className="text-sm font-semibold text-ink">
              Your orders
            </h2>
            {orders.map((o) => {
              const step = STEP[stepOf(o)] ?? STEP.ACCEPTED;
              return (
                <article key={o.id} className="rounded-2xl border border-line bg-surface p-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-ink">Order #{o.code}</p>
                    <p className="text-sm font-semibold tabular-nums text-ink">{tk(o.total)}</p>
                  </div>
                  <p className={cn("mt-2 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold", step.tone)}>
                    {step.icon}
                    {step.label}
                  </p>
                  {o.declineReason && <p className="mt-2 text-sm text-ink">{o.declineReason}</p>}
                  <p className="mt-2 text-xs text-ink-muted">{o.lines.map((l) => `${l.qty} × ${l.name}`).join(", ")}</p>
                </article>
              );
            })}
          </section>
        )}

        <div className="sticky top-14 z-10 -mx-4 flex flex-col gap-2 bg-canvas/95 px-4 pb-2 pt-1 backdrop-blur">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-faint" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search the menu"
              aria-label="Search the menu"
              className={cn("min-h-12 w-full rounded-xl border border-line bg-surface pl-9 pr-3 text-base text-ink", focusRing)}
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
                    "min-h-11 shrink-0 rounded-full border px-4 text-sm font-medium",
                    category === c ? "border-blue-600 bg-blue-600 text-white" : "border-line bg-surface text-ink hover:bg-control",
                    focusRing,
                  )}
                >
                  {c || "All"}
                </button>
              ))}
            </div>
          )}
        </div>

        {grouped.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <UtensilsCrossed className="size-8 text-ink-faint" aria-hidden="true" />
            <p className="text-sm text-ink-muted">{items.length === 0 ? "The menu is empty right now." : "Nothing matches your search."}</p>
          </div>
        ) : (
          grouped.map(([cat, list]) => (
            <section key={cat} aria-label={cat}>
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">{cat}</h2>
              <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">
                {list.map((item) => (
                  <li key={item.id} className="flex items-center gap-3 px-3 py-3">
                    {item.imageUrl && (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={item.imageUrl}
                        alt={item.name}
                        loading="lazy"
                        onError={(e) => {
                          e.currentTarget.style.display = "none";
                        }}
                        className="size-16 shrink-0 rounded-xl bg-control object-cover"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-medium text-ink">{item.name}</p>
                      <p className="text-sm tabular-nums text-ink-muted">{tk(item.rate)}</p>
                    </div>
                    {menu.ordering && <Stepper qty={cart[item.id] ?? 0} name={item.name} onChange={(n) => setQty(item.id, n)} />}
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </main>

      {cartCount > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface/95 backdrop-blur" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
          <div className="mx-auto max-w-xl p-3">
            <PrimaryButton onClick={() => setView("cart")} className="w-full justify-between">
              <span className="inline-flex items-center gap-2">
                <ShoppingBag className="size-5" aria-hidden="true" />
                {cartCount} {cartCount === 1 ? "item" : "items"}
              </span>
              <span>View order · {tk(cartTotal)}</span>
            </PrimaryButton>
          </div>
        </div>
      )}
    </Screen>
  );
}
