import { outletLedgerSummary } from "@/features/rtm/server/outlet-ledger.service";
import { get } from "@/features/rtm/server/routes";

/** One outlet for a period: opening, debit, credit, closing (?outletId&from&to). */
export const GET = get((actor, q) => outletLedgerSummary(actor, q));
