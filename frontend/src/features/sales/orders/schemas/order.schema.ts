import { z } from "zod";
import { optionalText } from "@/lib/validation/fields";
import type { CustomerType } from "../../masters/schemas/masters.schema";
import { orderTotals } from "../lib/order-totals";

// ─── Enums ───────────────────────────────────────────────────────────────────

export const ORDER_STATUSES = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "COMPLETED", "CANCELLED"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
/** As in Managerium: "Pending" waits for approval, "Approved" waits for delivery. */
export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  // A saved order not yet submitted shows as "Pending", as on Managerium.
  DRAFT: "Pending",
  PENDING_APPROVAL: "Waiting Approval",
  APPROVED: "Approved",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
};

/**
 * The status the order list shows and filters by, as on Managerium. Worked out from
 * the stored status, the approval progress and what is delivered:
 * - PENDING: saved, not yet submitted (DRAFT)
 * - WAITING_APPROVAL / IN_REVIEW / IN_PROGRESS: waiting for approval; IN_REVIEW has a
 *   review note this round, IN_PROGRESS has at least one approval stage done
 * - APPROVED_OPEN / APPROVED_PARTIAL: approved, nothing / part delivered (the stored APPROVED, still
 *   accepted by the filter, means both)
 * - DELIVERED: completed by delivery ("Completed")
 * - CLOSED / CLOSED_PARTIAL: closed by hand with nothing / part delivered
 * - CANCELLED
 * (Managerium's "Partially Scheduled" / "Schedule Completed" need delivery schedules, which BridgeOne does not have.)
 */
export const ORDER_VIEW_STATUSES = [
  "PENDING",
  "WAITING_APPROVAL",
  "IN_REVIEW",
  "IN_PROGRESS",
  "APPROVED_OPEN",
  "APPROVED_PARTIAL",
  "DELIVERED",
  "CLOSED",
  "CLOSED_PARTIAL",
  "CANCELLED",
] as const;
export type OrderViewStatus = (typeof ORDER_VIEW_STATUSES)[number];
export const ORDER_VIEW_STATUS_LABELS: Record<OrderViewStatus, string> = {
  PENDING: "Pending",
  WAITING_APPROVAL: "Waiting Approval",
  IN_REVIEW: "In Review",
  IN_PROGRESS: "In Progress",
  APPROVED_OPEN: "Approved",
  APPROVED_PARTIAL: "Approved & Partially Delivered",
  DELIVERED: "Completed",
  CLOSED: "Closed",
  CLOSED_PARTIAL: "Closed & Partially Delivered",
  CANCELLED: "Cancelled",
};
/** Statuses an order may still be edited in: pending, or waiting for approval (its approval then starts over). */
export const EDITABLE_ORDER_STATUSES: readonly OrderStatus[] = ["DRAFT", "PENDING_APPROVAL"];

/** Rows per page of the order list, as in Managerium. */
export const ORDER_PAGE_SIZES = [25, 50, 100, 200] as const;

/** "Type" offered on the order and delivery forms, as in Managerium. */
export const ORDER_TYPES = ["SALES", "SAMPLE", "GIFT", "RND", "WARRANTY", "REPLACEMENT", "SERVICE", "MOCK_UP", "OPENING", "PROJECT"] as const;
/** EXPORT is no longer offered but old records may carry it. */
export type OrderType = (typeof ORDER_TYPES)[number] | "EXPORT";
/** Every stored type, for validation (an old EXPORT order can still be saved). */
export const ALL_ORDER_TYPES = [...ORDER_TYPES, "EXPORT"] as const;
export const ORDER_TYPE_LABELS: Record<OrderType, string> = {
  SALES: "Sales",
  SAMPLE: "Sample",
  GIFT: "Gift",
  RND: "R&D",
  WARRANTY: "Warranty",
  REPLACEMENT: "Replacement",
  SERVICE: "Service",
  MOCK_UP: "Mock Up",
  OPENING: "Opening",
  PROJECT: "Project",
  EXPORT: "Export",
};

export const PAYMENT_METHODS = ["CASH", "CREDIT", "BANK", "CHEQUE", "MOBILE_BANKING"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  CASH: "Cash",
  CREDIT: "Credit",
  BANK: "Bank",
  CHEQUE: "Cheque",
  MOBILE_BANKING: "Mobile Banking",
};

