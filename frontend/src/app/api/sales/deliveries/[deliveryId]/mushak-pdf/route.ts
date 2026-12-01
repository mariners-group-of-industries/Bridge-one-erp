import { deliveryMushakPdf } from "@/features/sales/deliveries/services/delivery-pdf";
import { apiHandler, parseId } from "@/lib/api/handler";

type Context = { params: Promise<{ deliveryId: string }> };

/** GET: Mushak 6.3 (NBR tax challan) as a PDF (?download=1 saves it instead of opening it). */
export const GET = apiHandler<Context>("sales:read", async (request, context, actor) => {
  const params = new URL(request.url).searchParams;
  const { number, bytes } = await deliveryMushakPdf(actor, parseId((await context.params).deliveryId, "Delivery"));
  return new Response(Buffer.from(bytes), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `${params.has("download") ? "attachment" : "inline"}; filename="Mushak-6.3-${encodeURIComponent(number)}.pdf"` },
  });
});
