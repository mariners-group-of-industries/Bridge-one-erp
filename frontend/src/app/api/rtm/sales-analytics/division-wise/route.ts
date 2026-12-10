import { divisionWiseReport } from "@/features/rtm/server/division-wise.service";
import { get } from "@/features/rtm/server/routes";

/** Division Wise Report (?officeId&from&to&aboveId&basePointId&routeId&marketId). */
export const GET = get((actor, q) => divisionWiseReport(actor, q));
