import { deleteAssetAttachment, readAssetAttachment } from "@/features/assets/server/attachments";
import { apiHandler, noContent, parseId } from "@/lib/api/handler";

type Context = { params: Promise<{ attachmentId: string }> };

/** Streams the file through the API so access stays authorised. */
export const GET = apiHandler("purchase:read", async (_request, context: Context, actor) => {
  const id = parseId((await context.params).attachmentId, "Attachment");
  const file = await readAssetAttachment(actor, id);
  return new Response(new Blob([new Uint8Array(file.bytes)], { type: file.mimeType }), {
    headers: {
      "Content-Type": file.mimeType,
      "Content-Length": String(file.bytes.byteLength),
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.originalName)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
});

export const DELETE = apiHandler("purchase:write", async (_request, context: Context, actor) => {
  await deleteAssetAttachment(actor, parseId((await context.params).attachmentId, "Attachment"));
  return noContent();
});
