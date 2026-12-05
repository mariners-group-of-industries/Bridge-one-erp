import { getRtmOffer, saveRtmOffer } from "@/features/rtm/server/offer.service";
import { getId, writeId } from "@/features/rtm/server/routes";

/** One offer with its items / outlets. */
export const GET = getId((actor, id) => getRtmOffer(actor, id));
export const PATCH = writeId((actor, id, body) => saveRtmOffer(actor, body, id));
