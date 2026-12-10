import { routeCollectionReport } from "@/features/rtm/server/route-collection.service";
import { get } from "@/features/rtm/server/routes";

/** Route Wise Collection (?officeId&srId&routeId&marketId&from&to). */
export const GET = get((actor, q) => routeCollectionReport(actor, q));
