import { PURCHASE_BASES, posPurchaseReport, type PurchaseBasis } from "@/features/pos/server/pos-history.service";
import { apiHandler, ok } from "@/lib/api/handler";
import { badRequest } from "@/lib/api/errors";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** GET ?basedOn&view&from&to[&businessUnitId]: purchase orders, receipts or returns. */
export const GET = apiHandler("sales:read", async (request, _context, actor) => {
  const q = new URL(request.url).searchParams;
  const from = q.get("from") ?? "";
  const to = q.get("to") ?? "";
  if (!DATE.test(from) || !DATE.test(to) || from > to) throw badRequest("Choose a valid date range.");
  const basedOn = q.get("basedOn") ?? "";
  if (!(PURCHASE_BASES as readonly string[]).includes(basedOn)) throw badRequest("Choose what the report is based on.");
  const businessUnitId = q.get("businessUnitId") || undefined;
  if (businessUnitId && !UUID.test(businessUnitId)) throw badRequest("Invalid business unit.");
  return ok(await posPurchaseReport(actor, { basedOn: basedOn as PurchaseBasis, view: q.get("view") === "ITEM" ? "ITEM" : "DOCUMENT", from, to, businessUnitId }));
});
