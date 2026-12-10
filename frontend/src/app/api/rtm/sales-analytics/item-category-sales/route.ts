import { itemCategorySalesReport } from "@/features/rtm/server/item-category-sales.service";
import { get } from "@/features/rtm/server/routes";

/** Item Category Wise Sales (?officeId&from&to&customerGroupId&categoryId&aboveId&basePointId&routeId&marketId). */
export const GET = get((actor, q) => itemCategorySalesReport(actor, q));
