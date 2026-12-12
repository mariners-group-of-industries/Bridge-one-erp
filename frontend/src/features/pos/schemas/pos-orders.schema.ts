import { z } from "zod";
import { paymentSplitSchema, POS_PAYMENT_METHODS } from "./pos.schema";

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

const money = z.number().finite().min(0).max(1_000_000_000);

// ── Cash sessions ────────────────────────────────────────────────────────────

export const openSessionSchema = z.object({
  counterId: z.guid("Select a counter."),
  openingCash: money.default(0),
  openingNote: text(300),
});

export const closeSessionSchema = z.object({
  counterId: z.guid("Select a counter."),
  closingCash: money,
  closingNote: text(300),
});

export const sessionCashSchema = z.object({
  counterId: z.guid("Select a counter."),
  type: z.enum(["CASH_IN", "CASH_OUT"]),
  amount: z.number().finite().positive("Amount must be greater than 0.").max(1_000_000_000),
  reason: z.string().trim().min(1, "Enter a reason for the cash movement.").max(300),
});

export interface PosCashMovementDto {
  id: string;
  type: "CASH_IN" | "CASH_OUT";
  amount: number;
  reason: string;
  actor: string;
  createdAt: string;
}

export interface PosSessionTotals {
  saleCount: number;
  salesTotal: number;
  /** Money taken per payment method (cash = paid − change). */
  byMethod: Record<(typeof POS_PAYMENT_METHODS)[number], number>;
  voidCount: number;
  voidTotal: number;
  discountTotal: number;
  vatTotal: number;
  openOrders: number;
  openOrdersTotal: number;
  cashIn?: number;
  cashOut?: number;
  dueCashCollected?: number;
  /** Part returns (credit notes) refunded in this session; cash/card/MFS refunds are already netted out of byMethod. */
  returnCount?: number;
  returnTotal?: number;
  /** Gift cards sold in this session; the money is included in byMethod. */
  giftCardCount?: number;
  giftCardTotal?: number;
  cashMovements?: PosCashMovementDto[];
}

export interface PosSessionDto {
  id: string;
  number: string;
  counterId: string;
  counterName: string;
  status: "OPEN" | "CLOSED";
  openingCash: number;
  openingNote: string | null;
  openedBy: string;
  openedAt: string;
  closingCash: number | null;
  expectedCash: number | null;
  /** closingCash − expectedCash (short < 0, over > 0). */
  variance: number | null;
  closingNote: string | null;
  closedBy: string | null;
  closedAt: string | null;
  totals: PosSessionTotals;
}

// ── Orders (Pay Later / hold / kitchen) ─────────────────────────────────────

export const POS_ORDER_TYPES = ["DINE_IN", "PICKUP", "DELIVERY", "FOODPANDA", "PATHAO"] as const;
export type PosOrderType = (typeof POS_ORDER_TYPES)[number];

export const ORDER_TYPE_LABELS: Record<PosOrderType, string> = {
  DINE_IN: "Dine in",
  PICKUP: "Pick up",
  DELIVERY: "Delivery",
  FOODPANDA: "Foodpanda",
  PATHAO: "Pathao Food",
};

const orderLine = z.object({
  itemId: z.guid(),
  qty: z.number().finite().positive("Quantity must be greater than 0.").max(100_000),
  note: text(200),
});

const tableList = z
  .array(z.object({ id: z.string().trim().min(1).max(80), name: z.string().trim().min(1).max(100) }))
  .max(20);
const guestCount = z.number().int().min(0).max(500).optional().nullable();

export const createOrderSchema = z.object({
  /** The terminal chooses the order id before sending, making lost-response retries safe. */
  clientRef: z.guid().optional(),
  counterId: z.guid("Select a counter."),
  orderType: z.enum(POS_ORDER_TYPES).default("DINE_IN"),
  tables: tableList.default([]),
  guestCount,
  customerName: text(150),
  customerMobile: text(30),
  deliveryAddress: text(300),
  note: text(300),
  lines: z.array(orderLine).min(1, "Add at least one item.").max(200),
  /** HELD keeps it on the counter only; OPEN is a running (Pay Later) order. */
  hold: z.boolean().default(false),
  /** Send the new lines to the kitchen right away (prints a KOT). */
  sendToKitchen: z.boolean().default(false),
});

/** For updates: undefined = leave as is, "" or null = clear. */
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v === undefined ? undefined : v || null));

/** Fields left out stay as they are. */
export const updateOrderSchema = z.object({
  orderType: z.enum(POS_ORDER_TYPES).optional(),
  tables: tableList.optional(),
  guestCount,
  customerName: optText(150),
  customerMobile: optText(30),
  deliveryAddress: optText(300),
  note: optText(300),
  /** The lines not yet sent to the kitchen, as they should be now (sent lines cannot change). */
  pendingLines: z.array(orderLine).max(200).optional(),
  hold: z.boolean().optional(),
  sendToKitchen: z.boolean().default(false),
});

/** Merge another running order (a second table of the same party) into this one. */
export const mergeOrderSchema = z.object({ sourceOrderId: z.guid("Pick the order to merge.") });

export const reservationSchema = z.object({
  counterId: z.guid("Select a counter."),
  /** POS setup TABLE id; blank = any table (staff seat the guests). */
  tableId: z.string().trim().max(64).optional(),
  guestName: z.string().trim().min(1, "Enter the guest's name.").max(150),
  mobile: z.string().trim().max(30).optional(),
  guests: z.number().int().min(1).max(500).default(2),
  /** ISO date-time of the booking. */
  reservedFor: z.iso.datetime({ offset: true, message: "Pick the booking date and time." }),
  durationMin: z.number().int().min(15).max(720).default(90),
  note: z.string().trim().max(300).optional(),
});

