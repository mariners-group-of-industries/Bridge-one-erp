import { rtmSummaryReport } from "@/features/rtm/server/rtm-summary.service";
import { get } from "@/features/rtm/server/routes";

/** RTM Summary Report (?officeId&from&to&itemId&distributorId&aboveId&basePointId&routeId&marketId): per distributor orders, deliveries, returns, net sales and collection. */
export const GET = get((actor, q) => rtmSummaryReport(actor, q));
