import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma/client", () => ({ db: () => ({}) }));

const { divisionNames, planPartnerGroups } = await import("@/features/configuration/entity-master-data/customer/server/partner-groups");

const division = (id: string, name: string, isActive = true) => ({ id, name, isActive });
const base = (id: string, name: string, parent: ReturnType<typeof division>, isActive = true) => ({ id, businessUnitId: "bu", name, isActive, parent });
const group = (id: string, name: string, parentId: string | null = null, salesTerritoryNodeId: string | null = null, isActive = true) => ({
  id, businessUnitId: "bu", name, parentId, isActive, salesTerritoryNodeId,
});

describe("partner groups from Sales Setup", () => {
  it("names a division's group with or without the word Division", () => {
    expect(divisionNames("Rajshahi")).toEqual(["Rajshahi Division", "Rajshahi"]);
    expect(divisionNames("Rajshahi Division")).toEqual(["Rajshahi Division"]);
  });

  it("links an existing top-level 'X Division' group and creates the bases under it", () => {
    const rajshahi = division("d1", "Rajshahi");
    const plan = planPartnerGroups(
      [base("b1", "Bogura+Joypurhat Base", rajshahi), base("b2", "Naogaon Base", rajshahi)],
      // A sub group named "Rajshahi" must not be taken for the division.
      [group("g1", "Rajshahi Division"), group("g2", "Rajshahi", "g1")],
    );
    expect(plan.updates).toEqual([{ id: "g1", data: { salesTerritoryNodeId: "d1" } }]);
    expect(plan.creates).toEqual([
      { tempId: "new:b1", name: "Bogura+Joypurhat Base", parentRef: "g1", nodeId: "b1", isActive: true },
      { tempId: "new:b2", name: "Naogaon Base", parentRef: "g1", nodeId: "b2", isActive: true },
    ]);
  });

  it("moves a same-named group under its division and keeps it linked", () => {
    const sylhet = division("d2", "Sylhet");
    const plan = planPartnerGroups([base("b3", "Narayanganj+Narshingdi Base", sylhet)], [group("g3", "Sylhet Division"), group("g4", "Narayanganj+Narshingdi Base", "gX")]);
    expect(plan.creates).toEqual([]);
    expect(plan.updates).toContainEqual({ id: "g4", data: { salesTerritoryNodeId: "b3", parentRef: "g3" } });
  });

  it("creates a division group with a free name and points new bases at it", () => {
    const metro = division("d3", "Dhaka Metro");
    const plan = planPartnerGroups([base("b4", "Mirpur Base", metro)], [group("g5", "Dhaka Metro Division", "gY")]);
    // "Dhaka Metro Division" is taken by a sub group, so the plain name is used.
    expect(plan.creates[0]).toMatchObject({ tempId: "new:d3", name: "Dhaka Metro", parentRef: null });
    expect(plan.creates[1]).toMatchObject({ name: "Mirpur Base", parentRef: "new:d3" });
  });

  it("writes nothing once everything is linked and in step", () => {
    const rangpur = division("d4", "Rangpur");
    const plan = planPartnerGroups([base("b5", "Rangpur Base", rangpur)], [group("g6", "Rangpur Division", null, "d4"), group("g7", "Rangpur Base", "g6", "b5")]);
    expect(plan).toEqual({ creates: [], updates: [] });
  });

  it("follows Sales Setup when a base is deactivated", () => {
    const rangpur = division("d4", "Rangpur");
    const plan = planPartnerGroups([base("b5", "Rangpur Base", rangpur, false)], [group("g6", "Rangpur Division", null, "d4"), group("g7", "Rangpur Base", "g6", "b5")]);
    expect(plan.updates).toEqual([{ id: "g7", data: { isActive: false } }]);
  });
});
