import { setReservationStatus } from "@/features/pos/server/pos-reservations.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

/** PATCH { status: BOOKED | SEATED | CANCELLED | NO_SHOW }: seat, cancel or mark a no-show from the Bookings page. */
export const PATCH = apiHandler<{ params: Promise<{ id: string }> }>("sales:write", async (request, { params }, actor) =>
  ok(await setReservationStatus(actor, parseId((await params).id, "Reservation"), await request.json().catch(() => ({})))),
);
