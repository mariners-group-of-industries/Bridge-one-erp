import { targetSheet } from "@/features/rtm/server/target-setup.service";
import { get } from "@/features/rtm/server/routes";

/** Create Target › View: saved targets for ?basedOn&targetType&month&assigneeId (Quantity) or &nodeId (Value). */
export const GET = get((actor, q) => targetSheet(actor, q));
