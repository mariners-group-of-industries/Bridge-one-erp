import { ledgerOutlets } from "@/features/rtm/server/outlet-ledger.service";
import { get } from "@/features/rtm/server/routes";

/** The Outlet filter: every outlet the user can see (an SR: their Base Points only). */
export const GET = get((actor) => ledgerOutlets(actor));
