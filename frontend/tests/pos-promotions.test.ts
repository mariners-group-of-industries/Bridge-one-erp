import { describe, expect, it } from "vitest";
import { inWindow, nowWallClock, toWallClock } from "@/features/pos/lib/promo-dates";
import { priceSale, type PriceRequest } from "@/features/pos/server/pos-promotions";

const BU = "00000000-0000-4000-8000-000000000001";
const ITEM_A = "00000000-0000-4000-8000-00000000000a";
const ITEM_B = "00000000-0000-4000-8000-00000000000b";

/** 2026-11-15 14:00 in Dhaka. */
const NOW = new Date("2026-11-15T08:00:00Z");

type Rec = { kind: string; key: string; data: Record<string, unknown> };

function fakeTx(records: Rec[], opts: { balance?: number } = {}) {
  return {
    posSetupRecord: {
      findMany: async ({ where }: { where: { kind: { in: string[] } } }) =>
        records
          .filter((r) => where.kind.in.includes(r.kind))
          .map((r, i) => ({ id: `row-${i}`, kind: r.kind, recordKey: r.key, data: r.data })),
    },
    item: {
      findMany: async () => [
        { id: ITEM_A, code: "A-1", barcode: "890001", name: "Burger", salesRate: 200, category: { name: "Fast Food" } },
        { id: ITEM_B, code: "B-1", barcode: null, name: "Cola", salesRate: 0, category: { name: "Beverages" } },
      ],
    },
    $queryRaw: async () => [{ earned: opts.balance ?? 0, redeemed: 0 }],
  } as never;
}

const cart = (over: Partial<PriceRequest> = {}): PriceRequest => ({
  lines: [
    { itemId: ITEM_A, qty: 2, rate: 1, discount: 0 }, // master price 200 wins over the typed 1
    { itemId: ITEM_B, qty: 1, rate: 50, discount: 0 }, // no master price: typed 50
  ],
  discount: 0,
  vatPercent: 0,
  ...over,
});

describe("promotion dates", () => {
  it("reads the shapes the setup forms produce", () => {
    expect(toWallClock("2026-11-01 01:00 PM", "DMY")).toBe("2026-11-01 13:00");
    expect(toWallClock("01/11/2026 01:54 PM", "DMY")).toBe("2026-11-01 13:54");
    expect(toWallClock("11/30/2026", "MDY", true)).toBe("2026-11-30 23:59");
    expect(toWallClock("30/11/2026", "MDY")).toBe("2026-11-30 00:00"); // 30 cannot be a month
    expect(toWallClock("12:00 AM", "DMY")).toBeNull();
    expect(toWallClock("31/02/2026", "DMY")).toBeNull();
  });

  it("uses Bangladesh time and treats an unreadable bound as closed", () => {
    expect(nowWallClock(NOW)).toBe("2026-11-15 14:00");
    expect(inWindow("2026-11-15 14:00", "01/11/2026", "30/11/2026", "DMY")).toBe(true);
    expect(inWindow("2026-12-01 00:00", "01/11/2026", "30/11/2026", "DMY")).toBe(false);
    expect(inWindow("2026-11-15 14:00", "", "", "DMY")).toBe(true);
    expect(inWindow("2026-11-15 14:00", "soon", "", "DMY")).toBe(false);
  });
});

