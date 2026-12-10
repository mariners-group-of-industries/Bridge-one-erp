import { geoSalesOutlets } from "@/features/rtm/server/geo-sales.service";
import { get } from "@/features/rtm/server/routes";

/** The GEO Sales Report Outlet filter: outlets of a market (?basePointId&routeId&marketId). */
export const GET = get((actor, q) => geoSalesOutlets(actor, q));
