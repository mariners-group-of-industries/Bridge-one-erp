import { describe, expect, it } from "vitest";
import { matchKey } from "@/features/configuration/entity-master-data/customer/server/customer-excel";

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
