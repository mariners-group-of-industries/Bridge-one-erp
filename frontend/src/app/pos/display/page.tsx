"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, QrCode, ShoppingBag, Sparkles, UtensilsCrossed } from "lucide-react";

interface DisplayLine {
  name: string;
  qty: number;
  rate: number;
  amount: number;
}

interface DisplayPayload {
  counterName?: string;
  status: "IDLE" | "ORDERING" | "PAID";
  orderNumber?: string;
  lines: DisplayLine[];
  subtotal: number;
  discount: number;
  vat: number;
  total: number;
  paymentMethod?: string;
  updatedAt?: string;
}

const CHANNEL = "bridgeone-pos-display";
const STORAGE_KEY = "bridgeone.pos.display";
const money = (n: number) => `৳${Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function CustomerDisplayPage() {
  const [payload, setPayload] = useState<DisplayPayload>({
    status: "IDLE",
    lines: [],
    subtotal: 0,
    discount: 0,
    vat: 0,
    total: 0,
  });

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as DisplayPayload;
        if (parsed && Array.isArray(parsed.lines)) {
          queueMicrotask(() => setPayload(parsed));
        }
      }
    } catch {
      // Ignore storage errors.
    }

    const bc = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(CHANNEL) : null;
    if (bc) {
      bc.onmessage = (ev) => {
        if (ev.data && Array.isArray(ev.data.lines)) setPayload(ev.data as DisplayPayload);
      };
    }
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === STORAGE_KEY && ev.newValue) {
        try {
          const parsed = JSON.parse(ev.newValue) as DisplayPayload;
          if (parsed && Array.isArray(parsed.lines)) setPayload(parsed);
        } catch {
          // Ignore malformed JSON.
        }
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      bc?.close();
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  if (payload.status === "IDLE" || (payload.lines.length === 0 && payload.status !== "PAID")) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-br from-rose-50 via-white to-amber-50/40 p-8 text-center text-neutral-900">
        <div className="flex size-24 items-center justify-center rounded-3xl border border-rose-100 bg-white p-3 shadow-sm">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/logo.png"
            alt={payload.counterName || "Marinozz"}
            onError={(e) => {
              e.currentTarget.style.display = "none";
            }}
            className="h-full w-full object-contain"
          />
          <UtensilsCrossed className="size-10 text-rose-600" aria-hidden="true" />
        </div>
        <h1 className="mt-6 text-4xl font-extrabold tracking-tight text-neutral-900">Welcome to {payload.counterName || "Marinozz"}</h1>
        <p className="mt-2 text-lg text-neutral-500">Your order items and bill summary will appear here live.</p>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col bg-neutral-50 p-6 text-neutral-900 sm:p-10">
      <header className="flex items-center justify-between border-b border-neutral-200 pb-5">
        <div className="flex items-center gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/logo.png"
            alt=""
            onError={(e) => (e.currentTarget.style.display = "none")}
            className="size-12 rounded-2xl border border-neutral-200 bg-white object-contain p-1.5"
          />
          <div>
            <p className="text-sm font-bold text-rose-600">{payload.counterName || "BridgeOne POS"}</p>
            <h1 className="text-2xl font-extrabold tracking-tight">
              {payload.status === "PAID" ? "Thank You! Visit Again" : "Your Current Order"}
              {payload.orderNumber ? ` · #${payload.orderNumber}` : ""}
            </h1>
          </div>
        </div>
        {payload.status === "PAID" ? (
          <span className="inline-flex items-center gap-2 rounded-full bg-emerald-100 px-4 py-2 text-sm font-bold text-emerald-800">
            <CheckCircle2 className="size-5" aria-hidden="true" /> Paid ({payload.paymentMethod || "Confirmed"})
          </span>
        ) : (
          <span className="inline-flex items-center gap-2 rounded-full bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-700">
            <ShoppingBag className="size-4" aria-hidden="true" /> {payload.lines.reduce((s, l) => s + l.qty, 0)} items
          </span>
        )}
      </header>

      {payload.status === "PAID" ? (
        <section className="mt-8 flex flex-1 flex-col items-center justify-center rounded-3xl border border-emerald-200 bg-white p-10 text-center shadow-xs">
          <div className="flex size-20 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
            <Sparkles className="size-10" aria-hidden="true" />
          </div>
          <h2 className="mt-5 text-3xl font-extrabold text-neutral-900">Payment Received · {money(payload.total)}</h2>
          <p className="mt-2 text-base text-neutral-500">Thank you for dining with {payload.counterName || "us"}. Enjoy your meal!</p>
        </section>
      ) : (
        <div className="mt-6 grid flex-1 gap-6 lg:grid-cols-[1fr_320px]">
          <section className="overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-xs">
            <ul className="divide-y divide-neutral-100">
              {payload.lines.map((l, idx) => (
                <li key={`${l.name}-${idx}`} className="flex items-center justify-between gap-4 px-6 py-4">
                  <div>
                    <p className="text-lg font-semibold text-neutral-900">{l.name}</p>
                    <p className="text-sm tabular-nums text-neutral-500">
                      {money(l.rate)} × {l.qty}
                    </p>
                  </div>
                  <p className="text-lg font-bold tabular-nums text-neutral-900">{money(l.amount)}</p>
                </li>
              ))}
            </ul>
          </section>

          <aside className="flex flex-col gap-4">
            <div className="rounded-2xl border border-neutral-200 bg-white p-6 shadow-xs">
              <div className="space-y-2 text-sm text-neutral-600">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span className="tabular-nums font-medium">{money(payload.subtotal)}</span>
                </div>
                {payload.discount > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>Discount</span>
                    <span className="tabular-nums font-medium">-{money(payload.discount)}</span>
                  </div>
                )}
                {payload.vat > 0 && (
                  <div className="flex justify-between">
                    <span>VAT / Tax</span>
                    <span className="tabular-nums font-medium">{money(payload.vat)}</span>
                  </div>
                )}
              </div>
              <div className="mt-4 flex items-baseline justify-between border-t border-neutral-200 pt-4">
                <span className="text-base font-bold text-neutral-900">Total</span>
                <span className="text-3xl font-extrabold tabular-nums text-emerald-700">{money(payload.total)}</span>
              </div>
            </div>

            <div className="flex flex-col items-center rounded-2xl border border-rose-200 bg-rose-50/50 p-5 text-center">
              <div className="flex size-28 items-center justify-center rounded-2xl border border-rose-200 bg-white text-rose-600 shadow-xs">
                <QrCode className="size-16" aria-hidden="true" />
              </div>
              <p className="mt-3 text-sm font-bold text-neutral-900">Scan to Pay {money(payload.total)}</p>
              <p className="mt-1 text-xs text-neutral-500">bKash · Nagad · Bangla QR · Card</p>
            </div>
          </aside>
        </div>
      )}
    </main>
  );
}