export const HOLD_REASONS = ["CREDIT_LIMIT_EXCEEDED", "OVERDUE_BALANCE", "APPROVAL_PIPELINE"] as const;
export type HoldReason = (typeof HOLD_REASONS)[number];
export const HOLD_REASON_LABELS: Record<HoldReason, string> = {
  CREDIT_LIMIT_EXCEEDED: "Credit limit exceeded",
  OVERDUE_BALANCE: "Overdue balance",
  APPROVAL_PIPELINE: "Approval pipeline",
};

/** `approve` clears the actor's own stage; `clear` approves every remaining stage (super approver); `review` only adds a note. */
export const ORDER_ACTIONS = ["submit", "review", "approve", "clear", "reject", "reverse", "cancel", "complete"] as const;
export type OrderAction = (typeof ORDER_ACTIONS)[number];
export const ORDER_ACTION_LABELS: Record<OrderAction, string> = {
  submit: "Submit",
  review: "Review",
  approve: "Approve",
  clear: "Approve & Clear",
  reject: "Reject",
  reverse: "Reverse",
  cancel: "Cancel Order",
  complete: "Close Order",
};

// ─── Input ───────────────────────────────────────────────────────────────────

export const MAX_ORDER_LINES = 300;
const MAX_AMOUNT = 999_999_999_999;
const isoDate = (label: string) => z.iso.date({ error: `${label} is required.` });
const money = (label: string) =>
  z.number({ error: `${label} must be a number.` }).min(0, `${label} cannot be negative.`).max(MAX_AMOUNT);
const percent = (label: string) =>
  z.number({ error: `${label} must be a number.` }).min(0, `${label} cannot be negative.`).max(100, `${label} can be at most 100.`);
const optionalId = z.guid().nullish().transform((value) => value ?? null);

export const orderLineSchema = z.object({
  itemId: z.guid({ error: "Select an item." }),
  qty: z.number({ error: "Quantity must be a number." }).gt(0, "Quantity must be more than 0.").max(MAX_AMOUNT),
  unitPrice: money("Unit price"),
  discountPercent: percent("Discount %"),
  vatPercent: percent("VAT %"),
  aitPercent: percent("AIT %"),
});
export type OrderLineInputValues = z.input<typeof orderLineSchema>;

export const orderInputSchema = z
  .object({
    officeId: z.guid({ error: "Select an office." }),
    customerId: z.guid({ error: "Select a customer." }),
    salesPersonId: optionalId,
    quotationId: optionalId,
    priceListId: optionalId,
    /** Custom Offer: apply only this offer; every applicable offer when empty. */
    offerId: optionalId,
    shipToAddressId: optionalId,
    orderType: z.enum(ALL_ORDER_TYPES),
    paymentMethod: z.enum(PAYMENT_METHODS),
    orderDate: isoDate("Create date"),
    expectedDeliveryDate: isoDate("Exp. delivery date"),
    priceIncludesVat: z.boolean(),
    isForeign: z.boolean(),
    shippingAddress: optionalText("Ship to", 500),
    contactPerson: optionalText("Contact to", 150),
    referredBy: optionalText("Referred by", 150),
    refCustomerPo: optionalText("Ref customer PO", 60),
    refCustomerPoDate: z.iso.date().nullish().transform((value) => value ?? null),
    refCustomerPoAmount: money("Ref customer PO amount").nullish().transform((value) => value ?? null),
    refInvoice: optionalText("Ref invoice", 60),
    refProjectOutlet: optionalText("Ref project/outlet", 150),
    paymentTermDays: z
      .number({ error: "Payment term days must be a number." })
      .int("Payment term days must be a whole number.")
      .min(0, "Payment term days cannot be negative.")
      .max(365, "Payment term days can be at most 365."),
    dueLimit: money("Due limit"),
    remarks: optionalText("Remarks", 500),
    terms: optionalText("Terms and conditions", 4000),
    discountAmount: money("Discount"),
    deliveryCharge: money("Delivery charge"),
    unloadingCharge: money("Unloading charge"),
    lines: z
      .array(orderLineSchema)
      .min(1, "Add at least one item.")
      .max(MAX_ORDER_LINES, `At most ${MAX_ORDER_LINES} items.`),
  })
  .refine((input) => new Set(input.lines.map((line) => line.itemId)).size === input.lines.length, {
    error: "An item can only be selected once per sales order.",
    path: ["lines"],
  })
  .refine((input) => input.expectedDeliveryDate >= input.orderDate, {
    error: "Exp. delivery date cannot be before the create date.",
    path: ["expectedDeliveryDate"],
  })
  .refine(
    (input) =>
      input.discountAmount <=
      orderTotals(input.lines, { priceIncludesVat: input.priceIncludesVat, discountAmount: 0, deliveryCharge: 0, unloadingCharge: 0 })
        .itemsTotal,
    { error: "Discount cannot be more than the items total.", path: ["discountAmount"] },
  );