export const reservationStatusSchema = z.object({
  status: z.enum(["BOOKED", "SEATED", "CANCELLED", "NO_SHOW"]),
});

/** A counter and its tables, for the New Booking form. */
export interface PosBookingCounter {
  id: string;
  code: string;
  name: string;
  tables: { id: string; tableName: string; floorName: string; capacity: number }[];
}

export interface PosReservationDto {
  id: string;
  counterId: string | null;
  tableId: string | null;
  tableName: string | null;
  guestName: string;
  mobile: string | null;
  guests: number;
  reservedFor: string;
  durationMin: number;
  status: "BOOKED" | "SEATED" | "CANCELLED" | "NO_SHOW";
  note: string | null;
  createdBy: string;
}

export const cancelOrderSchema = z.object({
  reason: z.string().trim().min(1, "Enter why the order is cancelled.").max(300),
  managerPin: text(20),
});

export const billOrderSchema = z.object({
  clientRef: z.string().trim().regex(/^[A-Za-z0-9-]{8,64}$/, "Bad bill request id.").optional(),
  discount: z.number().finite().min(0).default(0),
  vatPercent: z.number().finite().min(0).max(100).default(0),
  paymentMethod: z.enum(POS_PAYMENT_METHODS),
  paidAmount: money,
  paymentSplits: z.array(paymentSplitSchema).max(5).optional(),
  voucherCode: text(60),
  redeemPoints: z.number().int().min(0).max(10_000_000).optional(),
  redeemOtp: text(12),
  giftCardCode: text(30),
  customerName: text(150),
  customerMobile: text(30),
  managerPin: text(20),
  /** Optional subset of order lines & quantities for item-by-item split billing on a running table/order. */
  splitLines: z.array(z.object({ lineId: z.guid(), qty: z.number().finite().positive().max(100_000) })).max(200).optional(),
});

export const collectDueSchema = z.object({
  counterId: z.guid("Select a counter."),
  customerMobile: z.string().trim().min(3, "Enter customer mobile.").max(30),
  customerName: text(150),
  amount: z.number().finite().positive("Amount must be greater than 0.").max(1_000_000_000),
  method: z.enum(["CASH", "CARD", "MFS"]).default("CASH"),
  note: text(200),
});

export interface PosDueCustomerDto {
  mobile: string;
  name: string;
  dueTotal: number;
  collectedTotal: number;
  balance: number;
  billCount: number;
  lastSaleAt: string;
}

export interface PosRuntimeConfig {
  hasManagerPin: boolean;
  mushakEnabled: boolean;
  binNumber: string | null;
  foodpandaCommissionPct: number;
  pathaoCommissionPct: number;
  /** Minutes after which a queued or cooking kitchen ticket is late. */
  kitchenLateMinutes: number;
}

export interface PosOrderLineDto {
  id: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  category: string;
  qty: number;
  rate: number;
  amount: number;
  note: string | null;
  ticketId: string | null;
  ticketNumber: string | null;
  kitchenStatus: PosTicketStatus | null;
}

export interface PosOrderDto {
  id: string;
  number: string;
  counterId: string;
  counterName: string;
  sessionId: string | null;
  orderType: PosOrderType;
  /** PENDING: a guest QR order waiting for staff. MERGED: accepted into the table's running order. REJECTED: declined by staff. */
  status: "HELD" | "OPEN" | "BILLING" | "BILLED" | "CANCELLED" | "PENDING" | "MERGED" | "REJECTED";
  tables: { id: string; name: string }[];
  tableRef: string | null;
  guestCount: number | null;
  customerName: string | null;
  customerMobile: string | null;
  deliveryAddress: string | null;
  note: string | null;
  saleId: string | null;
  cancelReason: string | null;
  total: number;
  itemCount: number;
  /** Lines not sent to the kitchen yet. */
  pendingCount: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  billedAt: string | null;
  lines: PosOrderLineDto[];
}

// ── Kitchen tickets (KOT) ───────────────────────────────────────────────────

export const POS_TICKET_STATUSES = ["QUEUED", "PREPARING", "READY", "SERVED", "CANCELLED"] as const;
export type PosTicketStatus = (typeof POS_TICKET_STATUSES)[number];

export const ticketStatusSchema = z.object({ status: z.enum(POS_TICKET_STATUSES) });

export interface PosTicketDto {
  printClaimId?: string;
  id: string;
  number: string;
  status: PosTicketStatus;
  counterId: string;
  counterName: string;
  orderId: string;
  orderNumber: string;
  orderType: PosOrderType;
  tableRef: string | null;
  customerName: string | null;
  createdBy: string;
  createdAt: string;
  startedAt: string | null;
  readyAt: string | null;
  servedAt: string | null;
  /** Minutes after which this ticket, still queued or cooking, is late (its unit's POS setup). */
  lateAfterMin?: number;
  lines: { itemName: string; qty: number; note: string | null }[];
}

/** A table on the counter's floors with what is happening at it now. */
export interface PosTableStatus {
  id: string;
  tableName: string;
  floorName: string;
  capacity: number;
  /** FREE | OCCUPIED | READY (food ready to serve) | RESERVED (set in POS setup, or a booking within the hour) */
  state: "FREE" | "OCCUPIED" | "READY" | "RESERVED";
  /** The next booking of this table today (shown on the floor), if any. */
  reservation?: { id: string; guestName: string; guests: number; at: string } | null;
  orderId: string | null;
  orderNumber: string | null;
  orderTotal: number;
  guestCount: number | null;
  since: string | null;
}
