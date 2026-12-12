import { z } from "zod";

export const POS_PAYMENT_METHODS = ["CASH", "CARD", "MFS", "VOUCHER", "DUE"] as const;
export type PosPaymentMethod = (typeof POS_PAYMENT_METHODS)[number];

export const PAYMENT_LABELS: Record<PosPaymentMethod, string> = {
  CASH: "Cash",
  CARD: "Card (POS Terminal)",
  MFS: "MFS (bKash/Nagad)",
  VOUCHER: "Gift Voucher / Points",
  DUE: "Due / Credit",
};

// nullish: billing a running order passes its null columns (no customer, no voucher) straight through.
const text = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || undefined);

export const counterSchema = z.object({
  name: z.string().trim().min(1, "Enter the counter name.").max(100),
  warehouseId: z.guid("Select the warehouse the counter sells from."),
  floorName: text(200),
  userName: text(150),
  receiptMessage: text(300),
  isEcommerce: z.boolean().default(false),
  mode: z.enum(["LEGACY", "SECURE"]).default("LEGACY"),
});
export type CounterInput = z.infer<typeof counterSchema>;

export const counterPatchSchema = counterSchema.partial().extend({ isActive: z.boolean().optional() });

export const paymentSplitSchema = z.object({
  method: z.enum(POS_PAYMENT_METHODS),
  amount: z.number().finite().min(0),
});
export interface PosPaymentSplit {
  method: PosPaymentMethod;
  amount: number;
}

export const saleSchema = z.object({
  clientRef: z.string().trim().regex(/^[A-Za-z0-9-]{8,64}$/, "Bad bill request id.").optional(),
  counterId: z.guid("Select a counter."),
  customerName: text(150),
  customerMobile: text(30),
  tableRef: text(100),
  discount: z.number().finite().min(0).default(0),
  vatPercent: z.number().finite().min(0).max(100).default(0),
  paymentMethod: z.enum(POS_PAYMENT_METHODS),
  paidAmount: z.number().finite().min(0),
  paymentSplits: z.array(paymentSplitSchema).max(5).optional(),
  voucherCode: text(60),
  redeemPoints: z.number().int().min(0).max(10_000_000).optional(),
  redeemOtp: text(12),
  /** Gift card that pays the VOUCHER part of the bill. */
  giftCardCode: text(30),
  managerPin: text(20),
  orderType: z.enum(["DINE_IN", "PICKUP", "DELIVERY", "FOODPANDA", "PATHAO"]).optional(),
  lines: z
    .array(
      z.object({
        itemId: z.guid(),
        qty: z.number().finite().positive("Quantity must be greater than 0."),
        rate: z.number().finite().min(0),
        discount: z.number().finite().min(0).default(0),
        modifiers: z
          .array(
            z.object({
              groupId: z.string().trim().min(1).max(80),
              optionId: z.string().trim().min(1).max(80),
            }),
          )
          .max(20)
          .optional(),
      }),
    )
    .min(1, "Add at least one item.")
    .max(200),
});
export type SaleInput = z.infer<typeof saleSchema>;

/** A price check before payment: the sale without the payment. */
export const quoteSchema = saleSchema.omit({ paymentMethod: true, paidAmount: true });

export interface PosAppliedPromotion {
  kind: "PRODUCT_DISCOUNT" | "SPECIAL_DISCOUNT" | "VAT_DISCOUNT" | "VOUCHER" | "POINTS_REDEEMED" | "POINTS_EARNED";
  recordId: string;
  name: string;
  amount: number;
  points?: number;
}

/** What the server charges for a cart (prices from the item master, offers from POS setup). */
export interface PosQuote {
  lines: { itemId: string; qty: number; rate: number; discount: number; productDiscount: number; amount: number; vatExempt: boolean }[];
  subtotal: number;
  specialDiscount: number;
  manualDiscount: number;
  discount: number;
  vatPercent: number;
  vatFromSetup: boolean;
  vatAmount: number;
  total: number;
  voucherAmount: number;
  pointsRedeemed: number;
  pointsAmount: number;
  amountDue: number;
  pointsEarned: number;
  /** Points the customer had before this sale (when a mobile number was given). */
  pointsBalance: number | null;
  promotions: PosAppliedPromotion[];
}

/** Return part of a completed bill (credit note). Restricted: needs the manager PIN when one is set. */
export const saleReturnSchema = z.object({
  /** Counter paying the refund: its open cash session carries a cash refund. */
  counterId: z.guid("Select a counter."),
  reason: z.string().trim().min(3, "Enter why the items come back.").max(300),
  /** VOUCHER = store credit on a gift card instead of money back. */
  refundMethod: z.enum(["CASH", "CARD", "MFS", "VOUCHER"]).default("CASH"),
  /** Store credit: an existing card to load; blank issues a new card. */
  giftCardCode: text(30),
  managerPin: text(20),
  lines: z
    .array(
      z.object({
        lineId: z.guid(),
        qty: z.number().finite().positive("Quantity must be greater than 0.").max(100_000),
        /** Put the goods back on the shelf. Ignored for Service items (cooked food is never restocked). */
        restock: z.boolean().default(true),
      }),
    )
    .min(1, "Pick the items that come back.")
    .max(200),
});

