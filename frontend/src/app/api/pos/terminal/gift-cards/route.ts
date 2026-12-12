import { DEVICE_HEADER } from "@/features/pos/server/pos-devices.service";
import { giftCardByCode, issueGiftCard } from "@/features/pos/server/pos-giftcards.service";
import { badRequest } from "@/lib/api/errors";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

/** GET ?counterId&code: a gift card's balance. */
export const GET = apiHandler("sales:read", async (request, _context, actor) => {
  const q = new URL(request.url).searchParams;
  const code = (q.get("code") ?? "").trim();
  if (!code) throw badRequest("Enter the gift card code.");
  return ok(await giftCardByCode(actor, parseId(q.get("counterId") ?? "", "Counter"), code));
});

/** POST { counterId, amount, paymentMethod, code?, customerName?, customerMobile?, expiresOn? }: sell a gift card. */
export const POST = apiHandler("sales:write", async (request, _context, actor) =>
  ok(await issueGiftCard(actor, await request.json().catch(() => ({})), request.headers.get(DEVICE_HEADER))),
);
