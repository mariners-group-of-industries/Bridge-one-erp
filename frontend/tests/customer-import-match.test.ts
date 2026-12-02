import { describe, expect, it } from "vitest";
import { matchKey, resolveBase } from "@/features/configuration/entity-master-data/customer/server/customer-excel";

describe("customer import name matching", () => {
  it("treats & and 'and', case and spacing as the same", () => {
    expect(matchKey("HO-Sales & Marketing")).toBe(matchKey("HO-Sales and Marketing"));
    expect(matchKey("  ho - sales  AND marketing ")).toBe(matchKey("HO-Sales and Marketing"));
    expect(matchKey("Bogura+Joypurhat Base")).toBe(matchKey("bogura+joypurhat base"));
  });

  it("still tells different names apart", () => {
    expect(matchKey("HO-Sales and Marketing")).not.toBe(matchKey("HO-Sales Marketing"));
    expect(matchKey("Head Office")).not.toBe(matchKey("Head Office 2"));
  });
});

describe("customer import Base column", () => {
  const unit = "bu";
  const options = {
    territories: [
      { id: "t-gai", businessUnitId: unit, name: "Gaibandha+Dinajpur (Partial) Base", path: "", levels: [], chain: [] },
      { id: "t-nil", businessUnitId: unit, name: "Nilphamari+Panchagarh Base", path: "", levels: [], chain: [] },
    ],
    basePoints: [
      { id: "b-ful", businessUnitId: unit, name: "Fulchari", code: "B1", territoryId: "t-gai", chain: [] },
      { id: "b-sad1", businessUnitId: unit, name: "Sadar", code: "B2", territoryId: "t-gai", chain: [] },
      { id: "b-sad2", businessUnitId: unit, name: "Sadar", code: "B3", territoryId: "t-nil", chain: [] },
    ],
    groups: [
      { id: "g-rng", businessUnitId: unit, parentId: null, name: "Rangpur", territoryId: null },
      { id: "s-gai", businessUnitId: unit, parentId: "g-rng", name: "Gaibandha+Dinajpur (Partial) Base", territoryId: "t-gai" },
      { id: "s-nil", businessUnitId: unit, parentId: "g-rng", name: "Nilphamari+Panchagarh Base", territoryId: "t-nil" },
    ],
  };

  it("takes a Base Point and fills Territory, Sub Group and Partner Group from Sales Setup", () => {
    expect(resolveBase(options, unit, "fulchari", "Gaibandha")).toEqual({
      basePointId: "b-ful",
      territoryId: "t-gai",
      groupId: "g-rng",
      subGroupId: "s-gai",
    });
  });

  it("accepts a Territory name with or without the trailing Base", () => {
    expect(resolveBase(options, unit, "Nilphamari+Panchagarh", "").territoryId).toBe("t-nil");
    expect(resolveBase(options, unit, "Nilphamari+Panchagarh Base", "").basePointId).toBe("");
  });

  it("uses the Sub Group to pick between Base Points with the same name", () => {
    expect(resolveBase(options, unit, "Sadar", "Nilphamari").basePointId).toBe("b-sad2");
    expect(() => resolveBase(options, unit, "Sadar", "")).toThrow(/several territories/);
  });

  it("reports a Base that is not in Sales Setup", () => {
    expect(() => resolveBase(options, unit, "Palli Bidyut", "")).toThrow(/not found/);
    expect(() => resolveBase(options, "other-bu", "Fulchari", "")).toThrow(/not found/);
  });
});
