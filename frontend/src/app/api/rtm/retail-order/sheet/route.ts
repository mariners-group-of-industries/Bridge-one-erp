import { retailOrderSheet } from "@/features/rtm/server/retail-order.service";
import { get } from "@/features/rtm/server/routes";

/** Outlets of a base point / route / market with their order of the day (?date&basePointId&routeId&marketId&srId). */
export const GET = get((actor, q) => retailOrderSheet(actor, q));
