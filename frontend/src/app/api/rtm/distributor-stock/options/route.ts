import { distributorStockOptions } from "@/features/rtm/server/distributor-stock.service";
import { get } from "@/features/rtm/server/routes";

/** Filter choices for Distributor Stock: distributors, customer groups and items. */
export const GET = get((actor) => distributorStockOptions(actor));
