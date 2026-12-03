import { clearNoOrder } from "@/features/rtm/server/retail-order.service";
import { removeId } from "@/features/rtm/server/routes";

/** Undo "No Order": the outlet is Pending again. */
export const DELETE = removeId((actor, id) => clearNoOrder(actor, id));
