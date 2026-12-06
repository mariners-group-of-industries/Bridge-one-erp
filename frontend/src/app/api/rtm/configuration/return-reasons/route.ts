import { createReturnReason, listReturnReasons } from "@/features/rtm/server/return-reason.service";
import { get, write } from "@/features/rtm/server/routes";

/** Configuration › Return Reason Setup: the Sales Return reasons of a business unit. */
export const GET = get((actor, q) => listReturnReasons(actor, q.businessUnitId));
export const POST = write((actor, body) => createReturnReason(actor, body), 201);
