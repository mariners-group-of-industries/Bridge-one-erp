import { ledgerOutlets } from "@/features/rtm/server/outlet-ledger.service";
import { get } from "@/features/rtm/server/routes";

/** The Outlet filter: outlets under a Sales Setup node, or all outlets (?basePointId&routeId&marketId&aboveId). */
export const GET = get((actor, q) => ledgerOutlets(actor, q));
