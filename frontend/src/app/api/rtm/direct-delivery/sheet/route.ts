import { directDeliverySheet } from "@/features/rtm/server/delivery.service";
import { get } from "@/features/rtm/server/routes";

/** A market's outlets with that day's direct deliveries (?basePointId&routeId&marketId&srId&distributorId&date). */
export const GET = get((actor, q) => directDeliverySheet(actor, q));
