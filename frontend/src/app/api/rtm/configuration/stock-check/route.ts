import { addStockCheckItems, listStockCheckItems } from "@/features/rtm/server/stock-check.service";
import { get, write } from "@/features/rtm/server/routes";

/** Configuration › Stock Check Configuration: the items the SR counts at an outlet. */
export const GET = get((actor, q) => listStockCheckItems(actor, q.businessUnitId));
export const POST = write((actor, body) => addStockCheckItems(actor, body), 201);
