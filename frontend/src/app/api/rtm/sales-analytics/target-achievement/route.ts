import { targetAchievementReport } from "@/features/rtm/server/target-achievement.service";
import { get } from "@/features/rtm/server/routes";

/** Employee / Distributor Target VS Achievement (?officeId&basis&year&month&employeeId&distributorId&quantityWise&aboveId&basePointId&routeId&marketId). */
export const GET = get((actor, q) => targetAchievementReport(actor, q));
