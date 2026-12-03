import { describe, expect, it } from "vitest";
import { checkApiAccess } from "@/lib/permissions/api-rules";
import { grantsFromList, permissionKey } from "@/lib/permissions/registry";

const keys = (page: string, actions: string[]) => actions.map((a) => permissionKey(page, a as "view"));
const allowed = (grants: ReturnType<typeof grantsFromList>, method: string, path: string) => checkApiAccess(grants, method, path).allowed;

describe("Vehicle Create from the delivery form", () => {
  it("is open to whoever can create Sales Deliveries, without Sales Setup", () => {
    const deliveryClerk = grantsFromList(keys("/sales/deliveries", ["view", "create"]));
    expect(allowed(deliveryClerk, "GET", "/api/sales/vehicles")).toBe(true);
    expect(allowed(deliveryClerk, "POST", "/api/sales/vehicles")).toBe(true);
    // Viewing deliveries only is not enough to add a vehicle.
    const viewer = grantsFromList(keys("/sales/deliveries", ["view"]));
    expect(allowed(viewer, "POST", "/api/sales/vehicles")).toBe(false);
    // Sales Setup's own Create still works.
    expect(allowed(grantsFromList(keys("/configuration/sales-config/sales-setup", ["view", "create"])), "POST", "/api/sales/vehicles")).toBe(true);
  });
});

describe("Vehicles tab", () => {
  it("lists for delivery viewers and deletes with Sales Delivery's Delete", () => {
    const clerk = grantsFromList(keys("/sales/deliveries", ["view", "create", "delete"]));
    expect(allowed(clerk, "GET", "/api/sales/vehicles/list")).toBe(true);
    expect(allowed(clerk, "DELETE", "/api/sales/vehicles/00000000-0000-4000-8000-000000000000")).toBe(true);
    expect(allowed(grantsFromList(keys("/sales/deliveries", ["view", "edit"])), "PUT", "/api/sales/vehicles/00000000-0000-4000-8000-000000000000")).toBe(true);
    const noDelete = grantsFromList(keys("/sales/deliveries", ["view", "create"]));
    expect(allowed(noDelete, "PUT", "/api/sales/vehicles/00000000-0000-4000-8000-000000000000")).toBe(false);
    expect(allowed(noDelete, "DELETE", "/api/sales/vehicles/00000000-0000-4000-8000-000000000000")).toBe(false);
  });
});
