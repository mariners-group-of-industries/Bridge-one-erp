import { collectionSheet } from "@/features/rtm/server/collection.service";
import { get } from "@/features/rtm/server/routes";

/** Per outlet of a base point / route / market on one day: delivered, collected, rest, total due (?basePointId&routeId&marketId&srId&outletId&date). */
export const GET = get((actor, q) => collectionSheet(actor, q));
