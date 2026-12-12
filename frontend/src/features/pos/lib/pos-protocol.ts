/** Additive wire contract shared by the ERP browser terminal and desktop tills. */
export const POS_PROTOCOL = {
  version: 2,
  capabilities: ["idempotent-sales", "idempotent-orders", "idempotent-billing", "offline-line-discounts", "offline-vat-exemptions", "sale-cost-snapshot", "acknowledged-kitchen-printing"],
} as const;
