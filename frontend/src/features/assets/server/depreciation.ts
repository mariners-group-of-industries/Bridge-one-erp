import type { Prisma } from "@/generated/prisma/client";
import { badRequest } from "@/lib/api/errors";
import { db } from "@/lib/prisma/client";

type Client = Prisma.TransactionClient | ReturnType<typeof db>;
const r2 = (n: number) => Math.round(n * 100) / 100;

export type PeriodType = "MONTHLY" | "QUARTERLY" | "YEARLY";

export function periodsPerYear(periodType: string): number {
  return periodType === "YEARLY" ? 1 : periodType === "QUARTERLY" ? 4 : 12;
}

/** First and last day (UTC) of "2026-11" (monthly), "2026-Q4" (quarterly) or "2026" (yearly). */
export function periodBounds(periodType: string, periodKey: string): { start: Date; end: Date } {
  const PATTERN = periodType === "YEARLY" ? /^(\d{4})$/ : periodType === "QUARTERLY" ? /^(\d{4})-Q([1-4])$/ : /^(\d{4})-(0[1-9]|1[0-2])$/;
  const m = PATTERN.exec(periodKey);
  if (!m) {
    throw badRequest(periodType === "YEARLY" ? "Period must be a year, e.g. 2026." : periodType === "QUARTERLY" ? "Period must look like 2026-Q4." : "Period must be a month, e.g. 2026-11.");
  }
  const year = Number(m[1]);
  if (periodType === "YEARLY") return { start: new Date(Date.UTC(year, 0, 1)), end: new Date(Date.UTC(year, 11, 31)) };
  if (periodType === "QUARTERLY") {
    const q = Number(m[2]);
    return { start: new Date(Date.UTC(year, (q - 1) * 3, 1)), end: new Date(Date.UTC(year, q * 3, 0)) };
  }
  const month = Number(m[2]);
  return { start: new Date(Date.UTC(year, month - 1, 1)), end: new Date(Date.UTC(year, month, 0)) };
}

/** The period right after one ("2026-12" → "2027-01", "2026-Q4" → "2027-Q1", "2026" → "2027"). */
export function nextPeriodKey(periodType: string, periodKey: string): string {
  const { end } = periodBounds(periodType, periodKey);
  const next = new Date(end.getTime() + 86_400_000);
  const y = next.getUTCFullYear();
  if (periodType === "YEARLY") return String(y);
  if (periodType === "QUARTERLY") return `${y}-Q${Math.floor(next.getUTCMonth() / 3) + 1}`;
  return `${y}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** When an asset started being used: the first of available-for-use, capitalization, purchase, registration. */
export function inServiceDate(asset: { availableForUseDate: Date | null; capitalizationDate: Date | null; purchaseDate: Date | null; createdAt: Date }): Date {
  return asset.availableForUseDate ?? asset.capitalizationDate ?? asset.purchaseDate ?? asset.createdAt;
}

interface DepAsset {
  capitalizedCost: unknown;
  purchaseCost: unknown;
  salvageValue: unknown;
  usefulLifeYears: number;
  depreciationMethod: string;
  depreciationRate: unknown;
  netBookValue: unknown;
}

/**
 * Depreciation of one period. Straight line spreads what is left to depreciate (book value
 * less salvage) over the periods of useful life still remaining, so a revaluation or
 * impairment changes the charge from then on; reducing balance applies the rate to the
 * book value. Never goes below salvage.
 */
export function computePeriodDep(asset: DepAsset, periodType: string, periodsDone: number): { openingNbv: number; amount: number; closingNbv: number } {
  const cost = Number(asset.capitalizedCost || asset.purchaseCost || 0);
  const salvage = Number(asset.salvageValue || 0);
  const openingNbv = Number(asset.netBookValue || 0);
  if (asset.depreciationMethod === "NON_DEPRECIABLE" || openingNbv <= salvage || cost <= 0) {
    return { openingNbv, amount: 0, closingNbv: openingNbv };
  }
  const perYear = periodsPerYear(periodType);
  let raw: number;
  if (asset.depreciationMethod === "REDUCING_BALANCE") {
    raw = (openingNbv * (Number(asset.depreciationRate || 20) / 100)) / perYear;
  } else {
    const totalPeriods = Math.max(1, (asset.usefulLifeYears || 5) * perYear);
    const remaining = Math.max(1, totalPeriods - periodsDone);
    raw = (openingNbv - salvage) / remaining;
  }
  const amount = Math.min(r2(raw), r2(Math.max(0, openingNbv - salvage)));
  return { openingNbv, amount, closingNbv: r2(openingNbv - amount) };
}

/**
 * Depreciation lines of a period for the assets matching `where`: active, depreciable assets
 * already in use by the end of the period, each charged with what is left of its life.
 */
export async function depreciationLines(client: Client, where: Prisma.AssetWhereInput, periodType: string, periodKey: string, bookType: string) {
  const { end } = periodBounds(periodType, periodKey);
  const assets = await client.asset.findMany({
    where: { ...where, lifecycleStatus: "ACTIVE", depreciationMethod: { not: "NON_DEPRECIABLE" } },
    orderBy: { assetTag: "asc" },
  });
  const inUse = assets.filter((a) => inServiceDate(a) <= end);
  const done = inUse.length
    ? await client.assetDepreciationEntry.groupBy({
        by: ["assetId"],
        where: { assetId: { in: inUse.map((a) => a.id) }, bookType, run: { status: "POSTED" } },
        _count: { _all: true },
      })
    : [];
  const doneBy = new Map(done.map((d) => [d.assetId, d._count._all]));
  return inUse
    .map((asset) => ({ asset, ...computePeriodDep(asset, periodType, doneBy.get(asset.id) ?? 0) }))
    .filter((l) => l.amount > 0);
}

/**
 * Rules for posting a period in a business unit's book: not in the future, the same period
 * type as earlier runs, and the period right after the last one posted (no gaps, no going back).
 */
export async function assertPeriodPostable(client: Client, businessUnitId: string, bookType: string, periodType: string, periodKey: string, today = new Date()) {
  const { start } = periodBounds(periodType, periodKey);
  if (start > today) throw badRequest(`${periodKey} has not started yet; depreciation cannot be posted for a future period.`);
  const last = await client.assetDepreciationRun.findFirst({
    where: { businessUnitId, bookType, status: "POSTED" },
    orderBy: { createdAt: "desc" },
    select: { periodKey: true, periodType: true, runNo: true },
  });
  if (!last) return;
  if (last.periodType !== periodType) {
    throw badRequest(`This book is depreciated ${last.periodType.toLowerCase()} (last run ${last.runNo}); post ${last.periodType.toLowerCase()} periods only.`);
  }
  const expected = nextPeriodKey(periodType, last.periodKey);
  if (periodKey !== expected) {
    throw badRequest(`The next period to post is ${expected} (last posted ${last.periodKey}). Periods are posted in order without gaps.`);
  }
}
