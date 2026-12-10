import { srMonthlyReport } from "@/features/rtm/server/sr-performance.service";
import { get } from "@/features/rtm/server/routes";

/** SR Performance Monthly Report (?officeId&from&to&aboveId&basePointId&routeId&marketId): each sales force member's period. */
export const GET = get((actor, q) => srMonthlyReport(actor, q));
