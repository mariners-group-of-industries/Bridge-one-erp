import { setRtmOfferActive } from "@/features/rtm/server/offer.service";
import { writeId } from "@/features/rtm/server/routes";

/** Active / Inactive switch of the list. */
export const PATCH = writeId((actor, id, body) => setRtmOfferActive(actor, id, body));
