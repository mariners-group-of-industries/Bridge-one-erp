import { deleteRtmOfferAttachment, readRtmOfferAttachment, setRtmOfferAttachment } from "@/features/rtm/server/offer.service";
import { validateAttachment } from "@/features/configuration/entity-master-data/supplier/server/supplier.service";
import { badRequest } from "@/lib/api/errors";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

type Context = { params: Promise<{ id: string }> };

/** The offer's attachment (shown inline: images and PDFs open in the browser). */
export const GET = apiHandler("sales:read", async (_request, context: Context, actor) => {
  const file = await readRtmOfferAttachment(actor, parseId((await context.params).id, "Offer"));
  return new Response(Buffer.from(file.bytes), {
    headers: {
      "Content-Type": file.mimeType,
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.originalName)}`,
      "X-Content-Type-Options": "nosniff",
    },
  });
});

/** POST multipart { file }: PDF, PNG, JPEG or WebP, 5 MB at most. Replaces the old one. */
export const POST = apiHandler("sales:write", async (request, context: Context, actor) => {
  const id = parseId((await context.params).id, "Offer");
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw badRequest("Expected a multipart/form-data upload.");
  }
  const file = form.get("file");
  if (!(file instanceof File)) throw badRequest("A file is required.");
  validateAttachment({ name: file.name, type: file.type, size: file.size });
  const bytes = new Uint8Array(await file.arrayBuffer());
  return ok(await setRtmOfferAttachment(actor, id, { name: file.name, type: file.type, size: bytes.byteLength, bytes }), 201);
});

export const DELETE = apiHandler("sales:write", async (_request, context: Context, actor) => {
  await deleteRtmOfferAttachment(actor, parseId((await context.params).id, "Offer"));
  return ok(null);
});
