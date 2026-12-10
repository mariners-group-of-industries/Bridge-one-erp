import { itemOrderStatusReport } from "@/features/rtm/server/item-order-status.service";
import { get } from "@/features/rtm/server/routes";

/** Item Wise Order Status Report (?officeId&from&to&aboveId&basePointId&routeId&marketId). */
export const GET = get((actor, q) => itemOrderStatusReport(actor, q));
