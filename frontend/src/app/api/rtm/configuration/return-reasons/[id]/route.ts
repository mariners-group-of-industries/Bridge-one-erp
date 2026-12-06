import { updateReturnReason } from "@/features/rtm/server/return-reason.service";
import { writeId } from "@/features/rtm/server/routes";

export const PUT = writeId((actor, id, body) => updateReturnReason(actor, id, body));
