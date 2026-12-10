import { dateWiseSalesReport } from "@/features/rtm/server/date-wise-sales.service";
import { get } from "@/features/rtm/server/routes";

/** Date Wise Sales Report (?officeId&from&to&aboveId&basePointId&routeId&marketId): per day sales, with target, MTD, TWD, DWD, achievement and RADT. */
export const GET = get((actor, q) => dateWiseSalesReport(actor, q));
