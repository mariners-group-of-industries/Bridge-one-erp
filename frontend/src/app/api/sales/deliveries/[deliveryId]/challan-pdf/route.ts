import { deliveryChallanPdf } from "@/features/sales/deliveries/services/delivery-pdf";
import { apiHandler, parseId } from "@/lib/api/handler";

type Context = { params: Promise<{ deliveryId: string }> };

/** GET: the delivery challan as a PDF (?plain=1 without the letterhead, ?download=1 saves it instead of opening it). */
export const GET = apiHandler<Context>("sales:read", async (request, context, actor) => {
  const params = new URL(request.url).searchParams;
  const { number, bytes } = await deliveryChallanPdf(actor, parseId((await context.params).deliveryId, "Delivery"), !params.has("plain"));
  return new Response(Buffer.from(bytes), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `${params.has("download") ? "attachment" : "inline"}; filename="${encodeURIComponent(number)}.pdf"` },
  });
});
