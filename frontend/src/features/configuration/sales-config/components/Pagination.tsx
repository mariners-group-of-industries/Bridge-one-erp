"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/cn";

const PAGE_SIZES = [25, 50, 100, 200];

/** Page numbers to show: the first, the last, and two either side of the current one, with gaps as null. */
function pageItems(page: number, pages: number): (number | null)[] {
  const keep = new Set([1, pages, page - 2, page - 1, page, page + 1, page + 2].filter((p) => p >= 1 && p <= pages));
  const sorted = [...keep].sort((a, b) => a - b);
  const out: (number | null)[] = [];
  sorted.forEach((p, i) => {
    if (i > 0 && p - sorted[i - 1] > 1) out.push(null);
    out.push(p);
  });
  return out;
}

const pageButton = "inline-flex size-7 items-center justify-center rounded border text-xs tabular-nums transition-colors focus-visible:ring-2 focus-visible:ring-blue-500/20 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40";

/** Managerium's table footer: "50 / page", "Showing 1–50 of 120", and page buttons. */
export function Pagination({
  page,
  pageSize,
  total,
  loading,
  onPage,
  onPageSize,
  noun = "items",
}: {
  page: number;
  pageSize: number;
  total: number;
  loading?: boolean;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
  noun?: string;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);

  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-2">
      <select aria-label="Rows per page" className="h-7 w-[6.5rem] shrink-0 rounded border border-line-strong bg-surface px-2 text-xs text-ink focus:border-accent focus:ring-1 focus:ring-accent focus:outline-none" value={pageSize} onChange={(e) => onPageSize(Number(e.target.value))}>
        {PAGE_SIZES.map((n) => (
          <option key={n} value={n}>
            {n} / page
          </option>
        ))}
      </select>
      <span className="flex items-center gap-2 text-xs text-ink-muted" aria-live="polite">
        Showing {from}–{to} of {total} {noun}
        {loading && <Spinner className="size-3.5" />}
      </span>
      <nav aria-label="Pages" className="ml-auto flex items-center gap-1">
        <button type="button" aria-label="Previous page" className={cn(pageButton, "border-line bg-surface text-ink-muted hover:bg-canvas")} disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft className="size-3.5" />
        </button>
        {pageItems(page, pages).map((p, i) =>
          p === null ? (
            <span key={`gap-${i}`} className="px-1 text-xs text-ink-faint">
              …
            </span>
          ) : (
            <button
              key={p}
              type="button"
              aria-label={`Page ${p}`}
              aria-current={p === page ? "page" : undefined}
              className={cn(pageButton, p === page ? "border-blue-600 bg-blue-600 font-semibold text-white" : "border-line bg-surface text-ink hover:bg-canvas")}
              onClick={() => onPage(p)}
            >
              {p}
            </button>
          ),
        )}
        <button type="button" aria-label="Next page" className={cn(pageButton, "border-line bg-surface text-ink-muted hover:bg-canvas")} disabled={page >= pages} onClick={() => onPage(page + 1)}>
          <ChevronRight className="size-3.5" />
        </button>
      </nav>
    </div>
  );
}
