import { z } from "zod";

/**
 * QR menu: a QR code on each table opens the counter's menu on the guest's phone. The guest
 * sends an order; it waits as PENDING until staff accept it (then it goes to the kitchen)
 * or decline it. No login, no payment: billing stays at the till.
 */

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

export const qrLinksSchema = z.object({
  counterId: z.guid("Select a counter."),
});

/** Guests are strangers: small orders, small quantities. */
export const guestOrderSchema = z.object({
  lines: z
    .array(
      z.object({
        itemId: z.guid(),
        qty: z.number().int("Use whole quantities.").positive("Quantity must be at least 1.").max(20, "At most 20 of one item."),
        note: optionalText(120),
      }),
      { error: "Add at least one item." },
    )
    .min(1, "Add at least one item.")
    .max(30, "At most 30 different items in one order."),
  customerName: optionalText(60),
  guestCount: z.number().int().min(1).max(50).optional().nullable(),
  note: optionalText(200),
});

export const declineGuestOrderSchema = z.object({
  reason: z.string().trim().min(2, "Say why, for the guest.").max(200),
});

export interface QrTableLink {
  tableId: string;
  tableName: string;
  floorName: string;
  token: string;
  /** Relative page path: /menu/<token> */
  path: string;
}

export interface QrLinks {
  counterId: string;
  counterName: string;
  tables: QrTableLink[];
}

export interface GuestMenuItem {
  id: string;
  name: string;
  imageUrl?: string | null;
  category: string;
  rate: number;
}

export interface GuestMenu {
  counterName: string;
  tableName: string;
  /** False when the counter has no open cash session: guests can look, not order. */
  ordering: boolean;
  items: GuestMenuItem[];
}

export type GuestOrderState = "WAITING" | "ACCEPTED" | "DECLINED";

export interface GuestOrderStatus {
  id: string;
  /** Short number the guest can tell the waiter ("QR-…0012" → "12"). */
  code: string;
  state: GuestOrderState;
  /** Kitchen progress once accepted; null before or when unknown. */
  kitchen: "QUEUED" | "PREPARING" | "READY" | "SERVED" | null;
  declineReason: string | null;
  total: number;
  lines: { name: string; qty: number; rate: number; note: string | null }[];
  createdAt: string;
}

export type GuestOrderInput = z.input<typeof guestOrderSchema>;
