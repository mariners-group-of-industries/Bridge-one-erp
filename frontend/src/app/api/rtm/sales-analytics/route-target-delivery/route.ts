import { routeTargetDeliveryReport } from "@/features/rtm/server/route-target-delivery.service";
import { get } from "@/features/rtm/server/routes";

/** Route Wise Target & Delivery Report (?officeId&year&month&aboveId&basePointId&routeId&marketId). */
export const GET = get((actor, q) => routeTargetDeliveryReport(actor, q));
