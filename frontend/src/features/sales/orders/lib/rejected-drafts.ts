import { db } from "@/lib/prisma/client";

/**
 * Draft orders whose latest step was a rejection in Multilayer Approval (or on the order):
 * a rejected order goes back to Draft for editing, but the list shows it as Rejected
 * until it is changed or sent for approval again.
 */
export async function rejectedDrafts(ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const events = await db().salesOrderEvent.findMany({
    where: { orderId: { in: ids } },
    orderBy: { createdAt: "desc" },
    select: { orderId: true, action: true },
  });
  const latest = new Map<string, string>();
  for (const event of events) if (!latest.has(event.orderId)) latest.set(event.orderId, event.action);
  return new Set(ids.filter((id) => latest.get(id) === "REJECTED"));
}
