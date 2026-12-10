import { divisionWiseDetail } from "@/features/rtm/server/division-wise.service";
import { get } from "@/features/rtm/server/routes";

/** Division Wise Report details of one territory (?officeId&territoryId&kind=DISTRIBUTOR|PG|SOTO&from&to&aboveId&basePointId&routeId&marketId). */
export const GET = get((actor, q) => divisionWiseDetail(actor, q));
