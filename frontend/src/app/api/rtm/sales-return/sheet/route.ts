import { returnSheet } from "@/features/rtm/server/return.service";
import { get } from "@/features/rtm/server/routes";

/** A day's deliveries with what can still come back (?deliveryType&basePointId&routeId&marketId&srId&distributorId&date). */
export const GET = get((actor, q) => returnSheet(actor, q));
