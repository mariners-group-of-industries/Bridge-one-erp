import { listVehicleRows } from "@/features/sales/deliveries/services/vehicle.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** GET /api/sales/vehicles/list[?businessUnitId]: the Vehicles list with who added each and its deliveries. */
export const GET = apiHandler("sales:read", async (request, _context, actor) =>
  ok(await listVehicleRows(actor, new URL(request.url).searchParams.get("businessUnitId") ?? undefined)),
);
