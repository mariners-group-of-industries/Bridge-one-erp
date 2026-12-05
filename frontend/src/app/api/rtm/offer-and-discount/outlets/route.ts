import { searchOfferOutlets } from "@/features/rtm/server/offer.service";
import { get } from "@/features/rtm/server/routes";

/** Outlet Setup of a Special Discount (?q=3+ letters, or ?channelId for a whole outlet group). */
export const GET = get((actor, q) => searchOfferOutlets(actor, q));
