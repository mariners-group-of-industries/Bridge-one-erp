import { channelOrderDeliveryReport } from "@/features/rtm/server/channel-order-delivery.service";
import { get } from "@/features/rtm/server/routes";

/** Channel Wise Order Vs Delivery Report (?officeId&from&to&aboveId&basePointId&routeId&marketId): per distributor and outlet channel. */
export const GET = get((actor, q) => channelOrderDeliveryReport(actor, q));
