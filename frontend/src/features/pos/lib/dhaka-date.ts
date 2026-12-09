/**
 * POS business dates are Bangladesh calendar days (UTC+6, no DST), whatever timezone the
 * server or browser runs in. Safe to import from both server and client code.
 */
const OFFSET_MS = 6 * 3_600_000;
const DAY_MS = 86_400_000;

/** The Bangladesh date ("YYYY-MM-DD") of an instant. */
export const dhakaDate = (at: Date = new Date()) => new Date(at.getTime() + OFFSET_MS).toISOString().slice(0, 10);

/** Today's date in Bangladesh. */
export const dhakaToday = (now: Date = new Date()) => dhakaDate(now);

/** Midnight that starts a Bangladesh day, as an instant. */
export const dhakaDayStart = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) - OFFSET_MS);

/** Midnight that ends a Bangladesh day (exclusive upper bound), as an instant. */
export const dhakaDayEnd = (date: string) => new Date(dhakaDayStart(date).getTime() + DAY_MS);
