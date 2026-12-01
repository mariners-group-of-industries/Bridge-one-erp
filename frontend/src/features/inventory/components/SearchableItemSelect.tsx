"use client";

import { Check, ChevronDown, Search, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { CONTROL } from "@/components/ui/form-field";
import { cn } from "@/lib/cn";
import type { ItemOption } from "../services/inventory.api";

const MAX_RENDERED = 80;

const formatItem = (item: ItemOption) => `${item.code} - ${item.name} (${item.uom})`;

function filterAndRank(items: ItemOption[], rawQuery: string): ItemOption[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return items;
  const tokens = q.split(/\s+/).filter(Boolean);

  const scored: { item: ItemOption; rank: number }[] = [];
  for (const item of items) {
    const code = item.code.toLowerCase();
    const name = item.name.toLowerCase();
    const barcode = (item.barcode ?? "").toLowerCase();
    const haystack = `${code} ${name} ${barcode} ${item.uom.toLowerCase()} ${item.category.toLowerCase()}`;
    if (!tokens.every((t) => haystack.includes(t))) continue;

    let rank = 4;
    if (code === q || barcode === q) rank = 0;
    else if (code.startsWith(q)) rank = 1;
    else if (name.startsWith(q)) rank = 2;
    else if (code.includes(q)) rank = 3;
    scored.push({ item, rank });
  }
  scored.sort((a, b) => a.rank - b.rank || a.item.name.localeCompare(b.item.name));
  return scored.map((s) => s.item);
}

/**
 * Searchable Item combobox: users can type an item code, name, barcode, or multi-word query
 * instead of scrolling through hundreds of products.
 */
export function SearchableItemSelect({
  label = "Select Item",
  items,
  value,
  onChange,
  required,
  disabled,
  placeholder,
  emptyLabel,
  stockByItem,
  className,
}: {
  label?: string;
  items: ItemOption[];
  value: string;
  onChange: (itemId: string) => void;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  /** Optional "All Items" clear choice shown at the top of the list (e.g. for report filters). */
  emptyLabel?: string;
  /** Optional warehouse stock map to display on-hand qty next to each option. */
  stockByItem?: Map<string, number>;
  className?: string;
}) {
  const id = useId();
  const listId = `${id}-listbox`;
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const selected = useMemo(() => items.find((i) => i.id === value) ?? null, [items, value]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const matches = useMemo(() => filterAndRank(items, query), [items, query]);
  const shown = useMemo(() => matches.slice(0, MAX_RENDERED), [matches]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  const clampedIndex = shown.length > 0 ? Math.min(activeIndex, shown.length - 1) : -1;

  useEffect(() => {
    if (!open || clampedIndex < 0) return;
    optionRefs.current[clampedIndex]?.scrollIntoView({ block: "nearest" });
  }, [open, clampedIndex]);

  const pick = (itemId: string) => {
    onChange(itemId);
    setOpen(false);
    setQuery("");
    setActiveIndex(0);
  };

  const displayValue = open ? query : selected ? formatItem(selected) : "";
  const effectivePlaceholder =
    placeholder ??
    (selected ? formatItem(selected) : `Type item code or name (${items.length})…`);

  return (
    <div ref={rootRef} className={cn("flex flex-col gap-1", className)}>
      {label && (
        <label htmlFor={id} className="text-xs font-semibold text-ink-muted">
          {label}
          {required && (
            <span className="ml-0.5 text-danger" aria-hidden="true">
              *
            </span>
          )}
        </label>
      )}
      <div className="relative">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-faint"
        />
        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          autoComplete="off"
          disabled={disabled}
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          value={displayValue}
          placeholder={effectivePlaceholder}
          onFocus={() => {
            if (disabled) return;
            setOpen(true);
            setQuery("");
            setActiveIndex(0);
          }}
          onChange={(e) => {
            if (!open) setOpen(true);
            setQuery(e.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              if (!open) {
                setOpen(true);
                setActiveIndex(0);
              } else if (shown.length > 0) {
                setActiveIndex((i) => (i + 1) % shown.length);
              }
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              if (open && shown.length > 0) {
                setActiveIndex((i) => (i - 1 + shown.length) % shown.length);
              }
            } else if (e.key === "Enter" && open) {
              if (clampedIndex >= 0 && shown[clampedIndex]) {
                e.preventDefault();
                pick(shown[clampedIndex].id);
              }
            } else if (e.key === "Escape" && open) {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
              setQuery("");
            }
          }}
          className={cn(
            CONTROL,
            "h-8 pl-8 pr-14",
            open && "border-accent ring-1 ring-accent",
          )}
        />
        <div className="absolute right-1 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
          {(value || (open && query)) && !disabled && (
            <button
              type="button"
              aria-label="Clear selected item"
              onMouseDown={(e) => {
                e.preventDefault();
                if (open && query) {
                  setQuery("");
                  setActiveIndex(0);
                  inputRef.current?.focus();
                } else {
                  onChange("");
                  setQuery("");
                  setActiveIndex(0);
                }
              }}
              className="inline-flex size-6 items-center justify-center rounded text-ink-faint hover:bg-control hover:text-ink"
            >
              <X aria-hidden="true" className="size-3.5" />
            </button>
          )}
          <button
            type="button"
            tabIndex={-1}
            disabled={disabled}
            aria-label="Toggle item list"
            onMouseDown={(e) => {
              e.preventDefault();
              if (disabled) return;
              if (open) {
                setOpen(false);
                setQuery("");
              } else {
                setOpen(true);
                setQuery("");
                setActiveIndex(0);
                inputRef.current?.focus();
              }
            }}
            className="inline-flex size-6 items-center justify-center rounded text-ink-muted hover:text-ink"
          >
            <ChevronDown
              aria-hidden="true"
              className={cn("size-3.5 transition-transform", open && "rotate-180")}
            />
          </button>
        </div>

        {open && !disabled && (
          <div
            id={listId}
            role="listbox"
            aria-label={label}
            className="absolute left-0 right-0 top-full z-50 mt-1 overflow-hidden rounded-md border border-line bg-surface shadow-lg"
          >
            <div className="max-h-64 overflow-y-auto py-1">
              {emptyLabel && !query.trim() && (
                <button
                  type="button"
                  role="option"
                  aria-selected={!value}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pick("");
                  }}
                  className={cn(
                    "flex w-full items-center justify-between px-2.5 py-1.5 text-left text-xs hover:bg-blue-50/70 dark:hover:bg-blue-950/30",
                    !value ? "bg-blue-50/60 font-semibold text-blue-700 dark:bg-blue-950/40 dark:text-blue-300" : "text-ink",
                  )}
                >
                  <span>{emptyLabel}</span>
                  {!value && <Check className="size-3.5 shrink-0 text-blue-600" />}
                </button>
              )}

              {shown.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-ink-faint">
                  No item matching &ldquo;{query.trim()}&rdquo;
                </div>
              ) : (
                shown.map((item, idx) => {
                  const isSelected = item.id === value;
                  const isActive = idx === clampedIndex;
                  const qty = stockByItem?.get(item.id);
                  return (
                    <button
                      key={item.id}
                      ref={(el) => {
                        optionRefs.current[idx] = el;
                      }}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        pick(item.id);
                      }}
                      className={cn(
                        "flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition-colors",
                        isActive
                          ? "bg-blue-50 text-blue-900 dark:bg-blue-950/50 dark:text-blue-100"
                          : isSelected
                          ? "bg-blue-50/40 text-blue-800 dark:bg-blue-950/30 dark:text-blue-200"
                          : "text-ink hover:bg-canvas",
                      )}
                    >
                      <span className="min-w-0 truncate">
                        <span className="font-mono font-semibold text-blue-700 dark:text-blue-300">
                          {item.code}
                        </span>
                        <span className="mx-1.5 text-ink-faint">-</span>
                        <span className="font-medium">{item.name}</span>
                        <span className="ml-1 text-ink-muted">({item.uom})</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        {qty !== undefined && (
                          <span
                            className={cn(
                              "rounded px-1.5 py-0.5 font-mono text-[11px] tabular-nums",
                              qty > 0
                                ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                                : "bg-control text-ink-faint",
                            )}
                          >
                            {qty}
                          </span>
                        )}
                        {isSelected && <Check className="size-3.5 text-blue-600" />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
            {matches.length > MAX_RENDERED && (
              <div className="border-t border-line/70 bg-canvas/70 px-2.5 py-1 text-[11px] text-ink-faint">
                Showing {MAX_RENDERED} of {matches.length} items — type code or name to narrow
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
