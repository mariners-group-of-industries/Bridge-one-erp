"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search, X } from "lucide-react";

export interface FilterMultiOption {
  value: string;
  label: string;
}

/**
 * Compact, portal-rendered multi-select filter control with live search and removable chips.
 * Empty `value` (`[]`) represents "ALL" (no filter applied).
 */
export function FilterMultiSelect({
  options,
  value,
  onChange,
  placeholder = "ALL",
  disabled = false,
  className = "",
}: {
  options: readonly FilterMultiOption[];
  value: readonly string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [menuRect, setMenuRect] = useState<{ left: number; top: number; width: number; maxHeight: number; openUp: boolean } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const updatePos = useCallback(() => {
    const el = rootRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const spaceAbove = rect.top - 8;
    const openUp = spaceBelow < 200 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(160, Math.min(300, openUp ? spaceAbove : spaceBelow));
    const width = Math.max(rect.width, 230);
    setMenuRect({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
      top: openUp ? rect.top - 4 : rect.bottom + 4,
      width,
      maxHeight,
      openUp,
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (rootRef.current && !rootRef.current.contains(target) && (!menuRef.current || !menuRef.current.contains(target))) {
        setOpen(false);
        setQuery("");
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setQuery("");
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", updatePos, true);
    window.addEventListener("resize", updatePos);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", updatePos, true);
      window.removeEventListener("resize", updatePos);
    };
  }, [open, updatePos]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    const tokens = q.split(/\s+/).filter(Boolean);
    return options.filter((o) => {
      const lbl = o.label.toLowerCase();
      return tokens.every((t) => lbl.includes(t));
    });
  }, [options, query]);

  const selectedSet = useMemo(() => new Set(value), [value]);
  const selectedOptions = useMemo(() => options.filter((o) => selectedSet.has(o.value)), [options, selectedSet]);

  const toggle = (val: string) => {
    if (selectedSet.has(val)) {
      onChange(value.filter((v) => v !== val));
    } else {
      onChange([...value, val]);
    }
  };

  const selectAllFiltered = () => {
    const merged = new Set(value);
    for (const o of filtered) merged.add(o.value);
    onChange([...merged]);
  };

  const openMenu = () => {
    if (disabled) return;
    updatePos();
    setOpen((prev) => {
      const next = !prev;
      if (next) setTimeout(() => searchRef.current?.focus(), 0);
      else setQuery("");
      return next;
    });
  };

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <div
        role="combobox"
        aria-expanded={open}
        aria-disabled={disabled}
        tabIndex={disabled ? -1 : 0}
        onClick={openMenu}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openMenu();
          }
        }}
        className={`flex min-h-8 w-full items-center justify-between gap-1 rounded border px-2 py-0.5 text-xs transition-colors ${
          disabled
            ? "cursor-not-allowed border-line bg-canvas text-ink-faint opacity-60"
            : open
              ? "cursor-pointer border-blue-500 bg-surface ring-1 ring-blue-500/20"
              : "cursor-pointer border-line-strong bg-surface hover:border-blue-400"
        }`}
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1 py-0.5">
          {selectedOptions.length === 0 ? (
            <span className="truncate text-ink">{placeholder}</span>
          ) : selectedOptions.length <= 2 ? (
            selectedOptions.map((opt) => (
              <span
                key={opt.value}
                className="inline-flex max-w-[140px] items-center gap-0.5 rounded bg-blue-50 dark:bg-blue-500/15 px-1.5 py-0.5 text-[11px] font-medium text-blue-700 dark:text-blue-300"
              >
                <span className="truncate">{opt.label}</span>
                {!disabled && (
                  <button
                    type="button"
                    aria-label={`Remove ${opt.label}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggle(opt.value);
                    }}
                    className="rounded hover:text-rose-600"
                  >
                    <X className="size-3" />
                  </button>
                )}
              </span>
            ))
          ) : (
            <span className="inline-flex items-center gap-1 rounded bg-blue-50 dark:bg-blue-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-blue-700 dark:text-blue-300">
              {selectedOptions.length} selected
              {!disabled && (
                <button
                  type="button"
                  aria-label="Clear selection"
                  onClick={(e) => {
                    e.stopPropagation();
                    onChange([]);
                  }}
                  className="rounded hover:text-rose-600"
                >
                  <X className="size-3" />
                </button>
              )}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {selectedOptions.length > 0 && !disabled && (
            <button
              type="button"
              aria-label="Clear all"
              onClick={(e) => {
                e.stopPropagation();
                onChange([]);
              }}
              className="rounded p-0.5 text-ink-faint hover:text-rose-600"
            >
              <X className="size-3" />
            </button>
          )}
          <ChevronDown className="size-3.5 text-ink-faint" />
        </div>
      </div>

      {open &&
        !disabled &&
        menuRect &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            style={{
              position: "fixed",
              left: `${menuRect.left}px`,
              top: `${menuRect.top}px`,
              width: `${menuRect.width}px`,
              maxHeight: `${menuRect.maxHeight}px`,
              transform: menuRect.openUp ? "translateY(-100%)" : undefined,
            }}
            className="z-[9999] flex flex-col overflow-hidden rounded-md border border-line bg-surface shadow-xl"
          >
            <div className="flex items-center gap-1.5 border-b border-line px-2 py-1.5">
              <Search className="size-3.5 shrink-0 text-ink-faint" />
              <input
                ref={searchRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search..."
                className="w-full bg-transparent text-xs text-ink placeholder:text-ink-faint focus:outline-none"
              />
              {query && (
                <button type="button" onClick={() => setQuery("")} className="text-ink-faint hover:text-ink">
                  <X className="size-3" />
                </button>
              )}
            </div>
            <div className="flex items-center justify-between border-b border-line/70 bg-canvas/50 px-2.5 py-1 text-[11px]">
              <button type="button" onClick={selectAllFiltered} className="font-medium text-blue-600 hover:underline dark:text-blue-400">
                Select all{query ? " (filtered)" : ""}
              </button>
              <button
                type="button"
                onClick={() => onChange([])}
                className="font-medium text-ink-muted hover:text-rose-600 hover:underline"
              >
                Clear ({selectedOptions.length})
              </button>
            </div>
            <div className="overflow-y-auto py-1">
              {filtered.length === 0 ? (
                <div className="px-3 py-2 text-xs text-ink-faint">No options found</div>
              ) : (
                filtered.slice(0, 300).map((opt) => {
                  const checked = selectedSet.has(opt.value);
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => toggle(opt.value)}
                      className={`flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-blue-50 dark:hover:bg-blue-500/10 ${
                        checked ? "bg-blue-50/70 font-medium text-blue-800 dark:bg-blue-500/15 dark:text-blue-200" : "text-ink-muted"
                      }`}
                    >
                      <span
                        className={`flex size-3.5 shrink-0 items-center justify-center rounded border ${
                          checked ? "border-blue-600 bg-blue-600 text-white" : "border-line-strong bg-surface"
                        }`}
                      >
                        {checked && <Check className="size-2.5" />}
                      </span>
                      <span className="truncate">{opt.label}</span>
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
