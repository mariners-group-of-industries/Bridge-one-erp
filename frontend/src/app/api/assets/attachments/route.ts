import { addAssetAttachment, listAssetAttachments } from "@/features/assets/server/attachments";
import { badRequest } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";

/** GET ?entityType&entityId: the files attached to one asset record. */
export const GET = apiHandler("purchase:read", async (request, _context, actor) => {
  const q = new URL(request.url).searchParams;
  const entityType = q.get("entityType") ?? "";
  const entityId = q.get("entityId") ?? "";
  if (!entityType || !entityId) throw badRequest("entityType and entityId are required.");
  return ok(await listAssetAttachments(actor, entityType, entityId));
});

/** Upload one file: multipart/form-data with `file`, `entityType` and `entityId`. */
export const POST = apiHandler("purchase:write", async (request, _context, actor) => {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw badRequest("Expected a multipart/form-data upload.");
  }
  const file = form.get("file");
  const entityType = String(form.get("entityType") ?? "");
  const entityId = String(form.get("entityId") ?? "");
  if (!(file instanceof File)) throw badRequest("A file is required.");
  if (!entityType || !entityId) throw badRequest("entityType and entityId are required.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  return ok(await addAssetAttachment(actor, entityType, entityId, { name: file.name, type: file.type, size: bytes.byteLength, bytes }), 201);
});
