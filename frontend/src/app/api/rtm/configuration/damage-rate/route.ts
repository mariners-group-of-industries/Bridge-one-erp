import { listDamageRates, saveDamageRates } from "@/features/rtm/server/damage-rate.service";
import { get, write } from "@/features/rtm/server/routes";

/** Configuration › Damage Rate: each item's damage rate in a business unit. */
export const GET = get((actor, q) => listDamageRates(actor, q.businessUnitId));
export const PUT = write((actor, body) => saveDamageRates(actor, body));
