import { saveOpeningStock } from "@/features/rtm/server/opening-stock.service";
import { write } from "@/features/rtm/server/routes";

/** Opening Stock Bulk Upload: POST { lines: [{ distributorId, itemId, qty, rate? }] } raises one "Opening stock" adjustment per distributor. */
export const POST = write((actor, body) => saveOpeningStock(actor, body), 201);
