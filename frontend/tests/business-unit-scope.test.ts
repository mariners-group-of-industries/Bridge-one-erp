import { describe, expect, it } from "vitest";
import { businessUnitCookie } from "@/lib/auth/business-unit-scope";
import { employeeScope, officeScope } from "@/features/hrm/shared/hr-access";
import { canSeeOffice, officeFilter, type Actor } from "@/lib/auth/actor";

const BU = "492c38ed-09e7-4b99-b62e-9401287f5f38";
const req = (cookie?: string) => new Request("http://localhost/api/x", { headers: cookie ? { cookie } : {} });
const actor = (extra: Partial<Actor> = {}): Actor => ({ id: "u", role: "STAFF", isMaster: false, permissions: new Set(), companyScope: "ALL", ...extra });

describe("business unit switcher scope", () => {
  it("reads the switcher cookie and ignores malformed values", () => {
    expect(businessUnitCookie(req(`a=1; erp_bu=${BU}; b=2`))).toBe(BU);
    expect(businessUnitCookie(req("erp_bu=not-a-uuid"))).toBeNull();
    expect(businessUnitCookie(req("erp_bu=' OR 1=1"))).toBeNull();
    // "all" is an explicit All Business Units choice; no cookie means nothing chosen yet (default unit).
    expect(businessUnitCookie(req("erp_bu=all"))).toBeNull();
    expect(businessUnitCookie(req())).toBeUndefined();
    expect(businessUnitCookie(req("a=1"))).toBeUndefined();
    expect(businessUnitCookie(req("erp_bu="))).toBeUndefined();
  });

  it("limits HR office and employee scope to the chosen unit", () => {
    expect(officeScope(actor())).toEqual({});
    expect(employeeScope(actor())).toEqual({});
    expect(officeScope(actor({ businessUnitScope: BU }))).toEqual({ businessUnitId: BU });
    expect(employeeScope(actor({ businessUnitScope: BU }))).toEqual({ office: { businessUnitId: BU } });
    expect(officeScope(actor({ companyScope: ["c1"], businessUnitScope: BU }))).toEqual({ businessUnit: { companyId: { in: ["c1"] } }, businessUnitId: BU });
  });

  it("limits HR office and employee scope to the offices in the user's User Permission", () => {
    expect(officeScope(actor({ officeAccess: ["o1", "o2"] }))).toEqual({ id: { in: ["o1", "o2"] } });
    expect(employeeScope(actor({ officeAccess: ["o1"] }))).toEqual({ office: { id: { in: ["o1"] } } });
    expect(officeScope(actor({ businessUnitScope: BU, officeAccess: ["o1"] }))).toEqual({ businessUnitId: BU, id: { in: ["o1"] } });
  });

  it("filters lists by the asked office only when the user may see it", () => {
    expect(officeFilter(actor())).toEqual({});
    expect(officeFilter(actor(), "o9")).toEqual({ officeId: "o9" });
    expect(officeFilter(actor({ officeAccess: ["o1"] }))).toEqual({ officeId: { in: ["o1"] } });
    expect(officeFilter(actor({ officeAccess: ["o1"] }), "o1")).toEqual({ officeId: "o1" });
    expect(officeFilter(actor({ officeAccess: ["o1"] }), "o9")).toEqual({ officeId: { in: [] } });
    expect(canSeeOffice(actor({ officeAccess: ["o1"] }), "o9")).toBe(false);
    expect(canSeeOffice(actor(), "o9")).toBe(true);
  });
});

import { moduleOfApiPath } from "@/lib/navigation/business-unit-modules";
import { workspaces } from "@/lib/navigation/registry";
import { BUSINESS_UNIT_MODULE_IDS } from "@/lib/navigation/business-unit-modules";

describe("business unit modules", () => {
  it("maps API paths to the module a business unit can switch off", () => {
    expect(moduleOfApiPath("/api/sales/orders")).toBe("sales");
    expect(moduleOfApiPath("/api/rtm/collection")).toBe("rtm");
    expect(moduleOfApiPath("/api/v1/purchase/orders/import")).toBe("purchase");
    expect(moduleOfApiPath("/api/accounts/dashboard")).toBe("account");
    // Shared and setup APIs stay open.
    expect(moduleOfApiPath("/api/auth/me")).toBeNull();
    expect(moduleOfApiPath("/api/configuration/sales-config/offers")).toBeNull();
    expect(moduleOfApiPath("/api/v1/master/offices")).toBeNull();
    expect(moduleOfApiPath("/api/salesman")).toBeNull();
  });

  it("uses real workspace ids", () => {
    const ids = new Set(workspaces.map((w) => w.id));
    for (const id of BUSINESS_UNIT_MODULE_IDS) expect(ids.has(id)).toBe(true);
  });
});
