import { rtmOfferOptions } from "@/features/rtm/server/offer.service";
import { get } from "@/features/rtm/server/routes";

/** Layers, outlet groups, categories and items for the offer forms. */
export const GET = get((actor) => rtmOfferOptions(actor));
