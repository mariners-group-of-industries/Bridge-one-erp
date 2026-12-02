"use client";

import { Check, ChevronDown, Search, Users, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import type { GatewayGroupDto } from "../services/attendance-notifications.api";

interface GroupSearchSelectProps {
  groups: GatewayGroupDto[];
  value: string;
  selectedName?: string | null;
  placeholder?: string;
  disabled?: boolean;
  onChange: (groupId: string, groupName: string | null) => void;
}

export function GroupSearchSelect({
  groups,
  value,
  selectedName,
  placeholder = "Search and select a WhatsApp group...",
  disabled = false,
  onChange,
}: GroupSearchSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  const matched = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return groups;
    return groups.filter((g) => g.name.toLowerCase().includes(q) || g.id.toLowerCase().includes(q));
  }, [groups, query]);

  const currentGroup = groups.find((g) => g.id === value);
  const displayLabel = currentGroup?.name || selectedName || value || "";

  return (
    <div ref={containerRef} className="relative w-full">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "flex h-9 w-full items-center justify-between gap-2 rounded-md border border-line bg-surface px-3 text-left text-xs text-ink transition-colors hover:border-accent-line focus:border-accent-line focus:outline-none disabled:cursor-not-allowed disabled:opacity-60",
          open && "border-accent-line ring-1 ring-accent-line/30",
        )}
      >
        <span className={cn("min-w-0 flex-1 truncate", !displayLabel && "text-ink-faint")}>
          {displayLabel ? (
            <span className="flex items-center gap-1.5">
              <span className="truncate font-medium text-ink">{displayLabel}</span>
              {value && <span className="hidden truncate font-mono text-[11px] text-ink-faint sm:inline">({value})</span>}
            </span>
          ) : (
            placeholder
          )}
        </span>
        <span className="flex shrink-0 items-center gap-1">
          {value && !disabled && (
            <span
              role="button"
              tabIndex={0}
              aria-label="Clear selected group"
              onClick={(e) => {
                e.stopPropagation();
                onChange("", null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  e.stopPropagation();
                  onChange("", null);
                }
              }}
              className="rounded p-0.5 text-ink-faint hover:bg-control hover:text-ink"
            >
              <X className="size-3.5" />
            </span>
          )}
          <ChevronDown className={cn("size-3.5 text-ink-muted transition-transform", open && "rotate-180")} />
        </span>
      </button>

      {open && (
        <div className="absolute left-0 right-0 z-50 mt-1 overflow-hidden rounded-md border border-line bg-surface shadow-lg">
          <div className="flex items-center gap-2 border-b border-line bg-canvas px-2.5 py-2">
            <Search className="size-3.5 shrink-0 text-ink-muted" />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter WhatsApp groups by name or ID..."
              className="w-full bg-transparent text-xs text-ink placeholder:text-ink-faint focus:outline-none"
            />
          </div>

          <div className="max-h-60 overflow-y-auto py-1">
            {matched.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-ink-muted">
                {groups.length === 0
                  ? "No groups fetched yet. Connect WhatsApp and click Refresh Groups."
                  : "No WhatsApp groups match your search."}
              </div>
            ) : (
              matched.map((g) => {
                const selected = g.id === value;
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => {
                      onChange(g.id, g.name);
                      setOpen(false);
                      setQuery("");
                    }}
                    className={cn(
                      "flex w-full items-start justify-between gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-control",
                      selected && "bg-accent/10",
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium text-ink">{g.name}</div>
                      <div className="mt-0.5 flex items-center gap-2 text-[11px] text-ink-faint">
                        <span className="truncate font-mono">{g.id}</span>
                        {typeof g.participantCount === "number" && (
                          <span className="inline-flex shrink-0 items-center gap-0.5">
                            <Users className="size-3" /> {g.participantCount}
                          </span>
                        )}
                      </div>
                    </div>
                    {selected && <Check className="mt-0.5 size-3.5 shrink-0 text-accent" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
