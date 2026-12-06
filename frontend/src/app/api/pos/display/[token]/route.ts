import { displayBoard } from "@/features/pos/server/pos-display.service";
import { toErrorResponse } from "@/lib/api/handler";

/**
 * GET: the customer display board (preparing / ready order numbers) for a signed display link.
 * Public on purpose — the TV at the counter is not signed in; the link itself is the key
 * and the board shows nothing but order numbers.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    const board = await displayBoard((await params).token);
    return Response.json({ data: board }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return toErrorResponse(error);
  }
}
