import { openingStockItems } from "@/features/rtm/server/opening-stock-items";
import { get } from "@/features/rtm/server/routes";

/** Opening Stock Bulk Upload: item categories and the items that can be opening stock (Finished Goods or priced), with dealer price. */
export const GET = get((actor) => openingStockItems(actor));
