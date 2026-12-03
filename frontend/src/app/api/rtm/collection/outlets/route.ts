import { collectionOutlets } from "@/features/rtm/server/collection.service";
import { get } from "@/features/rtm/server/routes";

/** The Outlet filter: outlets of a base point / route / market. */
export const GET = get((actor, q) => collectionOutlets(actor, q));
