/** Home page finance: profit and loss, balances, top expenses and the 12-month trend. */

export const HOME_FINANCE_PERIODS = ["month", "year"] as const;
export type HomeFinancePeriod = (typeof HOME_FINANCE_PERIODS)[number];

export interface HomeFinance {
  period: { key: HomeFinancePeriod; from: string; to: string };
  profitAndLoss: { revenue: number; costOfSales: number; expense: number };
  balance: { cash: number; bank: number; inventory: number };
  account: { receivable: number; payable: number };
  /** Expenses other than cost of sales, per account, largest first. */
  topExpenses: { name: string; value: number }[];
  /** The 12 months up to today ("2026-11"). Purchases and sales are submitted documents; expense is the ledger. */
  trend: { month: string; purchase: number; sales: number; expense: number }[];
}
