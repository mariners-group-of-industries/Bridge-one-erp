import { listTransfers } from "@/features/rtm/server/stock.service";
import { get } from "@/features/rtm/server/routes";

/** Transfers to issue (approved) and issued (?senderId&from&to; status APPROVED, COMPLETED or both). */
export const GET = get((actor, q) => listTransfers(actor, { ...q, status: q.status === "APPROVED" || q.status === "COMPLETED" ? q.status : "APPROVED,COMPLETED" }));
