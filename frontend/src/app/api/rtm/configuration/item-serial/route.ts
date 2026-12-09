import { listItemSerials, saveItemSerials } from "@/features/rtm/server/item-serial.service";
import { get, write } from "@/features/rtm/server/routes";

/** Item Serial Maintain: the unit's items in serial order (?businessUnitId). PUT saves the whole order. */
export const GET = get((actor, q) => listItemSerials(actor, q.businessUnitId));
export const PUT = write((actor, body) => saveItemSerials(actor, body));
