import { rtmSalesReport } from "@/features/rtm/server/sales-analytics.service";
import { get } from "@/features/rtm/server/routes";

/** RTM Sales Reports (?reportType&officeId&from&to&customerGroupId&distributorId&itemId&basePointId&aboveId). */
export const GET = get((actor, q) => rtmSalesReport(actor, q));
