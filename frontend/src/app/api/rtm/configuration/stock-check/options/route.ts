import { stockCheckOptions } from "@/features/rtm/server/stock-check.service";
import { get } from "@/features/rtm/server/routes";

/** Category tree and items for the Stock Check picker. */
export const GET = get((actor, q) => stockCheckOptions(actor, q.businessUnitId));
