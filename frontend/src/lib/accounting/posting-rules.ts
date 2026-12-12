/**
 * Automatic GL posting: which journal each document makes. The rules are pure
 * (document amounts in, balanced lines out); posting.service.ts loads the
 * documents and writes the vouchers. Accounts are named by role (POSTING_KEYS);
 * Accounts › Posting Setup maps each role to a GL account.
 */

export const POSTING_KEYS = {
  RECEIVABLE: "Accounts receivable (customers)",
  SALES_REVENUE: "Sales revenue",
  POS_SALES_REVENUE: "POS sales revenue",
  POS_VOUCHER_LIABILITY: "POS gift voucher liability / redemption clearing",
  POS_LOYALTY_EXPENSE: "POS loyalty redemption expense",
  VAT_PAYABLE: "VAT payable",
  PAYABLE: "Accounts payable (suppliers)",
  INVENTORY: "Inventory",
  COGS: "Cost of goods sold",
  CASH: "Cash in hand",
  BANK: "Bank / card / mobile money",
  PURCHASE_EXPENSE: "Purchase expense (bills without goods)",
  STOCK_ADJUSTMENT: "Stock adjustment & consumption",
  WORK_IN_PROGRESS: "Work in progress (materials issued to production)",
  SALARY_EXPENSE: "Salary expense",
  SALARY_PAYABLE: "Salary payable",
  FIXED_ASSET: "Fixed assets (property, plant & equipment)",
  ACCUMULATED_DEPRECIATION: "Accumulated depreciation",
  DEPRECIATION_EXPENSE: "Depreciation expense",
  ASSET_CLEARING: "Asset clearing (capitalized costs not yet billed)",
  REVALUATION_RESERVE: "Revaluation reserve (asset value increase)",
  IMPAIRMENT_LOSS: "Impairment loss (asset value decrease)",
  ASSET_DISPOSAL_GAIN_LOSS: "Gain / loss on asset disposal",
  ASSET_DISPOSAL_PROCEEDS: "Asset sale proceeds received (cash / receivable)",
  ASSET_MAINTENANCE_EXPENSE: "Asset repair & maintenance expense",
  ASSET_MAINTENANCE_PAYABLE: "Asset maintenance payable / paid from",
} as const;

export type PostingKey = keyof typeof POSTING_KEYS;

/** A journal line by role, or by a GL account the document itself chose. */
export interface RuleLine {
  key?: PostingKey;
  accountId?: string;
  debit: number;
  credit: number;
  narration?: string;
  partnerType?: "CUSTOMER" | "SUPPLIER" | "EMPLOYEE";
  partnerId?: string;
  partnerName?: string;
}

export interface JournalPartner {
  type: "CUSTOMER" | "SUPPLIER" | "EMPLOYEE";
  id: string;
  name: string;
}

export interface Journal {
  date: Date;
  number: string;
  narration: string;
  /** Optional builder that embeds the final issued voucher number (e.g. `Bank Receive- BR-1102261200001 TrId-...`). */
  narrationForVoucher?: (voucherNumber: string) => string;
  /** Explicit short serial prefix override (e.g. `BR`, `CR`, `BP`, `CP`, `JV`). */
  voucherPrefix?: string;
  officeId?: string | null;
  /** Partner automatically attached to RECEIVABLE / PAYABLE lines. */
  partner?: JournalPartner;
  lines: RuleLine[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const dr = (key: PostingKey, amount: number, narration?: string): RuleLine => ({ key, debit: r2(amount), credit: 0, narration });
const cr = (key: PostingKey, amount: number, narration?: string): RuleLine => ({ key, debit: 0, credit: r2(amount), narration });

/** Drops zero lines; a journal is balanced when debits equal credits. */
export function clean(lines: RuleLine[]): RuleLine[] {
  return lines.filter((l) => Math.abs(l.debit) > 0.004 || Math.abs(l.credit) > 0.004);
}

export function isBalanced(lines: RuleLine[]): boolean {
  const debit = lines.reduce((t, l) => t + l.debit, 0);
  const credit = lines.reduce((t, l) => t + l.credit, 0);
  return Math.abs(debit - credit) < 0.01 && lines.length >= 2;
}

/** The same journal with debits and credits swapped (a cancelled document). */
export function reverse(lines: RuleLine[]): RuleLine[] {
  return lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit }));
}

