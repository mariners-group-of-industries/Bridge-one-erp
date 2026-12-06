"use client";

import { useEffect, useRef, useState } from "react";
import { BellRing, ChefHat, Volume2, WifiOff } from "lucide-react";
import { cn } from "@/lib/cn";
import type { DisplayBoard } from "@/features/pos/schemas/pos-display.schema";
import { playChime, unlockAudio } from "@/features/pos/lib/chime";

const POLL_MS = 4_000;
/** A number stays highlighted this long after it turns ready. */
const FRESH_MS = 45_000;

function useClock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const t = window.setInterval(tick, 10_000);
    return () => window.clearInterval(t);
  }, []);
  return now;
}

export default function CustomerDisplay({ token }: { token: string }) {
  const [board, setBoard] = useState<DisplayBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [soundOn, setSoundOn] = useState(false);
  const [fresh, setFresh] = useState<Record<string, number>>({});
  const known = useRef<Set<string> | null>(null);
  const soundRef = useRef(false);
  const now = useClock();

  useEffect(() => {
    soundRef.current = soundOn;
  }, [soundOn]);

  // Screens that allow autoplay (the POS desktop app's second monitor) get sound without a tap.
  useEffect(() => {
    void unlockAudio().then((ok) => {
      if (ok) setSoundOn(true);
    });
  }, []);

  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    const load = async () => {
      try {
        const res = await fetch(`/api/pos/display/${encodeURIComponent(token)}`, { cache: "no-store" });
        const body = await res.json().catch(() => null);
        if (!active) return;
        if (!res.ok) {
          // A bad link will not fix itself; a server hiccup will.
          if (res.status === 400 || res.status === 404) setError(body?.error?.message ?? "This display link is not valid.");
          else setOffline(true);
        } else {
          const next = body.data as DisplayBoard;
          const ids = new Set(next.ready.map((o) => o.number));
          if (known.current) {
            const added = [...ids].filter((id) => !known.current!.has(id));
            if (added.length) {
              const stamp = Date.now();
              setFresh((f) => ({ ...f, ...Object.fromEntries(added.map((id) => [id, stamp])) }));
              if (soundRef.current) playChime();
            }
          }
          known.current = ids;
          setBoard(next);
          setOffline(false);
          setError(null);
        }
      } catch {
        if (active) setOffline(true);
      }
      if (active) timer = window.setTimeout(load, POLL_MS);
    };
    void load();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [token]);

  async function enableSound() {
    setSoundOn(await unlockAudio());
  }

  const nowMs = now?.getTime() ?? 0;

  if (error) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-[#090d16] p-8 text-center text-slate-200">
        <div>
          <p className="text-2xl font-bold">Display link not valid</p>
          <p className="mt-2 text-slate-400">{error}</p>
        </div>
      </main>
    );
  }

  return (
    <main className="flex min-h-dvh flex-col bg-[#090d16] text-slate-100 select-none">
      <header className="flex items-center justify-between gap-4 border-b border-white/10 px-8 py-5">
        <div className="min-w-0">
          <h1 className="truncate text-3xl font-bold tracking-tight">{board?.counterName ?? "Order status"}</h1>
          <p className="text-base text-slate-400">Please collect your order when your number shows under Ready.</p>
        </div>
        <div className="flex shrink-0 items-center gap-4">
          {offline && (
            <span className="inline-flex items-center gap-2 rounded-full bg-amber-500/15 px-3 py-1.5 text-sm font-semibold text-amber-300">
              <WifiOff className="size-4" aria-hidden="true" /> Reconnecting…
            </span>
          )}
          {!soundOn && (
            <button
              type="button"
              onClick={() => void enableSound()}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-white/15 px-4 text-sm font-semibold text-slate-200 hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
            >
              <Volume2 className="size-4" aria-hidden="true" /> Turn on sound
            </button>
          )}
          <time className="text-4xl font-bold tabular-nums text-slate-200" suppressHydrationWarning>
            {now ? now.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" }) : ""}
          </time>
        </div>
      </header>

      <div className="grid flex-1 grid-cols-1 gap-0 md:grid-cols-[2fr_3fr]">
        <section aria-label="Preparing" className="flex flex-col border-b border-white/10 p-8 md:border-r md:border-b-0">
          <h2 className="mb-6 flex items-center gap-3 text-2xl font-bold text-amber-300">
            <ChefHat className="size-7" aria-hidden="true" /> Preparing
            <span className="rounded-full bg-amber-500/15 px-3 py-0.5 text-lg tabular-nums">{board?.preparing.length ?? 0}</span>
          </h2>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] content-start gap-3">
            {board?.preparing.map((o) => (
              <li key={o.number} className="rounded-xl border border-white/10 bg-white/[0.04] py-4 text-center font-mono text-4xl font-bold tabular-nums text-slate-200">
                {o.code}
              </li>
            ))}
          </ul>
          {board && board.preparing.length === 0 && <p className="text-lg text-slate-500">No orders in the kitchen.</p>}
        </section>

        <section aria-label="Ready to collect" aria-live="polite" className="flex flex-col p-8">
          <h2 className="mb-6 flex items-center gap-3 text-2xl font-bold text-emerald-300">
            <BellRing className="size-7" aria-hidden="true" /> Ready to collect
            <span className="rounded-full bg-emerald-500/15 px-3 py-0.5 text-lg tabular-nums">{board?.ready.length ?? 0}</span>
          </h2>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] content-start gap-4">
            {board?.ready.map((o) => {
              const isNew = !!fresh[o.number] && nowMs - fresh[o.number] < FRESH_MS;
              return (
                <li
                  key={o.number}
                  className={cn(
                    "rounded-2xl border py-6 text-center font-mono text-6xl font-extrabold tabular-nums transition-colors",
                    isNew
                      ? "border-emerald-300 bg-emerald-500 text-[#04140d] motion-safe:animate-pulse"
                      : "border-emerald-500/30 bg-emerald-500/10 text-emerald-200",
                  )}
                >
                  {o.code}
                </li>
              );
            })}
          </ul>
          {board && board.ready.length === 0 && <p className="text-lg text-slate-500">Ready orders show here.</p>}
        </section>
      </div>
    </main>
  );
}
