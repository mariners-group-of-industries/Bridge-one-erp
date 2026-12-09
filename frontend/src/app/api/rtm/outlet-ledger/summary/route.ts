import { outletLedgerSummary } from "@/features/rtm/server/outlet-ledger.service";
import { get } from "@/features/rtm/server/routes";

/** Per outlet of an area (or one outlet) for a period: opening, debit, credit, closing (?basePointId&routeId&marketId&aboveId&outletId&from&to). */
export const GET = get((actor, q) => outletLedgerSummary(actor, q));
