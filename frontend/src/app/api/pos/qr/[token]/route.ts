import { guestMenu } from "@/features/pos/server/pos-qr.service";
import { toErrorResponse } from "@/lib/api/handler";

type Ctx = { params: Promise<{ token: string }> };

/**
 * GET: the menu for a table's QR code. Public on purpose — guests are not signed in; the
 * signed token in the QR code names the counter and table, and the menu shows only names and prices.
 */
export async function GET(_request: Request, { params }: Ctx) {
  try {
    return Response.json({ data: await guestMenu((await params).token) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return toErrorResponse(error);
  }
}
