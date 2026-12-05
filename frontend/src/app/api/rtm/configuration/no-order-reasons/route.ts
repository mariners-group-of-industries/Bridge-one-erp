import { createNoOrderReason, listNoOrderReasons } from "@/features/rtm/server/no-order-reason.service";
import { get, write } from "@/features/rtm/server/routes";

/** Configuration › Order Configuration: the No Order reasons of a business unit. */
export const GET = get((actor, q) => listNoOrderReasons(actor, q.businessUnitId));
export const POST = write((actor, body) => createNoOrderReason(actor, body), 201);
