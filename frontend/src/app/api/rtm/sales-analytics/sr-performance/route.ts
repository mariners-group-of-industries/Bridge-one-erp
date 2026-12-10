import { srPerformanceReport } from "@/features/rtm/server/sr-performance.service";
import { get } from "@/features/rtm/server/routes";

/** SR Performance Daily Report (?officeId&date&aboveId&basePointId&routeId&marketId): each sales force member's day. */
export const GET = get((actor, q) => srPerformanceReport(actor, q));
