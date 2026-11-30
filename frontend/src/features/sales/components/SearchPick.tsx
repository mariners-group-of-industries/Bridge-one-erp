"use client";

import { useId, useState } from "react";
import { BatchMark, useBatchItemIds } from "@/components/ui/batch-mark";
import { CONTROL } from "@/components/ui/form-field";
import { cn } from "@/lib/cn";

/**
 * Searchable picker: suggestions are listed as soon as the box is opened (`minChars` 0) or after `minChars` letters. Picks an option by its label
 * (`onPick`), or with `freeText` keeps whatever is typed (`onText`).
 */
export function SearchPick({
  label,
  options,
  selectedId,
  onPick,
  freeText,
  text,
  onText,
  required,
  error,
  disabled,
  placeholder,
  onSearch,
  hideLabel,
  minChars = 0,
  maxOptions = 50,
}: {
  label: string;
  options: { id: string; label: string }[];
  selectedId?: string;
  onPick?: (id: string | null) => void;
  freeText?: boolean;
  text?: string;
  onText?: (text: string) => void;
  required?: boolean;
  error?: string;
  disabled?: boolean;
  placeholder?: string;
  /** Called with the typed text, for options loaded from the server. */
  onSearch?: (text: string) => void;
  /** Keep the label for screen readers only (e.g. inside a table row). */
  hideLabel?: boolean;
  /** Letters typed before suggestions appear; 0 shows the first ones as soon as the box is opened. */
  minChars?: number;
  /** Most suggestions listed at once (default 50). */
  maxOptions?: number;
}) {
  const id = useId();
  // An item picked here (its id is the option id) shows the batch sign when batch-tracked.
  const batchItems = useBatchItemIds();
  const isBatch = !freeText && !!selectedId && batchItems.has(selectedId);
  const labelOf = (optionId: string | undefined) => options.find((option) => option.id === optionId)?.label ?? "";
  const [typed, setTyped] = useState(() => labelOf(selectedId));
  // Follow selections made elsewhere (a new customer, Save & New), not the ones typed here.
  const [synced, setSynced] = useState(selectedId ?? "");
  if ((selectedId ?? "") !== synced) {
    setSynced(selectedId ?? "");
    setTyped(labelOf(selectedId));
  }
  const value = freeText ? (text ?? "") : typed;
  const needle = value.trim().toLowerCase();
  const matches = needle.length >= minChars ? options.filter((option) => option.label.toLowerCase().includes(needle)).slice(0, maxOptions) : [];

  function change(next: string) {
    onSearch?.(next);
    if (freeText) {
      onText?.(next);
      return;
    }
    setTyped(next);
    const match = options.find((option) => option.label === next);
    if (match) {
      setSynced(match.id);
      onPick?.(match.id);
    } else if (selectedId) {
      setSynced("");
      onPick?.(null);
    }
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <label htmlFor={`${id}-input`} className={hideLabel ? "sr-only" : "text-xs text-ink-muted"}>
        {label} {required && <span className="text-danger">*</span>}
      </label>
      <div className="relative">
      {isBatch && <BatchMark className="pointer-events-none absolute top-1/2 left-1.5 z-10 mr-0 -translate-y-1/2" />}
      <input
        id={`${id}-input`}
        list={`${id}-list`}
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        onChange={(event) => change(event.target.value)}
        className={cn(CONTROL, "h-7 w-full", isBatch && "pl-6", error && "ring-1 ring-danger")}
      />
      </div>
      <datalist id={`${id}-list`}>
        {matches.map((option) => (
          <option key={option.id} value={option.label} />
        ))}
      </datalist>
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  );
}
