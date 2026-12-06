import { returnReasonsForDelivery } from "@/features/rtm/server/return-reason.service";
import { get } from "@/features/rtm/server/routes";

/** The active return reasons of a delivery's business unit (?deliveryId), for the Return dialog. */
export const GET = get((actor, q) => returnReasonsForDelivery(actor, q.deliveryId));
