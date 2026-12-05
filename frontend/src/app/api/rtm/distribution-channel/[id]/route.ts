import { getChannel, saveChannel } from "@/features/rtm/server/masters.service";
import { getId, writeId } from "@/features/rtm/server/routes";

/** One channel with its items; PATCH edits it. */
export const GET = getId((actor, id) => getChannel(actor, id));
export const PATCH = writeId((actor, id, body) => saveChannel(actor, body, id));
