import { getHomeFinance } from "@/features/home/finance.service";
import { HOME_FINANCE_PERIODS, type HomeFinancePeriod } from "@/features/home/finance.types";
import { apiHandler, ok } from "@/lib/api/handler";

/** GET ?period=month|year: home page finance (profit and loss, balances, top expenses, 12-month trend). */
export const GET = apiHandler("sales:read", async (request, _context, actor) => {
  const requested = new URL(request.url).searchParams.get("period");
  const period: HomeFinancePeriod = (HOME_FINANCE_PERIODS as readonly string[]).includes(requested ?? "") ? (requested as HomeFinancePeriod) : "month";
  return ok(await getHomeFinance(actor, period));
});
