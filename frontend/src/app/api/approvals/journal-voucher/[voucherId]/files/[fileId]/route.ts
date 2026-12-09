import { readVoucherFile } from "@/features/approvals/server/voucher-details.service";
import { apiHandler, parseId } from "@/lib/api/handler";

type Context = { params: Promise<{ voucherId: string; fileId: string }> };

/**
 * Multilayer Approval: opens a file of a pending journal voucher (its own attachment, or
 * the advance collection's files) in the browser, for the approver to verify. Files are
 * PDF / PNG / JPEG / WebP only, checked by content when uploaded.
 */
export const GET = apiHandler<Context>("configuration:read", async (_request, context, actor) => {
  const params = await context.params;
  const file = await readVoucherFile(actor, parseId(params.voucherId, "File"), parseId(params.fileId, "File"));
  return new Response(new Blob([new Uint8Array(file.bytes)], { type: file.mimeType }), {
    headers: {
      "Content-Type": file.mimeType,
      "Content-Length": String(file.bytes.byteLength),
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.originalName)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
});
