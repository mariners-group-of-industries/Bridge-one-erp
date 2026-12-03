import { tourPlanMonthList } from "@/features/rtm/server/field.service";
import { get } from "@/features/rtm/server/routes";

/** Tour Plan Setup list (?year&month): employees with a tour plan in the month. */
export const GET = get((actor, q) => tourPlanMonthList(actor, q));
