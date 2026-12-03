import { cancelTransfer } from "@/features/rtm/server/stock.service";
import { writeId } from "@/features/rtm/server/routes";

/** Cancel a request that is not issued yet. */
export const POST = writeId((actor, id) => cancelTransfer(actor, id));