export type OrderInput = z.input<typeof orderInputSchema>;

export const orderUpdateSchema = z.object({
  version: z.iso.datetime({ error: "Reload the order and try again." }),
  data: orderInputSchema,
});

export const orderActionSchema = z.object({
  action: z.enum(ORDER_ACTIONS),
  version: z.iso.datetime({ error: "Reload the order and try again." }),
  remarks: optionalText("Remarks", 500),
  /** The browser's local date, used for the credit check on submit. */
  today: z.iso.date(),
});

const optionalUuid = z.guid().optional();
export const orderListQuerySchema = z
  .object({
    officeId: optionalUuid,
    customerGroupId: optionalUuid,
    zoneId: optionalUuid,
    territoryId: optionalUuid,
    routeId: optionalUuid,
    sectionId: optionalUuid,
    salesPersonId: optionalUuid,
    /**
     * One status, or several comma-separated, as the multi-select sends them: the list's
     * view statuses (ORDER_VIEW_STATUSES) or, for older links, stored statuses (DRAFT, PENDING_APPROVAL, COMPLETED …).
     */
    status: z
      .string()
      .trim()
      .optional()
      .refine(
        (value) => !value || value.split(",").every((status) => (ORDER_VIEW_STATUSES as readonly string[]).includes(status) || (ORDER_STATUSES as readonly string[]).includes(status)),
        { error: "Unknown order status." },
      ),
    holdReason: z.enum(HOLD_REASONS).optional(),
    /** Delivery pending reason set on the Approved SO tab. */
    pendingReasonId: optionalUuid,
    /** "Order By": the user who entered the order. */
    createdBy: z.string().trim().min(1).max(100).optional(),
    paymentMethod: z.enum(PAYMENT_METHODS).optional(),
    orderType: z.enum(ALL_ORDER_TYPES).optional(),
    customerId: optionalUuid,
    /** SO no, customer name / code, customer PO or project/outlet. */
    search: z.string().trim().max(100).optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
  })
  .refine((query) => !query.from || !query.to || query.from <= query.to, {
    error: "From Date must be on or before To Date.",
    path: ["to"],
  });
export type OrderListQuery = z.infer<typeof orderListQuerySchema>;

/** Multilayer Approval › Sales Order: pending orders, optionally by SO date. */
export const orderApprovalQuerySchema = z
  .object({
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    /** The browser's local date: balances are as of this day. */
    today: z.iso.date(),
  })
  .refine((query) => !query.from || !query.to || query.from <= query.to, {
    error: "From Date must be on or before To Date.",
    path: ["to"],
  });
export type OrderApprovalQuery = z.infer<typeof orderApprovalQuerySchema>;

// ─── DTOs ────────────────────────────────────────────────────────────────────

/** One order waiting for approval, with the customer's credit position (Managerium's approval list). */
export interface OrderApprovalRow {
  id: string;
  number: string;
  orderDate: string;
  /** When it was (last) sent for approval. */
  requestDate: string | null;
  /** Sales force of the order, else who entered it. */
  requestBy: string | null;
  /** The stage waiting now, e.g. "Stage 1 · RSM (Any person)"; null = single layer. */
  stage: string | null;
  customerId: string;
  customerCode: string;
  customerName: string;
  territory: string | null;
  /** Deliveries − returns − collections (negative = paid ahead). */
  ledgerBalance: number;
  salesTotal: number;
  creditLimit: number | null;
  /** Delivered and not yet collected. */
  outstanding: number;
  holdReason: HoldReason | null;
  /** Latest review note, if any. */
  review: string | null;
  updatedAt: string;
}

