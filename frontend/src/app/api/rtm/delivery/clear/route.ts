import { deliverOrders } from "@/features/rtm/server/sales.service";
import { write } from "@/features/rtm/server/routes";

/** "Clear Order": delivers everything open on the ticked orders, one delivery each. */
export const POST = write((actor, body) => deliverOrders(actor, body));
