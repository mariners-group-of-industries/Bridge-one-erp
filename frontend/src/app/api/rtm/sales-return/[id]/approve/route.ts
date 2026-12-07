import { decideReturn } from "@/features/rtm/server/return.service";
import { writeId } from "@/features/rtm/server/routes";

/** Branch Config › Damage Approval Required: approves a pending return. */
export const POST = writeId((actor, id, body) => decideReturn(actor, id, "approve", body));
