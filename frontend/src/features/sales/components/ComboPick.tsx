"use client";

import { ChevronDown, Loader2, X } from "lucide-react";
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { CONTROL } from "@/components/ui/form-field";
import { cn } from "@/lib/cn";

export interface ComboOption {
  id: string;
  label: string;
}

/**
 * Searchable single-select (as in Managerium): opening the box lists the options
 * straight away, typing narrows them (any part of the label), arrows + Enter pick.
 */
export function ComboPick({
  label,
  options,
  selectedId,
  onPick,
  required,
  error,
  disabled,
  loading,
  placeholder,
  maxOptions = 100,
  clearable,
  hideLabel,
  labelAside,
  className,
}: {
  label: string;
  options: ComboOption[];
  selectedId: string;
  onPick: (id: string | null) => void;
  required?: boolean;
  error?: string;
  disabled?: boolean;
  loading?: boolean;
  placeholder?: string;
  maxOptions?: number;
  /** Shows an X that clears the choice. */
  clearable?: boolean;
  hideLabel?: boolean;
  /** Shown at the end of the label row (e.g. a filter checkbox). */
  labelAside?: ReactNode;
  className?: string;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const selected = options.find((option) => option.id === selectedId);

  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const all = words.length ? options.filter((option) => words.every((word) => option.label.toLowerCase().includes(word))) : options;
  const shown = all.slice(0, maxOptions);
  const activeIndex = Math.min(active, Math.max(0, shown.length - 1));

  function show() {
    if (disabled) return;
    setQuery("");
    setActive(Math.max(0, shown.findIndex((option) => option.id === selectedId)));
    setOpen(true);
  }
  function pick(option: ComboOption) {
    onPick(option.id);
    setOpen(false);
    setQuery("");
  }
  function keyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) return show();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((activeIndex + step + shown.length) % Math.max(1, shown.length));
    } else if (event.key === "Enter" && open) {
      event.preventDefault();
      if (shown[activeIndex]) pick(shown[activeIndex]);
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      setOpen(false);
    }
  }

  return (
    <div className={cn("relative flex min-w-0 flex-col gap-1", className)}>
      <div className={cn("flex items-center justify-between gap-2", hideLabel && !labelAside && "sr-only")}>
        <label htmlFor={`${id}-input`} className={hideLabel ? "sr-only" : "text-xs text-ink-muted"}>
          {label} {required && <span className="text-danger">*</span>}
        </label>
        {labelAside}
      </div>
      <div className="relative">
        <input
          ref={input}
          id={`${id}-input`}
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={open && shown[activeIndex] ? `${id}-${activeIndex}` : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          autoComplete="off"
          disabled={disabled}
          placeholder={selected && open ? selected.label : loading ? "Loading…" : placeholder}
          value={open ? query : (selected?.label ?? "")}
          title={selected?.label}
          onFocus={show}
          onClick={() => !open && show()}
          onBlur={() => setOpen(false)}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
            setOpen(true);
          }}
          onKeyDown={keyDown}
          className={cn(CONTROL, "h-7 truncate", clearable && selected && !disabled ? "pr-12" : "pr-7", error && "ring-1 ring-danger")}
        />
        {clearable && selected && !disabled && (
          <button
            type="button"
            aria-label={`Clear ${label}`}
            title="Clear"
            // Keep the list closed: clearing should not open it.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              onPick(null);
              setQuery("");
            }}
            className="absolute inset-y-0 right-6 my-auto flex size-6 items-center justify-center rounded text-ink-faint hover:text-danger focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            <X aria-hidden="true" className="size-3.5" />
          </button>
        )}
        <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-ink-faint">
          {loading ? <Loader2 aria-hidden="true" className="size-3.5 animate-spin" /> : <ChevronDown aria-hidden="true" className="size-3.5" />}
        </span>
      </div>
      {open && (
        <ul
          id={`${id}-list`}
          role="listbox"
          aria-label={label}
          // Keep focus in the input while clicking an option (else blur closes the list first).
          onMouseDown={(event) => event.preventDefault()}
          className="absolute top-full right-0 left-0 z-40 mt-1 max-h-72 overflow-y-auto rounded border border-line bg-surface py-1 text-sm shadow-md"
        >
          {loading ? (
            <li className="px-2.5 py-2 text-ink-muted">Loading…</li>
          ) : shown.length === 0 ? (
            <li className="px-2.5 py-2 text-ink-muted">{options.length === 0 ? "Nothing to choose from." : "No match."}</li>
          ) : (
            shown.map((option, index) => (
              <li
                key={option.id}
                id={`${id}-${index}`}
                role="option"
                aria-selected={option.id === selectedId}
                onMouseEnter={() => setActive(index)}
                onClick={() => pick(option)}
                className={cn(
                  "min-h-7 cursor-pointer px-2.5 py-1.5 leading-snug text-ink",
                  index === activeIndex && "bg-accent-soft",
                  option.id === selectedId && "font-semibold text-accent-strong",
                )}
              >
                {option.label}
              </li>
            ))
          )}
          {all.length > shown.length && <li className="px-2.5 py-1.5 text-xs text-ink-faint">{all.length - shown.length} more: keep typing to narrow down.</li>}
        </ul>
      )}
      {error && (
        <p id={`${id}-error`} className="text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
