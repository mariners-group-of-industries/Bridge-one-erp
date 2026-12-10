import { itemOrderDeliveryReport } from "@/features/rtm/server/item-order-delivery.service";
import { get } from "@/features/rtm/server/routes";

/** Item Wise Order & Delivery Report (?officeId&from&to&itemId&distributorId&distributorWise&outletWise&aboveId&basePointId&routeId&marketId). */
export const GET = get((actor, q) => itemOrderDeliveryReport(actor, q));
