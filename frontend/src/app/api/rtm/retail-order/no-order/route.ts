import { markNoOrder } from "@/features/rtm/server/retail-order.service";
import { badRequest } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";

/**
 * "No Order": the outlet ordered nothing on the day. JSON, or multipart/form-data with
 * the JSON in `data` and the outlet photo in `image` (when the reason asks for one).
 */
export const POST = apiHandler("sales:write", async (request, _context, actor) => {
  if (!(request.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    return ok(await markNoOrder(actor, await request.json().catch(() => ({}))), 201);
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw badRequest("Expected a multipart/form-data upload.");
  }
  let body: unknown;
  try {
    body = JSON.parse(String(form.get("data") ?? "{}"));
  } catch {
    throw badRequest("The No Order details are not valid JSON.");
  }
  const file = form.get("image");
  if (file !== null && !(file instanceof File)) throw badRequest("The photo must be a file.");
  const image = file && file.size ? { name: file.name, type: file.type, size: file.size, bytes: new Uint8Array(await file.arrayBuffer()) } : undefined;
  return ok(await markNoOrder(actor, body, image), 201);
});
