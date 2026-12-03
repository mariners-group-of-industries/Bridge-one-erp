import { markNoOrder } from "@/features/rtm/server/retail-order.service";
import { write } from "@/features/rtm/server/routes";

/** "No Order": the outlet ordered nothing on the day. */
export const POST = write((actor, body) => markNoOrder(actor, body), 201);
