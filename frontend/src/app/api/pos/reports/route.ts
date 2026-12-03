import { DATA_LOG_VIEW_BY, POS_REPORT_TABS, runPosReport, type PosReportTab } from "@/features/pos/server/pos-report-engine";
import { apiHandler, ok } from "@/lib/api/handler";
import { badRequest } from "@/lib/api/errors";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** GET ?tab&type&from&to[&businessUnitId][&counterId][&viewBy]: one POS report (columns, rows, totals). */
export const GET = apiHandler("sales:read", async (request, _context, actor) => {
  const q = new URL(request.url).searchParams;
  const from = q.get("from") ?? "";
  const to = q.get("to") ?? "";
  if (!DATE.test(from) || !DATE.test(to) || from > to) throw badRequest("Choose a valid date range.");
  if (Date.parse(to) - Date.parse(from) > 366 * 86400000) throw badRequest("Choose a period of at most one year.");
  const tab = q.get("tab") ?? "";
  if (!(POS_REPORT_TABS as readonly string[]).includes(tab)) throw badRequest("Choose a report.");
  const businessUnitId = q.get("businessUnitId") || undefined;
  const counterId = q.get("counterId") || undefined;
  if ((businessUnitId && !UUID.test(businessUnitId)) || (counterId && !UUID.test(counterId))) throw badRequest("Invalid filter.");
  const viewBy = q.get("viewBy") || undefined;
  if (viewBy && viewBy !== "DETAIL" && !(DATA_LOG_VIEW_BY as readonly string[]).includes(viewBy)) throw badRequest("Invalid view.");
  return ok(
    await runPosReport(actor, {
      tab: tab as PosReportTab,
      type: q.get("type") ?? "",
      from,
      to,
      businessUnitId,
      counterId,
      viewBy: viewBy as (typeof DATA_LOG_VIEW_BY)[number] | "DETAIL" | undefined,
    }),
  );
});
