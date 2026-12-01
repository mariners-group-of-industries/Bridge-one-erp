import { badRequest } from "@/lib/api/errors";

/** A money / quantity field that may be blank (→ fallback) but never negative or non-numeric. */
export function nonNegative(value: unknown, label: string, fallback = 0): number {
  if (value === undefined || value === null || value === "") return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) throw badRequest(`${label} must be a number.`);
  if (n < 0) throw badRequest(`${label} cannot be negative.`);
  return n;
}

/** A percentage between 0 and 100. */
export function percent(value: unknown, label: string, fallback = 0): number {
  const n = nonNegative(value, label, fallback);
  if (n > 100) throw badRequest(`${label} cannot be more than 100%.`);
  return n;
}

/** A required calendar date (yyyy-mm-dd) from the form. */
export function requiredDate(value: unknown, label: string): Date {
  const d = typeof value === "string" && value ? new Date(value) : null;
  if (!d || Number.isNaN(d.getTime())) throw badRequest(`${label} is required.`);
  return d;
}

/** Lifecycle states in which an asset can no longer be worked on. */
export function assertAssetInService(asset: { assetTag: string; lifecycleStatus: string }, action: string): void {
  if (asset.lifecycleStatus === "DISPOSED" || asset.lifecycleStatus === "WRITTEN_OFF") {
    throw badRequest(`Asset ${asset.assetTag} is ${asset.lifecycleStatus.replace(/_/g, " ").toLowerCase()} and cannot be ${action}.`);
  }
}
