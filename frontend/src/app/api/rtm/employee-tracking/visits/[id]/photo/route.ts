import { visitPhoto } from "@/features/rtm/server/field-day.service";
import { unitIds } from "@/features/rtm/server/common";
import { notFound } from "@/lib/api/errors";
import { apiHandler, parseId } from "@/lib/api/handler";

/** The selfie taken at a check-in / check-out (Employee Tracking). */
export const GET = apiHandler<{ params: Promise<{ id: string }> }>("sales:read", async (_request, { params }, actor) => {
  const photo = await visitPhoto(parseId((await params).id, "Visit"), await unitIds(actor));
  if (!photo) throw notFound("Selfie");
  return new Response(Buffer.from(photo.bytes), { headers: { "Content-Type": photo.mimeType, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" } });
});
