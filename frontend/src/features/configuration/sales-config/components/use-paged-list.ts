"use client";

import { useEffect, useState } from "react";
import { errorMessage } from "@/lib/api/client";

export interface PagedList<R> {
  rows: R[];
  /** null until the first page has loaded. */
  total: number | null;
  loading: boolean;
  error: string | null;
  page: number;
  pageSize: number;
  setPage: (page: number) => void;
  setPageSize: (size: number) => void;
  retry: () => void;
}

/**
 * One page of a server-paged list at a time (Managerium's "50 / page" footer).
 * A new filter or `reloadKey` goes back to page 1. `load` must be stable (a module-level API function).
 */
export function usePagedList<F, R>(filter: F, reloadKey: number, load: (filter: F, page: number, pageSize: number) => Promise<{ rows: R[]; total: number }>, initialPageSize = 50): PagedList<R> {
  const filterJson = JSON.stringify(filter);
  const queryKey = `${filterJson}|${reloadKey}`;
  const [loadedKey, setLoadedKey] = useState(queryKey);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(initialPageSize);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ key: string; rows: R[]; total: number | null; error: string | null }>({ key: "", rows: [], total: null, error: null });

  if (loadedKey !== queryKey) {
    setLoadedKey(queryKey);
    setPage(1);
  }
  const requestKey = `${queryKey}|${page}|${pageSize}|${retry}`;

  useEffect(() => {
    let cancelled = false;
    load(JSON.parse(filterJson) as F, page, pageSize)
      .then((r) => {
        if (!cancelled) setResult({ key: requestKey, rows: r.rows, total: r.total, error: null });
      })
      .catch((err) => {
        if (!cancelled) setResult((current) => ({ ...current, key: requestKey, error: errorMessage(err) }));
      });
    return () => {
      cancelled = true;
    };
  }, [filterJson, page, pageSize, requestKey, load]);

  const loading = result.key !== requestKey;
  return {
    // The previous page stays on screen while the next one loads.
    rows: result.rows,
    total: result.total,
    loading,
    error: loading ? null : result.error,
    page,
    pageSize,
    setPage,
    setPageSize: (size) => {
      setPageSize(size);
      setPage(1);
    },
    retry: () => setRetry((n) => n + 1),
  };
}
