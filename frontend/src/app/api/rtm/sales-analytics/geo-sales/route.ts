import { geoSalesReport } from "@/features/rtm/server/geo-sales.service";
import { get } from "@/features/rtm/server/routes";

/** GEO Sales Report (?basePointId&routeId&marketId&outletId&date): a market's orders of the day with distance and time between them. */
export const GET = get((actor, q) => geoSalesReport(actor, q));
