import { deleteVehicle } from "@/features/sales/deliveries/services/vehicle.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";

/** DELETE: removes the vehicle from lists and pickers (past deliveries keep it). */
export const DELETE = apiHandler<{ params: Promise<{ id: string }> }>("sales:write", async (_request, { params }, actor) =>
  ok(await deleteVehicle(actor, parseId((await params).id, "Vehicle"))),
);
