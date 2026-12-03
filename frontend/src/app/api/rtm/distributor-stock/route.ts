import { distributorStockReport } from "@/features/rtm/server/distributor-stock.service";
import { get } from "@/features/rtm/server/routes";

/** Distributor Stock (?from&to&customerGroupId&distributorId&itemId&aboveId&basePointId&routeId&marketId). */
export const GET = get((actor, q) => distributorStockReport(actor, q));
