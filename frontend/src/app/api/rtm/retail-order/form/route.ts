import { retailOrderForm } from "@/features/rtm/server/retail-order.service";
import { get } from "@/features/rtm/server/routes";

/** Create Retail Order for one outlet (?outletId&date): priced items, offers, sales force. */
export const GET = get((actor, q) => retailOrderForm(actor, q));
