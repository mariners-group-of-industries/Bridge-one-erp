import { rtmSalesReportOptions } from "@/features/rtm/server/sales-analytics.service";
import { get } from "@/features/rtm/server/routes";

/** Customer Group, Customer Name (distributors) and Item lists for the picked office (?officeId). */
export const GET = get((actor) => rtmSalesReportOptions(actor));
