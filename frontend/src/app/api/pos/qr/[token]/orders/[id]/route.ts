import { guestOrderStatus } from "@/features/pos/server/pos-qr.service";
import { parseId, toErrorResponse } from "@/lib/api/handler";

type Ctx = { params: Promise<{ token: string; id: string }> };

/** GET: where the guest's order is (waiting, accepted + kitchen progress, declined). Only the table that sent it may look. */
export async function GET(_request: Request, { params }: Ctx) {
  try {
    const { token, id } = await params;
    return Response.json({ data: await guestOrderStatus(token, parseId(id, "Order")) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return toErrorResponse(error);
  }
}
