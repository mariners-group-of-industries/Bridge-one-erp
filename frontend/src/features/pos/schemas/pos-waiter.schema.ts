import { z } from "zod";
import type { PosOrderDto, PosTableStatus, PosTicketDto } from "./pos-orders.schema";

/**
 * Waiter App: staff take dine-in orders at the table on a phone. Orders go straight to the
 * kitchen; billing stays at the till.
 */

const note = z
  .string()
  .trim()
  .max(200)
  .optional()
  .nullable()
  .transform((v) => (v ? v : null));

const waiterLine = z.object({
  itemId: z.guid(),
  qty: z.number().int("Use whole quantities.").positive("Quantity must be greater than 0.").max(500),
  note,
});

const lines = z.array(waiterLine, { error: "Add at least one item." }).min(1, "Add at least one item.").max(100);
const guestCount = z.number().int().min(1, "At least 1 guest.").max(500).optional().nullable();

export const waiterOpenTableSchema = z.object({
  counterId: z.guid("Select a counter."),
  tableId: z.string({ error: "Pick a table." }).trim().min(1, "Pick a table.").max(80),
  guestCount,
  note: z
    .string()
    .trim()
    .max(300)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null)),
  lines,
});

export const waiterAddItemsSchema = z.object({
  lines,
  guestCount,
});

export interface WaiterCounter {
  id: string;
  code: string;
  name: string;
}

export interface WaiterMenuItem {
  id: string;
  code: string;
  name: string;
  imageUrl?: string | null;
  category: string;
  rate: number;
}

/** Everything the waiter's floor screen shows, in one poll. */
export interface WaiterBoard {
  floor: PosTableStatus[];
  /** Running dine-in orders of the counter (for the table screens). */
  orders: PosOrderDto[];
  /** Kitchen tokens still open; READY ones are waiting to be carried to the table. */
  tickets: PosTicketDto[];
  /** Orders guests sent from the table QR code, waiting for staff to accept or decline. */
  guestOrders: PosOrderDto[];
  serverTime: string;
}

export type WaiterOpenTableInput = z.input<typeof waiterOpenTableSchema>;
export type WaiterAddItemsInput = z.input<typeof waiterAddItemsSchema>;
