import { placeGuestOrder } from "@/features/pos/server/pos-qr.service";
import { toErrorResponse } from "@/lib/api/handler";

type Ctx = { params: Promise<{ token: string }> };

/** POST: a guest sends an order from the table. It waits for staff to accept it (public, see ../route.ts). */
export async function POST(request: Request, { params }: Ctx) {
  try {
    const body = await request.json().catch(() => ({}));
    return Response.json({ data: await placeGuestOrder((await params).token, body) }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return toErrorResponse(error);
  }
}
