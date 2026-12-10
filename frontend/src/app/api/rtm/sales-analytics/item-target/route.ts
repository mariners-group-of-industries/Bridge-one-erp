import { itemTargetReport } from "@/features/rtm/server/item-target.service";
import { get } from "@/features/rtm/server/routes";

/** Item Wise Target & Achievement Report (?officeId&from&to&basis&aboveId&basePointId&routeId&marketId). */
export const GET = get((actor, q) => itemTargetReport(actor, q));
