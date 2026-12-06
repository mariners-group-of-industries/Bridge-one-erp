import { readOpeningStockSheet } from "@/features/rtm/server/opening-stock.service";
import { apiHandler, ok } from "@/lib/api/handler";
import { badRequest } from "@/lib/api/errors";

/** POST multipart { file (.xlsx) }: the filled Opening Stock sheet read into rows for the screen; nothing is saved. */
export const POST = apiHandler("sales:write", async (request, _c, actor) => {
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) throw badRequest("Choose the Excel file to upload.");
  if (file.size > 10 * 1024 * 1024) throw badRequest("The file is larger than 10 MB.");
  return ok(await readOpeningStockSheet(actor, new Uint8Array(await file.arrayBuffer())));
});
