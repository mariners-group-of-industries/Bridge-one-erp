import { deliveryPrintContext } from "@/features/sales/deliveries/services/delivery-pdf";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

type Context = { params: Promise<{ deliveryId: string }> };

/** GET: letterhead and signers (sales force, issuer) for a delivery's print pages. */
export const GET = apiHandler<Context>("sales:read", async (_request, context, actor) =>
  ok(await deliveryPrintContext(actor, parseId((await context.params).deliveryId, "Delivery"))),
);
