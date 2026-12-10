import { computeAccountsDashboard } from "@/lib/accounting/accounts-service";
import { AppError } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { isPlaceInOrgScope, resolvePurchaseOrgScope } from "@/lib/purchase-store/governance";
import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import type { HomeFinance, HomeFinancePeriod } from "./finance.types";
import { tradingMonths } from "./overview.service";

const iso = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Finance figures for the home page, from the same ledger calculation as the
 * Accounts dashboard and scoped the same way (the top bar's business unit and
 * the user's org access).
 */
export async function getHomeFinance(actor: Actor, periodKey: HomeFinancePeriod): Promise<HomeFinance> {
  if (!actor.isMaster && !actor.permissions.has("accounts:read")) {
    throw new AppError(403, "FORBIDDEN", "Finance figures need access to Accounts.");
  }

  const [unitIds, orgScope, offices] = await Promise.all([
    scopedBusinessUnitIds(actor),
    resolvePurchaseOrgScope(actor),
    db().office.findMany({ select: { id: true, businessUnitId: true } }),
  ]);
  const allowed = offices
    .filter((o) => unitIds.includes(o.businessUnitId) && isPlaceInOrgScope(orgScope, { officeId: o.id, businessUnitId: o.businessUnitId }))
    .map((o) => o.id);

  const now = new Date();
  const from = periodKey === "year" ? new Date(Date.UTC(now.getUTCFullYear(), 0, 1)) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const [dash, trading] = await Promise.all([
    computeAccountsDashboard(db(), {
      allowedOfficeIds: actor.businessUnitScope ? allowed : null,
      businessUnitId: actor.businessUnitScope ?? null,
      fromDate: iso(from),
      toDate: iso(now),
    }),
    tradingMonths({ in: unitIds }),
  ]);

  const byMonth = new Map((trading ?? []).map((m) => [m.month, m]));
  return {
    period: { key: periodKey, from: iso(from), to: iso(now) },
    profitAndLoss: dash.profitAndLoss,
    balance: { cash: dash.cashAndEquivalent.cashInHand, bank: dash.cashAndEquivalent.cashAtBank, inventory: dash.inventory },
    account: { receivable: dash.accountBalance.accountsReceivable, payable: dash.accountBalance.accountsPayable },
    topExpenses: dash.expenseByAccount.slice(0, 8),
    trend: dash.trailingExpense.map(({ month, value }) => ({
      month,
      purchase: byMonth.get(month)?.purchases ?? 0,
      sales: byMonth.get(month)?.sales ?? 0,
      expense: value,
    })),
  };
}
