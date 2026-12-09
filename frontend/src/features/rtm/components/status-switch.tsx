"use client";

import { cn } from "@/lib/cn";

/** An Active / Inactive switch for a list row (RTM configuration lists). */
export function StatusSwitch({ on, label, disabled, busy, onToggle }: { on: boolean; label: string; disabled?: boolean; busy?: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={`${label} is ${on ? "active" : "inactive"}`}
      aria-busy={busy || undefined}
      title={disabled ? (on ? "Active" : "Inactive") : on ? "Active: click to deactivate" : "Inactive: click to activate"}
      disabled={disabled || busy}
      onClick={onToggle}
      className="inline-flex h-8 w-12 items-center justify-center rounded focus-visible:ring-2 focus-visible:ring-blue-500/20 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
    >
      <span className={cn("relative inline-flex h-5 w-9 items-center rounded-full border transition-colors", on ? "border-blue-600 bg-blue-600" : "border-line-strong bg-control")}>
        <span aria-hidden className={cn("inline-block size-3.5 rounded-full bg-white shadow-xs transition-transform", on ? "translate-x-[18px]" : "translate-x-0.5")} />
      </span>
    </button>
  );
}
