import { createReturn, deliveryReturns } from "@/features/rtm/server/return.service";
import { get, write } from "@/features/rtm/server/routes";

/** The returns of one delivery (?deliveryId); POST takes goods back against a delivery. */
export const GET = get((actor, q) => deliveryReturns(actor, q.deliveryId));
export const POST = write((actor, body) => createReturn(actor, body), 201);
