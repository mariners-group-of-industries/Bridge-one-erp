import { deliverySheet } from "@/features/rtm/server/delivery.service";
import { get } from "@/features/rtm/server/routes";

/** Delivery list (?deliveryType=ORDER|DIRECT&basePointId&routeId&marketId&srId&distributorId&status&from&to). */
export const GET = get((actor, q) => deliverySheet(actor, q));
