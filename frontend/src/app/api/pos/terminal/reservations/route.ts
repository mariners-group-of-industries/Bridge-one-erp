import { createReservation, listReservations } from "@/features/pos/server/pos-reservations.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

/** GET ?counterId: today's and upcoming table bookings. */
export const GET = apiHandler("sales:read", async (request, _context, actor) =>
  ok(await listReservations(actor, parseId(new URL(request.url).searchParams.get("counterId") ?? "", "Counter"))),
);

/** POST { counterId, tableId?, guestName, mobile?, guests, reservedFor, durationMin, note? }: book a table. */
export const POST = apiHandler("sales:write", async (request, _context, actor) =>
  ok(await createReservation(actor, await request.json().catch(() => ({})))),
);
