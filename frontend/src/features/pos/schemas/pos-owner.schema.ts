import { z } from "zod";
import type { PosPaymentMethod } from "./pos.schema";

/**
 * Owner App: the day at a glance on the owner's phone — sales, cash at each counter,
 * the kitchen, best sellers, and things to look at (voids, big discounts, cash short/over).
 */

export const ownerQuerySchema = z.object({
  /** Business day (Bangladesh time), YYYY-MM-DD; today when left out. */
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date.")
    .optional(),
  businessUnitId: z.guid().optional(),
});

export interface OwnerTotals {
  net: number;
  bills: number;
}

export interface OwnerSession {
  status: "OPEN" | "CLOSED" | "NONE";
  number: string | null;
  openedBy: string | null;
  openedAt: string | null;
  closedAt: string | null;
  /** Open: float + cash taken so far. Closed: what the drawer should have held. */
  expectedCash: number | null;
  closingCash: number | null;
  /** closingCash − expectedCash (short < 0, over > 0). */
  variance: number | null;
}

export type OwnerAlertKind = "VOID" | "DISCOUNT" | "VARIANCE" | "CANCELLED";

export interface OwnerAlert {
  kind: OwnerAlertKind;
  at: string;
  title: string;
  detail: string;
  amount: number;
}

export interface OwnerOverview {
  date: string;
  isToday: boolean;
  asOf: string;
  units: { id: string; name: string }[];
  businessUnitId: string | null;
  sales: OwnerTotals & { avgBill: number; discount: number; vat: number; voids: number; voidTotal: number };
  /** Same span on the day before and on the same weekday last week (up to now when the day is today). */
  compare: { yesterday: OwnerTotals; lastWeek: OwnerTotals; upToNow: boolean };
  /** 24 buckets, Bangladesh time. */
  hours: { hour: number; net: number; bills: number }[];
  methods: { method: PosPaymentMethod; label: string; amount: number; bills: number }[];
  counters: { id: string; code: string; name: string; net: number; bills: number; session: OwnerSession }[];
  /** Today only: what is happening now. */
  live: {
    runningOrders: number;
    runningValue: number;
    queued: number;
    preparing: number;
    ready: number;
    oldestWaitMin: number | null;
    avgPrepMin: number | null;
  } | null;
  topItems: { name: string; category: string; qty: number; amount: number }[];
  alerts: OwnerAlert[];
}
