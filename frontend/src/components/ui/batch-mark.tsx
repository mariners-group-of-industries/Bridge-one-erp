"use client";

import { Layers } from "lucide-react";
import { useEffect, useState } from "react";
import { apiRequest } from "@/lib/api/client";
import { cn } from "@/lib/cn";

const EMPTY: ReadonlySet<string> = new Set();
const CACHE_MS = 60_000;

let cached: { ids: ReadonlySet<string>; at: number } | null = null;
let inflight: Promise<ReadonlySet<string>> | null = null;

function loadBatchItemIds(): Promise<ReadonlySet<string>> {
  if (cached && Date.now() - cached.at < CACHE_MS) return Promise.resolve(cached.ids);
  inflight ??= apiRequest<string[]>("/api/configuration/entity-master-data/items/batch-ids")
    .then((ids) => {
      cached = { ids: new Set(ids), at: Date.now() };
      return cached.ids;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/**
 * Ids of the items whose Item Profile Tracking is Batch. One request shared by every
 * screen (cached for a minute), so any module can mark batch items with <BatchMark />.
 */
export function useBatchItemIds(): ReadonlySet<string> {
  const [ids, setIds] = useState<ReadonlySet<string>>(() => cached?.ids ?? EMPTY);
  useEffect(() => {
    let alive = true;
    loadBatchItemIds()
      .then((next) => {
        if (alive) setIds(next);
      })
      .catch(() => {
        // The icon is a hint only: without the list, items simply show no mark.
      });
    return () => {
      alive = false;
    };
  }, []);
  return ids;
}

/**
 * Small batch sign shown before the name of a batch-tracked item. `withLabel` adds the
 * word "Batch" (for the picked-item info next to an item picker).
 */
export function BatchMark({ className, withLabel = false }: { className?: string; withLabel?: boolean }) {
  if (withLabel) {
    return (
      <span
        title="Batch tracked item"
        className={cn(
          "inline-flex h-5 shrink-0 items-center gap-1 rounded-sm bg-amber-500/15 px-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-400",
          className,
        )}
      >
        <Layers className="size-3" aria-hidden="true" />
        Batch
      </span>
    );
  }
  return (
    <span
      title="Batch tracked item"
      className={cn(
        "mr-1 inline-flex size-4 shrink-0 items-center justify-center rounded-sm bg-amber-500/15 align-[-3px] text-amber-600 dark:text-amber-400",
        className,
      )}
    >
      <Layers className="size-3" aria-hidden="true" />
      <span className="sr-only">Batch tracked: </span>
    </span>
  );
}

/** The batch sign for one item id; renders nothing when the item is not batch-tracked. */
export function BatchItemMark({ itemId, className, withLabel }: { itemId: string | null | undefined; className?: string; withLabel?: boolean }) {
  const batchItems = useBatchItemIds();
  if (!itemId || !batchItems.has(itemId)) return null;
  return <BatchMark className={className} withLabel={withLabel} />;
}

/**
 * Generates an editable default Batch Code when a batch-tracked item is selected:
 * `BAT-<ITEM_CODE>-<YYMMDD>-<01>`
 */
export function generateBatchCode(itemCode?: string | null, dateStr?: string | null, seq = 1): string {
  const cleanCode = (itemCode || "ITEM").replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 14) || "ITEM";
  const d =
    dateStr && /^\d{4}-\d{2}-\d{2}/.test(dateStr)
      ? dateStr.slice(2, 10).replace(/-/g, "")
      : new Date().toISOString().slice(2, 10).replace(/-/g, "");
  return `BAT-${cleanCode}-${d}-${String(Math.max(1, seq)).padStart(2, "0")}`;
}
