import { listCashMemoSheet, listEmployeeCashMemos, saveEmployeeCashMemos } from "@/features/rtm/server/cash-memo.service";
import { get, write } from "@/features/rtm/server/routes";

/** RTM Employee Cash Memos (?year&month&targetType, or ?sheet=1&year&month&targetType&salesPersonId&search). */
export const GET = get((actor, q) => (q.sheet === "1" ? listCashMemoSheet(actor, q) : listEmployeeCashMemos(actor, q)));

export const POST = write((actor, body) => saveEmployeeCashMemos(actor, body), 201);