export interface PosSaleReturnDto {
  id: string;
  number: string;
  saleId: string;
  saleNumber: string;
  returnDate: string;
  createdAt: string;
  /** DUE: the whole share cut the bill's Due, no money moved. */
  refundMethod: "CASH" | "CARD" | "MFS" | "VOUCHER" | "DUE";
  subtotal: number;
  vatAmount: number;
  total: number;
  /** Money paid back by refundMethod. */
  refundAmount: number;
  /** Cut from what the customer owes on a Due bill. */
  dueReduced: number;
  /** Loyalty points given back (spent on the returned goods) and taken back (earned on them). */
  pointsRestored: number;
  pointsReversed: number;
  /** Voucher value put back on the voucher. */
  voucherRestored: number;
  reason: string;
  createdBy: string;
  giftCardCode: string | null;
  lines: { lineId: string; itemId: string; itemName: string; qty: number; amount: number; restocked: boolean }[];
}

/** A bill line and how much of it can still come back. */
export interface PosReturnableLine {
  lineId: string;
  itemId: string;
  itemName: string;
  uom: string;
  isService: boolean;
  qty: number;
  returnedQty: number;
  remainingQty: number;
  rate: number;
  amount: number;
}

export const giftCardIssueSchema = z.object({
  counterId: z.guid("Select a counter."),
  amount: z.number().finite().positive("Enter the card value.").max(1_000_000),
  paymentMethod: z.enum(["CASH", "CARD", "MFS"]).default("CASH"),
  /** Blank = the ERP makes a 12-digit code. */
  code: z.string().trim().regex(/^[A-Za-z0-9-]{4,30}$/, "Card codes are 4–30 letters, digits or dashes.").optional(),
  customerName: text(150),
  customerMobile: text(30),
  expiresOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export interface PosGiftCardDto {
  id: string;
  code: string;
  initialValue: number;
  balance: number;
  status: string;
  customerName: string | null;
  customerMobile: string | null;
  expiresOn: string | null;
  createdAt: string;
}

export const voidSchema = z.object({
  reason: z.string().trim().min(1, "Enter why the sale is voided.").max(300),
  managerPin: text(20),
});

export interface PosCounter {
  id: string;
  code: string;
  name: string;
  warehouseId: string;
  warehouseName: string;
  officeName: string;
  floorName: string | null;
  userName: string | null;
  receiptMessage: string | null;
  isEcommerce: boolean;
  /** LEGACY: any cashier; SECURE: activated PCs only. */
  mode: "LEGACY" | "SECURE";
  /** PCs activated for this counter. */
  devices: number;
  isActive: boolean;
}

/** A table the terminal can seat a sale at (POS Setup › Floor & Table). */
export interface PosTable {
  id: string;
  tableName: string;
  floorName: string;
  capacity: number;
  status: string;
}

export interface PosSaleLine {
  /** The sale line (for returns). */
  lineId: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  category: string;
  uom: string;
  qty: number;
  rate: number;
  discount: number;
  amount: number;
}

export interface PosSale {
  id: string;
  number: string;
  saleDate: string;
  soldAt: string;
  counterId: string;
  counterName: string;
  warehouseName: string;
  customerName: string | null;
  customerMobile: string | null;
  tableRef: string | null;
  subtotal: number;
  discount: number;
  vatPercent: number;
  vatAmount: number;
  total: number;
  paidAmount: number;
  changeAmount: number;
  paymentMethod: PosPaymentMethod;
  /** A sale paid across multiple methods (e.g. Cash + Card). */
  paymentSplits?: PosPaymentSplit[];
  voucherCode: string | null;
  promotions: PosAppliedPromotion[];
  voucherAmount: number;
  pointsAmount: number;
  pointsRedeemed: number;
  pointsEarned: number;
  /** Total less voucher and points: what was paid in cash / card / MFS. */
  amountDue: number;
  status: "COMPLETED" | "VOIDED";
  voidReason: string | null;
  createdBy: string;
  voidedBy: string | null;
  lines: PosSaleLine[];
  /** The outlet printed at the top of the receipt (the counter warehouse's office). */
  outlet?: PosReceiptOutlet;
  /** Who took the order (waiter / cashier) when the sale settled a running order. */
  waiterName?: string | null;
  guestCount?: number | null;
}

export interface PosReceiptOutlet {
  businessUnitName: string;
  name: string;
  address: string;
  phone: string | null;
  binNumber: string | null;
}

/** The totals of a sale, rounded to paisa (shared by the terminal and the server). */
export function saleTotals(lines: { qty: number; rate: number; discount?: number }[], discount: number, vatPercent: number) {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const subtotal = r2(lines.reduce((t, l) => t + Math.max(0, l.qty * l.rate - (l.discount ?? 0)), 0));
  const taxable = Math.max(0, subtotal - discount);
  const vatAmount = r2((taxable * vatPercent) / 100);
  return { subtotal, taxable: r2(taxable), vatAmount, total: r2(taxable + vatAmount) };
}
