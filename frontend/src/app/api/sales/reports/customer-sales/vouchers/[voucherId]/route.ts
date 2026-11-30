import { salesJournalDetail } from "@/features/sales/reports/services/customer-sales.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

type Context = { params: Promise<{ voucherId: string }> };

/** GET: Account Journal Details of a voucher posted from a sales document. */
export const GET = apiHandler<Context>("sales:read", async (_request, context, actor) =>
  ok(await salesJournalDetail(actor, parseId((await context.params).voucherId, "Voucher"))),
);
