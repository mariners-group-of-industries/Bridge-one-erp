import { listBatchItemIds } from "@/features/configuration/entity-master-data/item/server/item.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** Ids of batch-tracked items, for the batch icon shown wherever an item is picked. */
export const GET = apiHandler("configuration:read", async (_request, _context, actor) =>
  ok(await listBatchItemIds(actor)),
);
