import { POS_PAYMENT_METHODS, PAYMENT_LABELS, type PosPaymentMethod, type PosPaymentSplit } from "../schemas/pos.schema";

const num = (value: unknown) => Number(value ?? 0);
const r2 = (n: number) => Math.round(n * 100) / 100;

export interface ResolvedPayments {
  primaryMethod: PosPaymentMethod;
  paidAmount: number;
  changeAmount: number;
  /** Gross tendered amounts per method (what the customer handed over). */
  rawSplits: PosPaymentSplit[];
  /** Net collected amounts per method after returning change (sums to amountDue). */
  netSplits: PosPaymentSplit[];
}

/** Merges and resolves single or split payments into primary method, tendered total, change, and net per-method allocation. */
export function resolvePaymentSplits(
  splits: readonly PosPaymentSplit[] | undefined,
  fallbackMethod: PosPaymentMethod,
  paidAmountInput: number,
  amountDue: number,
): ResolvedPayments {
  const due = Math.max(0, r2(amountDue));
  const merged = new Map<PosPaymentMethod, number>();

  if (splits && splits.length > 0) {
    for (const s of splits) {
      const amt = r2(num(s.amount));
      if (amt > 0.004) {
        merged.set(s.method, r2((merged.get(s.method) ?? 0) + amt));
      }
    }
  }

  if (merged.size === 0) {
    const tendered = r2(Math.max(0, paidAmountInput));
    const change = Math.max(0, r2(tendered - due));
    const net = r2(Math.min(due, Math.max(0, tendered - change)));
    return {
      primaryMethod: fallbackMethod,
      paidAmount: tendered,
      changeAmount: change,
      rawSplits: [{ method: fallbackMethod, amount: tendered }],
      netSplits: [{ method: fallbackMethod, amount: net }],
    };
  }

  const rawSplits = [...merged.entries()].map(([method, amount]) => ({ method, amount }));
  const totalPaid = r2(rawSplits.reduce((t, s) => t + s.amount, 0));
  const changeAmount = Math.max(0, r2(totalPaid - due));

  // Allocate change back primarily from CASH (cash drawer returns change for over-tendered cash), then remaining methods.
  let remainingChange = changeAmount;
  const netMap = new Map<PosPaymentMethod, number>(rawSplits.map((s) => [s.method, s.amount]));
  if (remainingChange > 0 && netMap.has("CASH")) {
    const cashVal = netMap.get("CASH")!;
    const take = Math.min(cashVal, remainingChange);
    netMap.set("CASH", r2(cashVal - take));
    remainingChange = r2(remainingChange - take);
  }
  for (const m of [...netMap.keys()].reverse()) {
    if (remainingChange <= 0) break;
    const val = netMap.get(m)!;
    const take = Math.min(val, remainingChange);
    netMap.set(m, r2(val - take));
    remainingChange = r2(remainingChange - take);
  }

  const netSplits = [...netMap.entries()]
    .filter(([, amount]) => amount > 0.004)
    .map(([method, amount]) => ({ method, amount }));

  const primaryMethod =
    [...rawSplits].sort((a, b) => b.amount - a.amount)[0]?.method ?? fallbackMethod;

  return {
    primaryMethod,
    paidAmount: totalPaid,
    changeAmount,
    rawSplits,
    netSplits: netSplits.length > 0 ? netSplits : rawSplits,
  };
}

/** Extracts collected net amount per payment method from a PosSale row (handles both single & split payments). */
export function saleMethodBreakdown(sale: {
  paymentMethod: PosPaymentMethod;
  paidAmount: unknown;
  changeAmount: unknown;
  total: unknown;
  promotions?: unknown;
}): Record<PosPaymentMethod, number> {
  const out = Object.fromEntries(POS_PAYMENT_METHODS.map((m) => [m, 0])) as Record<PosPaymentMethod, number>;
  const promo = (sale.promotions && typeof sale.promotions === "object" && !Array.isArray(sale.promotions)
    ? sale.promotions
    : {}) as { amountDue?: number; netPaymentSplits?: PosPaymentSplit[]; paymentSplits?: PosPaymentSplit[] };

  const storedSplits = Array.isArray(promo.netPaymentSplits) && promo.netPaymentSplits.length > 0
    ? promo.netPaymentSplits
    : Array.isArray(promo.paymentSplits) && promo.paymentSplits.length > 0
      ? resolvePaymentSplits(
          promo.paymentSplits,
          sale.paymentMethod,
          num(sale.paidAmount),
          promo.amountDue === undefined ? num(sale.total) : num(promo.amountDue),
        ).netSplits
      : null;

  if (storedSplits && storedSplits.length > 0) {
    for (const sp of storedSplits) {
      if (sp.method in out) out[sp.method] = r2(out[sp.method] + num(sp.amount));
    }
    return out;
  }

  const due = promo.amountDue === undefined ? num(sale.total) : num(promo.amountDue);
  out[sale.paymentMethod] = sale.paymentMethod === "CASH" ? r2(num(sale.paidAmount) - num(sale.changeAmount)) : r2(due);
  return out;
}

/** Formats single or split payment method label for reports & receipts. */
export function formatSalePaymentLabel(sale: { paymentMethod: PosPaymentMethod; promotions?: unknown }): string {
  const promo = (sale.promotions && typeof sale.promotions === "object" && !Array.isArray(sale.promotions)
    ? sale.promotions
    : {}) as { paymentSplits?: PosPaymentSplit[] };
  if (Array.isArray(promo.paymentSplits) && promo.paymentSplits.length > 1) {
    return promo.paymentSplits.map((s) => PAYMENT_LABELS[s.method] ?? s.method).join(" + ");
  }
  return PAYMENT_LABELS[sale.paymentMethod] ?? sale.paymentMethod;
}
