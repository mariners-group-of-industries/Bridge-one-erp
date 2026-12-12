import { createReservation, listBookings } from "@/features/pos/server/pos-reservations.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** GET ?from&to[&status][&counterId]: table bookings of the period, with counters and tables (ERP Bookings page). */
export const GET = apiHandler("sales:read", async (request, _context, actor) => {
  const q = new URL(request.url).searchParams;
  return ok(
    await listBookings(actor, {
      from: q.get("from") ?? "",
      to: q.get("to") ?? "",
      status: q.get("status") || undefined,
      counterId: q.get("counterId") || undefined,
    }),
  );
});

/** POST { counterId, tableId?, guestName, mobile?, guests, reservedFor, durationMin, note? }: book a table. */
export const POST = apiHandler("sales:write", async (request, _context, actor) =>
  ok(await createReservation(actor, await request.json().catch(() => ({})))),
);
