import { channelOptions } from "@/features/rtm/server/masters.service";
import { get } from "@/features/rtm/server/routes";

/** Category tree and items for Distribution Channel Setup. */
export const GET = get((actor) => channelOptions(actor));
