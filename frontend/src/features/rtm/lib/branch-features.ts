/**
 * RTM › Configuration › Branch Config › Branch Features: on/off switches of a
 * business unit (branch). Only switches the RTM code really reads are listed.
 * `key` is the Managerium name, kept so users recognise it.
 */
export const BRANCH_FEATURES = {
  outletApprovalRequired: {
    key: "IsOutletApprovalRequiredInRTM",
    label: "Outlet Approval Required",
    description: "New outlets (Outlet Setup and bulk upload) wait for approval before they can take orders. Off: they are approved at once.",
    default: true,
  },
  stockCheckInSecondarySales: {
    key: "IsStockCheckInRTMSecondarySales",
    label: "Stock Check in Secondary Sales",
    description:
      "Retail orders take only items the distributor has: stock less undelivered orders of the last 6 days. Out-of-stock items are hidden on the order and a larger quantity cannot be saved.",
    default: false,
  },
  activeFieldDayRequiredForOrder: {
    key: "IsActiveJourneyRequiredForOrder",
    label: "Active Field Day Required for Order",
    description: "A sales person must have checked in on My Field Day (and not checked out) before saving their own retail order. Orders entered by office users are not affected.",
    default: false,
  },
  orderCreateAboveSrLevel: {
    key: "IsOrderCreateAboveSrLevel",
    label: "Order Create Above SR Level",
    description:
      "On: anyone with the page permission can create retail orders, deliveries and collections. Off: only users assigned at the SR level layer (Territory Config) can create them.",
    default: true,
  },
  damageApprovalRequired: {
    key: "IsDamageApprovalRequiredInRTM",
    label: "Damage (Sales Return) Approval Required",
    description: "A Sales Return waits for approval: stock goes back to the distributor and the outlet is credited only when it is approved.",
    default: false,
  },
} as const;

export type BranchFeature = keyof typeof BRANCH_FEATURES;
export const BRANCH_FEATURE_KEYS = Object.keys(BRANCH_FEATURES) as BranchFeature[];

export interface LayerRoleRow {
  id: string;
  level: number;
  code: string;
  name: string;
  isCustomer: boolean;
  isLast: boolean;
  isSecondLast: boolean;
  isSrLevel: boolean;
  isManpower: boolean;
  /** True when the roles were never saved (worked out from the layers). */
  derived: boolean;
}

export interface BranchConfig {
  businessUnitId: string;
  businessUnits: { id: string; name: string }[];
  layers: LayerRoleRow[];
  /** Territories exist: the layer roles cannot change. */
  locked: boolean;
  features: { feature: BranchFeature; key: string; label: string; description: string; on: boolean }[];
}
