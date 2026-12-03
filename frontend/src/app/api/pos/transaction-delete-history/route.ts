import { transactionDeleteHistory } from "@/features/pos/server/pos-history.service";
import { apiHandler, ok } from "@/lib/api/handler";
import { badRequest } from "@/lib/api/errors";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** GET ?from&to[&deletedBy]: voided / deleted POS transactions, and who deleted any. */
export const GET = apiHandler("sales:read", async (request, _context, actor) => {
  const q = new URL(request.url).searchParams;
  const from = q.get("from") ?? "";
  const to = q.get("to") ?? "";
  if (!DATE.test(from) || !DATE.test(to)) throw badRequest("Choose a valid date range.");
  return ok(await transactionDeleteHistory(actor, { from, to, deletedBy: q.get("deletedBy")?.slice(0, 150) || undefined }));
});