/** Sale with goods: receivable (or cash/split) against revenue and VAT; cost of the goods out of inventory. */
export function saleLines(input: {
  total: number;
  vat: number;
  cost: number;
  debitKey?: PostingKey;
  debitLines?: { key: PostingKey; amount: number }[];
  redemptionLines?: { key: PostingKey; amount: number }[];
  revenueKey?: PostingKey;
}): RuleLine[] {
  const revenueKey = input.revenueKey ?? "SALES_REVENUE";
  const debits =
    input.debitLines && input.debitLines.length > 0
      ? input.debitLines.map((d) => dr(d.key, d.amount))
      : [dr(input.debitKey ?? "RECEIVABLE", input.total)];
  return clean([
    ...debits,
    ...(input.redemptionLines ?? []).map((d) => dr(d.key, d.amount)),
    cr("VAT_PAYABLE", input.vat),
    cr(revenueKey, input.total - input.vat),
    dr("COGS", input.cost),
    cr("INVENTORY", input.cost),
  ]);
}

/** Money received from a customer: cash/bank (less bank charges) against what the customer owes. */
export function collectionLines(input: {
  amount: number;
  cashAccountId?: string | null;
  method: string;
  adjustAccountId?: string | null;
  deductions: { accountId: string; amount: number }[];
}): RuleLine[] {
  const charges = input.deductions.reduce((t, d) => t + d.amount, 0);
  const received = input.amount - charges;
  const debit: RuleLine = input.cashAccountId
    ? { accountId: input.cashAccountId, debit: r2(received), credit: 0 }
    : dr(input.method === "CASH" ? "CASH" : "BANK", received);
  const credit: RuleLine = input.adjustAccountId ? { accountId: input.adjustAccountId, debit: 0, credit: r2(input.amount) } : cr("RECEIVABLE", input.amount);
  return clean([debit, ...input.deductions.map((d) => ({ accountId: d.accountId, debit: r2(d.amount), credit: 0, narration: "Bank charges" })), credit]);
}

/** Goods received from a supplier: inventory against payable. */
export const receiptLines = (amount: number) => clean([dr("INVENTORY", amount), cr("PAYABLE", amount)]);
/** A bill without goods (services, utilities): expense against payable. */
export const billLines = (amount: number) => clean([dr("PURCHASE_EXPENSE", amount), cr("PAYABLE", amount)]);
/** Paying a supplier: payable against the chosen cash/bank GL account (or default cash/bank role). */
export const supplierPaymentLines = (amount: number, method: string, cashAccountId?: string | null) =>
  clean([
    dr("PAYABLE", amount),
    cashAccountId ? { accountId: cashAccountId, debit: 0, credit: r2(amount) } : cr(method === "CASH" ? "CASH" : "BANK", amount),
  ]);
/** Stock found (+) or lost / used (−), at cost. */
export const stockValueLines = (value: number) =>
  clean(value >= 0 ? [dr("INVENTORY", value), cr("STOCK_ADJUSTMENT", value)] : [dr("STOCK_ADJUSTMENT", -value), cr("INVENTORY", -value)]);
/** A store issue charged to the expense account chosen as its "Issue For", at cost. */
export const expenseIssueLines = (expenseAccountId: string, value: number) =>
  clean([{ accountId: expenseAccountId, debit: r2(value), credit: 0 }, cr("INVENTORY", value)]);
/** Materials issued to a production order: out of stores into work in progress, at cost. */
export const productionIssueLines = (value: number) => clean([dr("WORK_IN_PROGRESS", value), cr("INVENTORY", value)]);
/**
 * A production entry: finished goods into inventory at the cost of the materials used.
 * Materials issued to the order earlier leave work in progress; those the entry took
 * straight from the warehouse leave inventory.
 */
