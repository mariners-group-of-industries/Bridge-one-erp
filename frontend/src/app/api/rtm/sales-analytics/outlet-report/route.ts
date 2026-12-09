import { outletReport } from "@/features/rtm/server/geo-sales.service";
import { get } from "@/features/rtm/server/routes";

/** Outlet Report (?basePointId&routeId&marketId&outletId&date): each outlet of a market with its order, No Order or pending on the date. */
export const GET = get((actor, q) => outletReport(actor, q));
