import { describe, expect, it } from "vitest";
import { checkApiAccess } from "@/lib/permissions/api-rules";
import { grantsFromList, permissionKey } from "@/lib/permissions/registry";
import { denyUnless } from "@/lib/permissions/require";
import type { Actor } from "@/lib/auth/actor";
import fs from "node:fs";
import path from "node:path";

const SALES_SETUP = "/configuration/sales-config/sales-setup";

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

describe("Vehicle delete", () => {
  const VEHICLE = "/api/sales/vehicles/00000000-0000-4000-8000-000000000000";
  const actor = (grants: ReturnType<typeof grantsFromList>): Actor => ({ id: "u1", role: "STAFF", isMaster: false, permissions: new Set(), companyScope: [], via: "session", grants });

  it("needs Sales Setup's Delete: Sales Delivery's Delete (e.g. a delivery clerk) is not enough", () => {
    const clerk = grantsFromList(keys("/sales/deliveries", ["view", "create", "edit", "delete", "approve"]));
    // The route lets delivery users through (vehicle edit), the handler then refuses the delete.
    expect(allowed(clerk, "DELETE", VEHICLE)).toBe(true);
    expect(denyUnless(actor(clerk), SALES_SETUP, "delete")?.status).toBe(403);
    const setup = grantsFromList(keys(SALES_SETUP, ["view", "delete"]));
    expect(allowed(setup, "DELETE", VEHICLE)).toBe(true);
    expect(denyUnless(actor(setup), SALES_SETUP, "delete")).toBeNull();
  });

  it("the route itself checks Sales Setup's Delete", () => {
    const route = fs.readFileSync(path.join(process.cwd(), "src/app/api/sales/vehicles/[id]/route.ts"), "utf8");
    expect(route).toContain(`const SALES_SETUP = "${SALES_SETUP}"`);
    expect(route).toContain(`denyUnless(actor, SALES_SETUP, "delete")`);
  });
});