export const productionLines = (input: { fromWip: number; direct: number }) =>
  clean([
    dr("INVENTORY", input.fromWip + input.direct, "Finished goods produced"),
    cr("WORK_IN_PROGRESS", input.fromWip, "Issued materials used"),
    cr("INVENTORY", input.direct, "Materials consumed from stock"),
  ]);
/** A processed payroll: salary expense against salary payable (net pay). */
export const payrollLines = (net: number) => clean([dr("SALARY_EXPENSE", net), cr("SALARY_PAYABLE", net)]);

/** Bangladesh fiscal year (July – June) of a date, as "2026-2027". */
export function fiscalYearOf(date: Date): string {
  const year = date.getUTCFullYear();
  const start = date.getUTCMonth() >= 6 ? year : year - 1;
  return `${start}-${start + 1}`;
}

// ── Asset management ─────────────────────────────────────────────────────────

/** An asset bought on an asset purchase order: the asset against what the supplier is owed. */
export const assetPurchaseLines = (cost: number) => clean([dr("FIXED_ASSET", cost), cr("PAYABLE", cost)]);
/** Capitalized cost added to an asset, held in clearing until the bills arrive. */
export const assetCapitalizationLines = (amount: number) => clean([dr("FIXED_ASSET", amount), cr("ASSET_CLEARING", amount)]);
/** A depreciation run: the expense of the period against accumulated depreciation. */
export const assetDepreciationLines = (amount: number) => clean([dr("DEPRECIATION_EXPENSE", amount), cr("ACCUMULATED_DEPRECIATION", amount)]);
/** Revaluation up goes to the reserve; impairment down is a loss. */
export const assetRevaluationLines = (adjustment: number) =>
  clean(adjustment >= 0 ? [dr("FIXED_ASSET", adjustment), cr("REVALUATION_RESERVE", adjustment)] : [dr("IMPAIRMENT_LOSS", -adjustment), cr("FIXED_ASSET", -adjustment)]);
/**
 * Asset sold / scrapped / written off: its accumulated depreciation and the net proceeds
 * clear its carrying amount (book value + accumulated depreciation); the rest is the gain or loss.
 */
export function assetDisposalLines(input: { netBookValue: number; accumulated: number; proceeds: number; expenses: number }): RuleLine[] {
  const net = input.proceeds - input.expenses;
  const gain = net - input.netBookValue;
  return clean([
    dr("ACCUMULATED_DEPRECIATION", input.accumulated),
    net >= 0 ? dr("ASSET_DISPOSAL_PROCEEDS", net) : cr("ASSET_DISPOSAL_PROCEEDS", -net),
    cr("FIXED_ASSET", input.netBookValue + input.accumulated),
    gain >= 0 ? cr("ASSET_DISPOSAL_GAIN_LOSS", gain) : dr("ASSET_DISPOSAL_GAIN_LOSS", -gain),
  ]);
}
/** A completed work order: repair expense against what is owed / paid for it. */
export const assetMaintenanceLines = (cost: number) => clean([dr("ASSET_MAINTENANCE_EXPENSE", cost), cr("ASSET_MAINTENANCE_PAYABLE", cost)]);

/** Last day of an asset depreciation period ("2026-11", "2026-Q4", "2026"). */
export function periodEndDate(periodKey: string): Date {
  const q = /^(\d{4})-Q([1-4])$/.exec(periodKey);
  if (q) return new Date(Date.UTC(Number(q[1]), Number(q[2]) * 3, 0));
  const m = /^(\d{4})-(\d{2})$/.exec(periodKey);
  if (m) return new Date(Date.UTC(Number(m[1]), Number(m[2]), 0));
  const y = /^(\d{4})$/.exec(periodKey);
  if (y) return new Date(Date.UTC(Number(y[1]), 11, 31));
  return new Date();
}
