import { previewRetailOrder } from "@/features/rtm/server/retail-order.service";
import { write } from "@/features/rtm/server/routes";

/** "Apply Offer": prices the delivery with its offers without saving it. */
export const POST = write((actor, body) => previewRetailOrder(actor, body));
