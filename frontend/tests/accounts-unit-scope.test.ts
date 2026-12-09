import { describe, expect, it } from "vitest";
import { accountsInOffices, balancesFromVouchers, bankUnitOf, bankUnitWhere, inPickedUnit } from "@/lib/accounting/unit-scope";

const BU = "492c38ed-09e7-4b99-b62e-9401287f5f38";

describe("accounts business unit isolation", () => {
  it("shows banking records of the picked unit only, and stamps new ones with it", () => {
    expect(bankUnitWhere({ businessUnitScope: BU })).toEqual({ businessUnitId: BU });
    expect(bankUnitWhere({})).toEqual({});
    expect(bankUnitOf({ businessUnitScope: BU })).toBe(BU);
    expect(bankUnitOf({})).toBeNull();
  });

  it("keeps shared account heads and this unit's offices' accounts", () => {
    expect(accountsInOffices(["o1"])).toEqual({ OR: [{ officeId: null }, { officeId: { in: ["o1"] } }] });
    expect(accountsInOffices(null)).toEqual({});
  });

  it("computes balances from the given vouchers only, by normal balance side", () => {
    const accounts = [
      { id: "cash", accountType: "ASSET", currentBalance: 999 },
      { id: "sales", accountType: "INCOME", currentBalance: 999 },
      { id: "idle", accountType: "EXPENSE", currentBalance: 999 },
    ];
    const vouchers = [
      { status: "POSTED", lines: [{ accountId: "cash", debit: 100, credit: 0 }, { accountId: "sales", debit: 0, credit: 100 }] },
      { status: "DRAFT", lines: [{ accountId: "cash", debit: 50, credit: 0 }] },
    ];
    const byId = Object.fromEntries(balancesFromVouchers(accounts, vouchers).map((a) => [a.id, a.currentBalance]));
    // Another unit's balance (999) never shows; drafts do not count.
    expect(byId).toEqual({ cash: 100, sales: 100, idle: 0 });
  });

  it("lets any record through under All Business Units", async () => {
    expect(await inPickedUnit({}, "any-office")).toBe(true);
  });
});
