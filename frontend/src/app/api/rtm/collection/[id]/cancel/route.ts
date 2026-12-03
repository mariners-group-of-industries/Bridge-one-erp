import { cancelCollection } from "@/features/rtm/server/collection.service";
import { writeId } from "@/features/rtm/server/routes";

/** Cancel a collection taken by mistake: the outlet owes that amount again. */
export const POST = writeId((actor, id) => cancelCollection(actor, id));