export interface OrderApprovalQueue {
  rows: OrderApprovalRow[];
  /** True when more orders are pending than listed. */
  truncated: boolean;
}

export interface OrderListRow {
  id: string;
  number: string;
  status: OrderStatus;
  /** What the list shows (Managerium's status). */
  viewStatus: OrderViewStatus;
  holdReason: HoldReason | null;
  pendingReasonName: string | null;
  orderDate: string;
  expectedDeliveryDate: string;
  officeName: string;
  customerCode: string;
  customerName: string;
  customerType: CustomerType;
  refProjectOutlet: string | null;
  shippingAddress: string | null;
  zone: string | null;
  territory: string | null;
  route: string | null;
  section: string | null;
  refCustomerPo: string | null;
  refCustomerPoDate: string | null;
  refCustomerPoAmount: number | null;
  refInvoice: string | null;
  salesTotal: number;
  salesPersonName: string | null;
  createdByName: string | null;
  orderType: OrderType;
  paymentMethod: PaymentMethod;
  updatedAt: string;
}

export interface OrderList {
  rows: OrderListRow[];
  /** Sum of salesTotal over all matching orders (not only the returned rows). */
  totalAmount: number;
  totalCount: number;
  /** Users who entered orders in scope ("Order By" filter). */
  creators: { id: string; name: string }[];
}

export interface OrderLine {
  id: string;
  lineNo: number;
  itemId: string;
  itemCode: string;
  itemName: string;
  uom: string;
  altUom: string | null;
  altUomFactor: number | null;
  qty: number;
  deliveredQty: number;
  unitPrice: number;
  mrp: number | null;
  discountPercent: number;
  vatPercent: number;
  aitPercent: number;
  grossAmount: number;
  lineTotal: number;
  baseAmount: number;
  vatAmount: number;
  aitAmount: number;
}

export interface OrderEvent {
  id: string;
  action: string;
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus;
  remarks: string | null;
  actorId: string;
  actorName: string | null;
  createdAt: string;
}

/** A file on the order (the paperclip). */
export interface OrderAttachment {
  id: string;
  originalName: string;
  mimeType: string;
  size: number;
  createdAt: string;
}

export interface OrderDetail {
  id: string;
  number: string;
  status: OrderStatus;
  holdReason: HoldReason | null;
  businessUnitId: string;
  companyName: string;
  officeId: string;
  officeName: string;
  officeAddress: string;
  customerId: string;
  customerCode: string;
  customerName: string;
  customerPhone: string | null;
  customerGroup: string | null;
  territory: string | null;
  salesPersonId: string | null;
  salesPersonName: string | null;
  quotationId: string | null;
  quotationNumber: string | null;
  priceListId: string | null;
  priceListName: string | null;
  offerId: string | null;
  offerName: string | null;
  attachments: OrderAttachment[];
  shipToAddressId: string | null;
  orderType: OrderType;
  paymentMethod: PaymentMethod;
  orderDate: string;
  expectedDeliveryDate: string;
  priceIncludesVat: boolean;
  isForeign: boolean;
  shippingAddress: string | null;
  billingAddress: string | null;
  contactPerson: string | null;
  referredBy: string | null;
  refCustomerPo: string | null;
  refCustomerPoDate: string | null;
  refCustomerPoAmount: number | null;
  refInvoice: string | null;
  refProjectOutlet: string | null;
  paymentTermDays: number;
  dueLimit: number;
  remarks: string | null;
  terms: string | null;
  totalQty: number;
  itemsTotal: number;
  itemsBase: number;
  vatAmount: number;
  aitAmount: number;
  discountAmount: number;
  deliveryCharge: number;
  unloadingCharge: number;
  salesTotal: number;
  createdBy: string;
  updatedBy: string;
  /** Display names of createdBy / updatedBy. */
  createdByName: string | null;
  updatedByName: string | null;
  /** Delivery pending reason (Approved SO tab). */
  pendingReasonName: string | null;
  /** Why the order was closed or cancelled. */
  closedRemarks: string | null;
  submittedAt: string | null;
  approvedAt: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
  lines: OrderLine[];
  events: OrderEvent[];
}
