import { deleteVehicle, updateVehicle } from "@/features/sales/deliveries/services/vehicle.service";
import { apiHandler, ok, parseId } from "@/lib/api/handler";
import { denyUnless } from "@/lib/permissions/require";

const SALES_SETUP = "/configuration/sales-config/sales-setup";

type Context = { params: Promise<{ id: string }> };

/** PUT: Vehicle Edit (details and compartments). */
export const PUT = apiHandler<Context>("sales:write", async (request, { params }, actor) =>
  ok(await updateVehicle(actor, parseId((await params).id, "Vehicle"), await request.json().catch(() => null))),
);

/**
 * DELETE: removes the vehicle from lists and pickers (past deliveries keep it).
 * Only Sales Setup's Delete allows it: Sales Delivery users may add vehicles, not delete them.
 */
export const DELETE = apiHandler<Context>("sales:write", async (_request, { params }, actor) => {
  const denied = denyUnless(actor, SALES_SETUP, "delete");
  if (denied) return denied;
  return ok(await deleteVehicle(actor, parseId((await params).id, "Vehicle")));
});
