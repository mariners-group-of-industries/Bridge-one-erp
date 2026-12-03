"use client";

import { useEffect, useState } from "react";

let cachedFeatures: Set<string> | null = null;
let cachedAt = 0;
let inFlight: Promise<Set<string>> | null = null;
const CACHE_TTL_MS = 30_000;

async function fetchActiveFeatures(): Promise<Set<string>> {
  const now = Date.now();
  if (cachedFeatures && now - cachedAt < CACHE_TTL_MS) {
    return cachedFeatures;
  }
  if (!inFlight) {
    inFlight = fetch("/api/approvals/active-features", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        const list: string[] = Array.isArray(json?.features) ? json.features : [];
        cachedFeatures = new Set(list);
        cachedAt = Date.now();
        return cachedFeatures;
      })
      .catch(() => cachedFeatures ?? new Set<string>())
      .finally(() => {
        inFlight = null;
      });
  }
  return inFlight;
}

/**
 * True when the given feature (e.g. "Purchase Order", "Journal Voucher",
 * "Fund Transfer", "Stock Adjustment") has an active Multilayer Approval
 * pipeline configured. Module pages use this to disable inline approval
 * buttons and route decisions through /approvals.
 */
export function useMultilayerFeature(feature: string): boolean {
  const [active, setActive] = useState<boolean>(() => cachedFeatures?.has(feature) ?? false);

  useEffect(() => {
    let mounted = true;
    void fetchActiveFeatures().then((set) => {
      if (mounted) setActive(set.has(feature));
    });
    return () => {
      mounted = false;
    };
  }, [feature]);

  return active;
}
