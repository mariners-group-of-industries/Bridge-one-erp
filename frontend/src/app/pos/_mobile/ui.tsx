"use client";

import type { ButtonHTMLAttributes, FormEvent, ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/cn";

/**
 * Shared pieces of the POS phone apps (Waiter App, Owner App): data access with the ERP
 * session cookie, and touch-sized controls (44px+ targets) on the ERP design tokens.
 */

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init?.method ?? "GET",
      headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new ApiError(0, "No connection to the server. Check the internet.");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, body?.error?.message ?? `The server answered ${res.status}.`);
  return (body && typeof body === "object" && "data" in body ? body.data : body) as T;
}

/** Taka amount: "Tk 1,250" (Inter has no ৳ glyph). */
export const tk = (n: number) => `Tk ${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export const focusRing = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40";

export function Spinner() {
  return <Loader2 className="size-4 animate-spin" aria-hidden="true" />;
}

export function PrimaryButton({ busy, children, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean }) {
  return (
    <button
      {...rest}
      disabled={busy || rest.disabled}
      className={cn(
        "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 text-[15px] font-semibold text-white shadow-xs hover:bg-blue-700 active:bg-blue-800 disabled:opacity-60",
        focusRing,
        className,
      )}
    >
      {busy && <Spinner />}
      {children}
    </button>
  );
}

export function IconButton({ label, children, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...rest}
      className={cn("inline-flex size-11 shrink-0 items-center justify-center rounded-xl text-ink-muted hover:bg-control active:bg-line disabled:opacity-40", focusRing, className)}
    >
      {children}
    </button>
  );
}

export function Screen({ children }: { children: ReactNode }) {
  return <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col bg-canvas text-ink">{children}</div>;
}

export function TopBar({ title, sub, left, right }: { title: string; sub?: string; left?: ReactNode; right?: ReactNode }) {
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-surface/95 backdrop-blur" style={{ paddingTop: "env(safe-area-inset-top)" }}>
      <div className="flex min-h-14 items-center gap-1 px-2">
        {left}
        <div className={cn("min-w-0 flex-1", !left && "pl-2")}>
          <h1 className="truncate text-base font-semibold text-ink">{title}</h1>
          {sub && <p className="truncate text-xs font-medium text-ink-muted">{sub}</p>}
        </div>
        {right}
      </div>
    </header>
  );
}

export function Centered({ children }: { children: ReactNode }) {
  return (
    <Screen>
      <main className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">{children}</main>
    </Screen>
  );
}

/** Phone sign-in with the ERP login (the desk login page always goes to the ERP home). */
export function LoginScreen({ title, icon, busy, onSubmit }: { title: string; icon: ReactNode; busy: boolean; onSubmit: (phone: string, password: string) => void }) {
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    onSubmit(String(fd.get("phone") ?? "").trim(), String(fd.get("password") ?? ""));
  }
  return (
    <Screen>
      <main className="flex flex-1 flex-col justify-center p-6">
        <form onSubmit={submit} className="mx-auto w-full max-w-sm rounded-2xl border border-line bg-surface p-6 shadow-xs">
          <div className="mb-5 flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-xl bg-blue-600/10 text-blue-600">{icon}</span>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-ink">{title}</h1>
              <p className="text-xs font-medium text-ink-muted">Use your BridgeOne ERP login.</p>
            </div>
          </div>
          <label htmlFor="m-phone" className="mb-1 block text-xs font-medium text-ink-muted">
            Phone
          </label>
          <input
            id="m-phone"
            name="phone"
            type="tel"
            inputMode="tel"
            autoComplete="username"
            required
            className={cn("mb-4 min-h-12 w-full rounded-xl border border-line bg-control px-3 text-base text-ink", focusRing)}
          />
          <label htmlFor="m-pass" className="mb-1 block text-xs font-medium text-ink-muted">
            Password
          </label>
          <input
            id="m-pass"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            className={cn("mb-5 min-h-12 w-full rounded-xl border border-line bg-control px-3 text-base text-ink", focusRing)}
          />
          <PrimaryButton type="submit" busy={busy} className="w-full">
            Sign in
          </PrimaryButton>
        </form>
      </main>
    </Screen>
  );
}
