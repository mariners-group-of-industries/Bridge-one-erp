import { directDeliveryForm } from "@/features/rtm/server/delivery.service";
import { get } from "@/features/rtm/server/routes";

/** Create Direct Delivery for one outlet (?outletId&date): priced items, offers and the distributor's stock. */
export const GET = get((actor, q) => directDeliveryForm(actor, q));
