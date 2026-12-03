import { cancelReturn } from "@/features/rtm/server/return.service";
import { writeId } from "@/features/rtm/server/routes";

/** Cancel a return made by mistake: the goods leave the distributor again. */
export const POST = writeId((actor, id) => cancelReturn(actor, id));
