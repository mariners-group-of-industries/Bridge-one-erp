import { describe, expect, it } from "vitest";
import { posWorkspace } from "@/features/pos/navigation";
import { resolvePaymentSplits, saleMethodBreakdown } from "@/features/pos/lib/payment-splits";
import { saleSchema, saleTotals } from "@/features/pos/schemas/pos.schema";
import {
  billOrderSchema,
  collectDueSchema,
  ORDER_TYPE_LABELS,
  POS_ORDER_TYPES,
} from "@/features/pos/schemas/pos-orders.schema";

describe("POS sale totals", () => {
  it("applies line discounts, then the invoice discount, then VAT", () => {
    const totals = saleTotals(
      [
        { qty: 2, rate: 150, discount: 20 }, // 280
        { qty: 1, rate: 100 }, // 100
      ],
      30,
      7.5,
    );
    expect(totals.subtotal).toBe(380);
    expect(totals.taxable).toBe(350);
    expect(totals.vatAmount).toBe(26.25);
    expect(totals.total).toBe(376.25);
  });

  it("never goes below zero", () => {
    expect(saleTotals([{ qty: 1, rate: 50, discount: 80 }], 0, 0).total).toBe(0);
    expect(saleTotals([{ qty: 1, rate: 50 }], 80, 10).total).toBe(0);
  });

  it("rejects a sale without items or with a zero quantity", () => {
    const base = { counterId: "00000000-0000-4000-8000-000000000000", paymentMethod: "CASH" as const, paidAmount: 0 };
    expect(saleSchema.safeParse({ ...base, lines: [] }).success).toBe(false);
    expect(saleSchema.safeParse({ ...base, lines: [{ itemId: base.counterId, qty: 0, rate: 1 }] }).success).toBe(false);
  });
});

describe("POS split payments", () => {
  it("resolves cash + MFS split and deducts over-tendered change from cash", () => {
    const resolved = resolvePaymentSplits(
      [
        { method: "CASH", amount: 600 },
        { method: "MFS", amount: 420 },
      ],
      "CASH",
      0,
      920,
    );
    expect(resolved.paidAmount).toBe(1020);
    expect(resolved.changeAmount).toBe(100);
    expect(resolved.netSplits).toEqual([
      { method: "CASH", amount: 500 },
      { method: "MFS", amount: 420 },
    ]);
    expect(
      saleMethodBreakdown({
        paymentMethod: resolved.primaryMethod,
        paidAmount: resolved.paidAmount,
        changeAmount: resolved.changeAmount,
        total: 920,
        promotions: { netPaymentSplits: resolved.netSplits, paymentSplits: resolved.rawSplits },
      }),
    ).toEqual({ CASH: 500, CARD: 0, MFS: 420, VOUCHER: 0, DUE: 0 });
  });

  it("allocates Cash + Due / Credit split accurately", () => {
    const resolved = resolvePaymentSplits(
      [
        { method: "CASH", amount: 300 },
        { method: "DUE", amount: 700 },
      ],
      "DUE",
      1000,
      1000,
    );
    expect(resolved.primaryMethod).toBe("DUE");
    expect(resolved.changeAmount).toBe(0);
    expect(
      saleMethodBreakdown({
        paymentMethod: resolved.primaryMethod,
        paidAmount: resolved.paidAmount,
        changeAmount: resolved.changeAmount,
        total: 1000,
        promotions: { netPaymentSplits: resolved.netSplits, paymentSplits: resolved.rawSplits },
      }),
    ).toEqual({ CASH: 300, CARD: 0, MFS: 0, VOUCHER: 0, DUE: 700 });
  });
});

describe("POS navigation", () => {
  it("lists the terminal next to the dashboard", () => {
    const links = posWorkspace.cards?.[0]?.links.map((l) => l.href) ?? [];
    expect(links.slice(0, 2)).toEqual(["/pos", "/pos/terminal"]);
  });
});

describe("World No. 1 POS channels, split billing & due collection schemas", () => {
  it("supports delivery aggregators Foodpanda and Pathao Food", () => {
    expect(POS_ORDER_TYPES).toEqual(["DINE_IN", "PICKUP", "DELIVERY", "FOODPANDA", "PATHAO"]);
    expect(ORDER_TYPE_LABELS.FOODPANDA).toBe("Foodpanda");
    expect(ORDER_TYPE_LABELS.PATHAO).toBe("Pathao Food");
  });

  it("validates item-by-item splitLines and managerPin on billOrderSchema", () => {
    const lineId = "11111111-1111-4111-8111-111111111111";
    const parsed = billOrderSchema.safeParse({
      paymentMethod: "CASH",
      paidAmount: 500,
      discount: 100,
      managerPin: "4321",
      splitLines: [{ lineId, qty: 2 }],
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.splitLines).toEqual([{ lineId, qty: 2 }]);
      expect(parsed.data.managerPin).toBe("4321");
    }
    expect(billOrderSchema.safeParse({ paymentMethod: "CASH", paidAmount: 500, splitLines: [{ lineId, qty: 0 }] }).success).toBe(false);
  });

  it("validates due collection payloads with CASH, CARD, or MFS", () => {
    const counterId = "00000000-0000-4000-8000-000000000000";
    expect(collectDueSchema.safeParse({ counterId, customerMobile: "01711000000", amount: 550, method: "MFS" }).success).toBe(true);
    expect(collectDueSchema.safeParse({ counterId, customerMobile: "01", amount: 550 }).success).toBe(false);
    expect(collectDueSchema.safeParse({ counterId, customerMobile: "01711000000", amount: 550, method: "DUE" }).success).toBe(false);
  });
});
