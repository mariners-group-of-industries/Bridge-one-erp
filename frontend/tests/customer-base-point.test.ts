import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma/client", () => ({ db: () => { throw new Error("no database in this test"); } }));

import { salesRepChoices } from "@/features/configuration/entity-master-data/customer/components/CustomerFormView";
import { basePointsFromSetup, nodeChain } from "@/features/configuration/entity-master-data/customer/server/customer.service";

// National › Dhaka (division) › Gazipur (territory) › Tongi (base point) › Route 1
const node = (id: string, parentId: string | null, isTerritory = false, salesAreaId: string | null = null, isActive = true) => ({
  id,
  parentId,
  name: id,
  code: id.toUpperCase(),
  businessUnitId: "bu",
  salesAreaId,
  isActive,
  layer: { isTerritory },
});
const nodes = [
  node("nat", null),
  node("dhaka", "nat"),
  node("gazipur", "dhaka", true, "area-gazipur"),
  node("tongi", "gazipur"),
  node("kaliakair", "gazipur", false, null, false),
  node("route1", "tongi"),
  node("savar", "dhaka", true, "area-savar"),
  node("ashulia", "savar"),
];

describe("Customer Profile base points", () => {
  it("chains a node up to the root", () => {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    expect(nodeChain(byId, "route1")).toEqual(["route1", "tongi", "gazipur", "dhaka", "nat"]);
    expect(nodeChain(byId, null)).toEqual([]);
    expect(nodeChain(byId, "missing")).toEqual([]);
  });

  it("lists active nodes directly under a territory, with that territory", () => {
    const points = basePointsFromSetup(nodes);
    expect(points.map((p) => [p.id, p.territoryId])).toEqual([
      ["ashulia", "area-savar"],
      ["tongi", "area-gazipur"],
    ]);
    expect(points.find((p) => p.id === "tongi")?.chain).toEqual(["tongi", "gazipur", "dhaka", "nat"]);
  });
});

describe("Default Sales Representative choices", () => {
  const reps = [
    { id: "sr-tongi", name: "SR Tongi", code: "1", chain: ["tongi", "gazipur", "dhaka", "nat"] },
    { id: "sr-route", name: "SR Route", code: "2", chain: ["route1", "tongi", "gazipur", "dhaka", "nat"] },
    { id: "tsm-gazipur", name: "TSM Gazipur", code: "3", chain: ["gazipur", "dhaka", "nat"] },
    { id: "rsm-dhaka", name: "RSM Dhaka", code: "4", chain: ["dhaka", "nat"] },
    { id: "sr-ashulia", name: "SR Ashulia", code: "5", chain: ["ashulia", "savar", "dhaka", "nat"] },
    { id: "unlinked", name: "Unlinked", code: "6", chain: [] },
  ];
  const ids = (result: ReturnType<typeof salesRepChoices>) => result.options.map((o) => o.value);

  it("lists reps at, below and above the base", () => {
    const result = salesRepChoices(reps, ["tongi", "gazipur", "dhaka", "nat"], "");
    expect(result.filtered).toBe(true);
    expect(ids(result)).toEqual(["sr-tongi", "sr-route", "tsm-gazipur", "rsm-dhaka"]);
  });

  it("keeps the saved rep listed", () => {
    expect(ids(salesRepChoices(reps, ["ashulia", "savar", "dhaka", "nat"], "sr-tongi"))).toEqual(["rsm-dhaka", "sr-ashulia", "sr-tongi"]);
  });

  it("lists every rep when nothing is selected or nobody is linked there", () => {
    expect(salesRepChoices(reps, [], "").filtered).toBe(false);
    expect(ids(salesRepChoices(reps, [], ""))).toHaveLength(reps.length);
    const lonely = salesRepChoices(reps.filter((r) => r.id === "unlinked"), ["tongi", "gazipur"], "");
    expect(lonely.filtered).toBe(false);
    expect(ids(lonely)).toEqual(["unlinked"]);
  });
});
