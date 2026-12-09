import { deliveryReport } from "@/features/rtm/server/delivery-report.service";
import { get } from "@/features/rtm/server/routes";

/** Delivery Report (?from&to&aboveId&basePointId&routeId&marketId&srId): orders of the period with ordered and delivered qty / value. */
export const GET = get((actor, q) => deliveryReport(actor, q));
