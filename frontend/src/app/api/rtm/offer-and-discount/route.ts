import { listRtmOffers, saveRtmOffer } from "@/features/rtm/server/offer.service";
import { get, write } from "@/features/rtm/server/routes";

/** Offer & Discount list of one tab (?kind=SPECIAL|PRODUCT|OFFER, layerId, nodeId, status, from, to). */
export const GET = get((actor, q) => listRtmOffers(actor, q));
export const POST = write((actor, body) => saveRtmOffer(actor, body), 201);
