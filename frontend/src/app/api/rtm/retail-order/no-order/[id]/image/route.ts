import { readNoOrderImage } from "@/features/rtm/server/retail-order.service";
import { apiHandler, parseId } from "@/lib/api/handler";

type Context = { params: Promise<{ id: string }> };

/** The outlet photo taken with a No Order (shown inline). */
export const GET = apiHandler("sales:read", async (_request, context: Context, actor) => {
  const file = await readNoOrderImage(actor, parseId((await context.params).id, "No Order"));
  return new Response(Buffer.from(file.bytes), {
    headers: {
      "Content-Type": file.mimeType,
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.originalName)}`,
      "X-Content-Type-Options": "nosniff",
    },
  });
});
