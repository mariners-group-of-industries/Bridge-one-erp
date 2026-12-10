import { rankingReport } from "@/features/rtm/server/ranking.service";
import { get } from "@/features/rtm/server/routes";

/** Ranking Report (?officeId&by&rankBy&from&to&compareFrom&compareTo&distributorId&aboveId&basePointId&routeId&marketId). */
export const GET = get((actor, q) => rankingReport(actor, q));
