import { deleteNoOrderReason, updateNoOrderReason } from "@/features/rtm/server/no-order-reason.service";
import { removeId, writeId } from "@/features/rtm/server/routes";

export const PUT = writeId((actor, id, body) => updateNoOrderReason(actor, id, body));
export const DELETE = removeId((actor, id) => deleteNoOrderReason(actor, id));
