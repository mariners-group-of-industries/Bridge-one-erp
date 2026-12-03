import { deliveryDistributors } from "@/features/rtm/server/delivery.service";
import { get } from "@/features/rtm/server/routes";

/** "Delivered By": distributors of the outlets in a base point / route / market. */
export const GET = get((actor, q) => deliveryDistributors(actor, q));