describe("terminal pricing", () => {
  it("charges the item master price, not the price the browser sends", async () => {
    const p = await priceSale(fakeTx([]), BU, cart(), NOW);
    expect(p.lines.map((l) => l.rate)).toEqual([200, 50]);
    expect(p.subtotal).toBe(450);
    expect(p.total).toBe(450);
  });

  it("applies the best product discount inside its dates", async () => {
    const p = await priceSale(
      fakeTx([
        { kind: "PRODUCT_DISCOUNT", key: "pd1", data: { offerName: "Burger week", status: "Active", fromDateTime: "01/11/2026", toDateTime: "30/11/2026", items: [{ itemId: ITEM_A, discountBy: "Percentage", discountValue: 10 }] } },
        { kind: "PRODUCT_DISCOUNT", key: "pd2", data: { offerName: "Expired", status: "Active", fromDateTime: "01/10/2026", toDateTime: "31/10/2026", items: [{ itemId: ITEM_A, discountBy: "Amount", discountValue: 150 }] } },
      ]),
      BU,
      cart(),
      NOW,
    );
    expect(p.lines[0].productDiscount).toBe(40);
    expect(p.subtotal).toBe(410);
    expect(p.promotions).toEqual([{ kind: "PRODUCT_DISCOUNT", recordId: "pd1", name: "Burger week", amount: 40 }]);
  });

  it("auto-applies the special discount the bill qualifies for; an exclusive one drops other discounts", async () => {
    const special = { offerName: "Evening", status: "Active", amountOrPercentage: "10%", minAmount: 400, maxAmount: 0, fromDate: "2026-11-01", toDate: "2026-11-30", startTime: "-", endTime: "-", isAutoApplied: true, isRequiredApproval: false };
    const p = await priceSale(fakeTx([{ kind: "SPECIAL_DISCOUNT", key: "s1", data: special }]), BU, cart({ discount: 20 }), NOW);
    expect(p.specialDiscount).toBe(45);
    expect(p.manualDiscount).toBe(20);
    expect(p.total).toBe(385);

    const only = await priceSale(fakeTx([{ kind: "SPECIAL_DISCOUNT", key: "s1", data: { ...special, isOnlyDiscountApplied: true } }]), BU, cart({ discount: 20 }), NOW);
    expect(only.manualDiscount).toBe(0);
    expect(only.total).toBe(405);

    const manual = await priceSale(fakeTx([{ kind: "SPECIAL_DISCOUNT", key: "s1", data: { ...special, isAutoApplied: false } }]), BU, cart(), NOW);
    expect(manual.specialDiscount).toBe(0);
  });

  it("takes VAT from Sales Setup and skips VAT-discounted categories", async () => {
    const p = await priceSale(
      fakeTx([
        { kind: "VAT_SETUP", key: "v1", data: { vatPercent: 10, effectiveDate: "2026-01-01", status: "Active" } },
        { kind: "VAT_DISCOUNT", key: "vd1", data: { category: "Beverages", startTime: "01/11/2026 12:00 AM", endTime: "30/11/2026 11:59 PM", status: "Active" } },
      ]),
      BU,
      cart({ vatPercent: 99 }),
      NOW,
    );
    expect(p.vatPercent).toBe(10);
    expect(p.vatFromSetup).toBe(true);
    expect(p.vatAmount).toBe(40); // only the 400 of burgers carries VAT
    expect(p.lines[1].vatExempt).toBe(true);
    expect(p.total).toBe(490);
  });

  it("redeems a voucher up to its balance and refuses a used-up one", async () => {
    const voucher = { voucherCode: "GIFT500", voucherType: "Gift Voucher", amount: 500, pendingAmount: 300, count: 1, usedCount: 0, minSalesAmount: 100, activationDate: "11/01/2026", expiryDate: "11/30/2026", customer: "All", status: "Active" };
    const p = await priceSale(fakeTx([{ kind: "VOUCHER", key: "vc1", data: voucher }]), BU, cart({ voucherCode: "gift500" }), NOW);
    expect(p.voucherAmount).toBe(300);
    expect(p.amountDue).toBe(150);
    expect(p.usage.voucherRowId).toBe("row-0");

    await expect(priceSale(fakeTx([{ kind: "VOUCHER", key: "vc1", data: { ...voucher, usedCount: 1 } }]), BU, cart({ voucherCode: "GIFT500" }), NOW)).rejects.toThrow(/used up/);
    await expect(priceSale(fakeTx([]), BU, cart({ voucherCode: "NOPE" }), NOW)).rejects.toThrow(/not found/);
  });

  it("earns points per order value and redeems them only with a valid OTP", async () => {
    const offer = { kind: "POINT_OFFER", key: "po1", data: { offerName: "Loyalty", status: "Active", fromDate: "11/01/2026", toDate: "11/30/2026", perOrderValue: 100, offerPoint: 10, perPointValue: 1, cap: 0 } };
    const earned = await priceSale(fakeTx([offer]), BU, cart({ customerMobile: "01711111111" }), NOW);
    expect(earned.pointsEarned).toBe(40);

    const otp = { kind: "REDEEM_OTP", key: "o1", data: { mobileNo: "01711111111", otp: "123456", status: "Active", expiredDateTime: "15/11/2026 11:00 PM" } };
    const redeemed = await priceSale(fakeTx([offer, otp], { balance: 100 }), BU, cart({ customerMobile: "01711111111", redeemPoints: 50, redeemOtp: "123456" }), NOW);
    expect(redeemed.pointsAmount).toBe(50);
    expect(redeemed.amountDue).toBe(400);
    expect(redeemed.usage.otpRowId).toBe("row-1");

    await expect(priceSale(fakeTx([offer, otp], { balance: 100 }), BU, cart({ customerMobile: "01711111111", redeemPoints: 50, redeemOtp: "000000" }), NOW)).rejects.toThrow(/OTP/);
    await expect(priceSale(fakeTx([offer, otp], { balance: 10 }), BU, cart({ customerMobile: "01711111111", redeemPoints: 50, redeemOtp: "123456" }), NOW)).rejects.toThrow(/only 10 points/);
  });
});
