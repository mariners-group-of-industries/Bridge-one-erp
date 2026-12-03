import { deleteVehicle, updateVehicle } from "@/features/sales/deliveries/services/vehicle.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

type Context = { params: Promise<{ id: string }> };

/** PUT: Vehicle Edit (details and compartments). */
export const PUT = apiHandler<Context>("sales:write", async (request, { params }, actor) =>
  ok(await updateVehicle(actor, parseId((await params).id, "Vehicle"), await request.json().catch(() => null))),
);

/** DELETE: removes the vehicle from lists and pickers (past deliveries keep it). */
export const DELETE = apiHandler<Context>("sales:write", async (_request, { params }, actor) =>
  ok(await deleteVehicle(actor, parseId((await params).id, "Vehicle"))),
);
