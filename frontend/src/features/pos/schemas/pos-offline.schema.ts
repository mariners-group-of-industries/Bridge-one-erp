import { z } from "zod";
import { POS_ORDER_TYPES } from "./pos-orders.schema";

/**
 * Bills the desktop till made while the ERP was out of reach. The till prices them itself
 * (cached item rates, manual discount, VAT %), prints the receipt and uploads them later.
 * No vouchers, points or server offers offline: those need the server at the moment of sale.
 */

const text = (max: number) => z.string().trim().max(max).optional().transform((v) => v || undefined);

/** Offline payment methods: a voucher has to be checked by the server, so it is not one of them. */
export const OFFLINE_PAYMENT_METHODS = ["CASH", "CARD", "MFS"] as const;

export const offlineSaleSchema = z.object({
  /** The till's own id for the bill (UUID); the same bill uploaded twice is saved once. */
  clientRef: z.string().trim().regex(/^[A-Za-z0-9-]{8,64}$/, "Bad offline bill id."),
  /** The number printed on the offline receipt (OFF-…). */
  offlineNumber: z.string().trim().min(1).max(40),
  soldAt: z.iso.datetime({ offset: true }),
  /** The cash session open when the bill was made. */
  sessionId: z.guid().optional(),
  orderType: z.enum(POS_ORDER_TYPES).default("PICKUP"),
  customerName: text(150),
  customerMobile: text(30),
  tableRef: text(100),
  /** Who sold it at the till (the upload may happen under another sign-in). */
  cashier: text(150),
  discount: z.number().finite().min(0).default(0),
  vatPercent: z.number().finite().min(0).max(100).default(0),
  exemptItemIds: z.array(z.guid()).max(200).optional(),
  paymentMethod: z.enum(OFFLINE_PAYMENT_METHODS),
  paidAmount: z.number().finite().min(0),
  lines: z
    .array(
      z.object({
        itemId: z.guid(),
        qty: z.number().finite().positive("Quantity must be greater than 0."),
        rate: z.number().finite().min(0),
        discount: z.number().finite().min(0).optional(),
      }),
    )
    .min(1, "An offline bill has no items.")
    .max(200),
});
export type OfflineSaleInput = z.infer<typeof offlineSaleSchema>;

export const offlineSyncSchema = z.object({
  counterId: z.guid("Select a counter."),
  sales: z.array(z.unknown()).min(1).max(50),
});

export type OfflineSyncStatus = "SYNCED" | "DUPLICATE" | "FAILED";

export interface OfflineSyncResult {
  clientRef: string;
  status: OfflineSyncStatus;
  saleId?: string;
  number?: string;
  error?: string;
}
