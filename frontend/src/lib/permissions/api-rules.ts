import { featureForPath, grantsAllow, grantsAllowInModule, PERMISSION_ADMIN_FEATURE, type AccessGrants, type PermissionAction } from "./registry";

/**
 * Which permission each API request needs. An API path that starts with its
 * page's path (`/api/sales/orders/…` → page `/sales/orders`) needs no entry: the
 * page is found automatically. The rules below cover everything else; a route
 * that matches neither is denied to everyone but the master account
 * (tests/api-auth.test.ts fails when a route has no mapping).
 *
 * Patterns are matched segment by segment, `*` standing for one segment; the
 * most specific pattern wins.
 */

/** Modules (navigation ids) whose pages read shared lookups. */
type ModuleId = "purchase" | "inventory" | "assets" | "production" | "sales" | "account" | "hrm" | "configuration" | "rtm" | "pos";

export interface ApiRule {
  /** Page whose permission writes (and, unless `read` says otherwise, reads) need. */
  feature?: string;
  /**
   * Other pages whose permission also opens this API (one API serving several pages).
   * The handler then checks the exact page of each record (lib/permissions/require.ts).
   */
  alsoFeatures?: readonly string[];
  /** Fixed action instead of the one derived from method and path. */
  action?: PermissionAction;
  /** Who may read (GET/HEAD): any ERP user, or anyone who can view a page of these modules. */
  read?: "signed-in" | { anyViewIn: readonly ModuleId[] };
  /** Treat POST as a read too (e.g. building an export from data the client already shows). */
  postIsRead?: boolean;
  /** Only the master account (seeding, one-off maintenance). */
  masterOnly?: boolean;
  /**
   * Employee Self Service: any signed-in user, every method. The handler works
   * only on the employee linked to the session's login (features/ess/server/identity.ts),
   * never on an id from the request, so no page permission is needed.
   */
  self?: boolean;
}

const PAGE = {
  companyProfile: "/configuration/business-config/company-profile",
  businessUnits: "/configuration/business-config/business-units",
  employee: "/configuration/entity-master-data/employee",
  item: "/configuration/entity-master-data/item-profile",
  customer: "/configuration/entity-master-data/customer-profile",
  supplier: "/configuration/entity-master-data/supplier-profile",
  offer: "/configuration/sales-config/offer-setup",
  customerPrice: "/configuration/sales-config/customer-price-setup",
  salesSetup: "/configuration/sales-config/sales-setup",
  standardPrice: "/configuration/sales-config/standard-price-setup",
  wallet: "/configuration/sales-config/wallet-setup",
  returnPrice: "/configuration/sales-config/sales-return",
  approval: "/configuration/security/approval-setup",
  userGroup: "/configuration/security/user-group",
  permissionGroup: PERMISSION_ADMIN_FEATURE,
  apiTokens: "/configuration/gateways/api-configuration",
} as const;

const MASTER_DATA_READERS: readonly ModuleId[] = ["configuration", "sales", "production", "purchase", "inventory"];
const SALES_READERS: readonly ModuleId[] = ["configuration", "sales"];
const ALL_MODULES: readonly ModuleId[] = ["purchase", "inventory", "production", "sales", "account", "hrm", "configuration"];

export const API_RULES: Record<string, ApiRule> = {
  // ── Home ──
  "/api/home": { read: "signed-in" },

  // ── Employee Self Service (own records only; see ApiRule.self) ──
  "/api/ess": { self: true },
  // Each My Workspace page's data needs that page (granted to everyone unless denied).
  "/api/ess/dashboard": { self: true, feature: "/employee/dashboard" },
  "/api/ess/profile": { self: true, feature: "/employee/profile" },
  "/api/ess/attendance": { self: true, feature: "/employee/attendance", alsoFeatures: ["/employee/daily-attendance"] },
  "/api/ess/attendance/day": { self: true, feature: "/employee/daily-attendance", alsoFeatures: ["/employee/attendance"] },
  "/api/ess/calendar": { self: true, feature: "/employee/calendar" },
  "/api/ess/attendance-corrections": { self: true, feature: "/employee/attendance-corrections" },
  "/api/ess/leave": { self: true, feature: "/employee/leave/apply", alsoFeatures: ["/employee/leave/history", "/employee/leave"] },
  "/api/ess/payslips": { self: true, feature: "/employee/payslips" },

  // ── BRG Connect file downloads (only `connect/` uploads are served; see the route) ──
  "/api/storage": { read: "signed-in" },

  // ── Configuration › Business Config (offices, warehouses and terms are read everywhere) ──
  "/api/configuration/company": { feature: PAGE.companyProfile, read: "signed-in" },
  "/api/configuration/business-units": { feature: PAGE.businessUnits, read: "signed-in" },
  "/api/configuration/offices": { feature: PAGE.businessUnits, read: "signed-in" },
  "/api/configuration/warehouses": { feature: PAGE.businessUnits, read: "signed-in" },
  "/api/configuration/terms": { feature: PAGE.businessUnits, read: "signed-in" },
  "/api/configuration/org-options": { read: "signed-in" },
  "/api/configuration/roles": { feature: PAGE.employee, read: "signed-in" },

  // ── Configuration › Entity Master Data ──
  "/api/configuration/entity-master-data/employees": { feature: PAGE.employee },
  "/api/configuration/entity-master-data/employees/form-options": { feature: PAGE.employee, read: { anyViewIn: ["configuration", "hrm"] } },
  "/api/configuration/entity-master-data/employees/filter-options": { feature: PAGE.employee, read: { anyViewIn: ["configuration", "hrm"] } },
  // Login credentials and data access decide who can sign in and what they see: permission administrators only.
  "/api/configuration/entity-master-data/employees/*/credentials": { feature: PAGE.permissionGroup, action: "manage" },
  "/api/configuration/entity-master-data/employees/*/org-access": { feature: PAGE.permissionGroup, action: "manage" },
  "/api/configuration/entity-master-data/items": { feature: PAGE.item },
  "/api/configuration/entity-master-data/items/categories": { feature: PAGE.item, read: { anyViewIn: MASTER_DATA_READERS } },
  "/api/configuration/entity-master-data/items/divisions": { feature: PAGE.item, read: { anyViewIn: MASTER_DATA_READERS } },
  "/api/configuration/entity-master-data/items/uoms": { feature: PAGE.item, read: { anyViewIn: MASTER_DATA_READERS } },
  "/api/configuration/entity-master-data/items/tax-setups": { feature: PAGE.item, action: "create" },
  "/api/configuration/entity-master-data/items/form-options": { feature: PAGE.item, read: { anyViewIn: MASTER_DATA_READERS } },
  "/api/configuration/entity-master-data/items/filter-options": { feature: PAGE.item },
  // Ids only (no names/prices): every module marks batch items with the batch icon.
  "/api/configuration/entity-master-data/items/batch-ids": { feature: PAGE.item, read: "signed-in" },
  "/api/configuration/entity-master-data/customers": { feature: PAGE.customer },
  "/api/configuration/entity-master-data/customers/form-options": { feature: PAGE.customer, read: { anyViewIn: SALES_READERS } },
  "/api/configuration/entity-master-data/customers/groups": { feature: PAGE.customer, read: { anyViewIn: SALES_READERS } },
  "/api/configuration/entity-master-data/customers/sections": { feature: PAGE.customer, read: { anyViewIn: SALES_READERS } },
  "/api/configuration/entity-master-data/customers/tax-brackets": { feature: PAGE.customer, read: { anyViewIn: SALES_READERS } },
  "/api/configuration/entity-master-data/customers/thanas": { feature: PAGE.customer, read: { anyViewIn: SALES_READERS } },
  "/api/configuration/entity-master-data/customers/sales-force": { feature: PAGE.customer, read: { anyViewIn: SALES_READERS } },
  "/api/configuration/entity-master-data/suppliers": { feature: PAGE.supplier },
  "/api/configuration/entity-master-data/suppliers/form-options": { feature: PAGE.supplier, read: { anyViewIn: ["configuration", "purchase"] } },
  "/api/configuration/entity-master-data/suppliers/groups": { feature: PAGE.supplier, read: { anyViewIn: ["configuration", "purchase"] } },
  "/api/configuration/entity-master-data/suppliers/tax-brackets": { feature: PAGE.supplier, read: { anyViewIn: ["configuration", "purchase"] } },
  "/api/configuration/entity-master-data/suppliers/thanas": { feature: PAGE.supplier, read: { anyViewIn: ["configuration", "purchase"] } },

  // ── Configuration › Sales Config ──
  "/api/configuration/sales-config/offers": { feature: PAGE.offer },
  "/api/configuration/sales-config/offers/options": { feature: PAGE.offer, read: { anyViewIn: SALES_READERS } },
  "/api/configuration/sales-config/customer-prices": { feature: PAGE.customerPrice },
  "/api/configuration/sales-config/customer-prices/options": { feature: PAGE.customerPrice, read: { anyViewIn: SALES_READERS } },
  "/api/configuration/sales-config/territories": { feature: PAGE.salesSetup },
  "/api/configuration/sales-config/territories/nodes/*/employees": { feature: PAGE.salesSetup, action: "edit" },
  "/api/configuration/sales-config/territories/nodes/*/sales-reps": { feature: PAGE.salesSetup, action: "edit" },
  "/api/configuration/sales-config/territories/customers": { feature: PAGE.salesSetup, read: { anyViewIn: SALES_READERS } },
  "/api/configuration/sales-config/standard-prices": { feature: PAGE.standardPrice },
  "/api/configuration/sales-config/standard-prices/options": { feature: PAGE.standardPrice, read: { anyViewIn: SALES_READERS } },
  "/api/configuration/sales-config/wallets": { feature: PAGE.wallet },
  "/api/configuration/sales-config/wallets/options": { feature: PAGE.wallet, read: { anyViewIn: SALES_READERS } },
  "/api/configuration/sales-config/return-prices": { feature: PAGE.returnPrice },
  "/api/configuration/sales-config/return-prices/options": { feature: PAGE.returnPrice, read: { anyViewIn: SALES_READERS } },

  // ── Configuration › Identity & Security ──
  "/api/configuration/security/approval-pipelines": { feature: PAGE.approval },
  "/api/configuration/security/approval-pipelines/options": { feature: PAGE.approval, read: { anyViewIn: ALL_MODULES } },
  "/api/configuration/security/user-groups": { feature: PAGE.userGroup },
  "/api/configuration/security/user-groups/user-options": { feature: PAGE.userGroup, read: { anyViewIn: ["configuration"] } },
  "/api/configuration/security/permission-groups": { feature: PAGE.permissionGroup },
  "/api/configuration/security/permission-groups/*/users": { feature: PAGE.permissionGroup, action: "manage" },
  "/api/configuration/security/permissions/definitions": { read: "signed-in" },
  "/api/configuration/security/users": { feature: PAGE.permissionGroup, action: "manage" },

  // ── Configuration › Community & Gateways ──
  "/api/configuration/gateways/api-tokens": { feature: PAGE.apiTokens },
  "/api/configuration/gateways/attendance-devices/options": { feature: "/configuration/gateways/attendance-devices", read: { anyViewIn: ["configuration", "hrm"] } },
  "/api/configuration/gateways/attendance-notifications": { feature: "/configuration/gateways/attendance-notifications" },

  // ── Production ("Add new" process from the entry form) ──
  "/api/production/processes": { feature: "/production/entries" },
  // Business units and offices for every Production list filter.
  "/api/production/offices": { read: { anyViewIn: ["production"] } },

  // ── HRM ──
  "/api/hrm/options": { read: { anyViewIn: ["hrm"] } },

  // ── HRM › Workspace Analytics ──
  "/api/hrm/workspace-analytics/options": { feature: "/hrm/workspace-analytics", read: { anyViewIn: ["hrm"] } },
  "/api/hrm/workspace-analytics/overview": { feature: "/hrm/workspace-analytics" },
  "/api/hrm/workspace-analytics/attendance": { feature: "/hrm/workspace-analytics" },
  "/api/hrm/workspace-analytics/leave": { feature: "/hrm/workspace-analytics" },
  "/api/hrm/workspace-analytics/workforce": { feature: "/hrm/workspace-analytics" },
  "/api/hrm/workspace-analytics/departments": { feature: "/hrm/workspace-analytics" },
  "/api/hrm/workspace-analytics/payroll": { feature: "/hrm/workspace-analytics" },
  // The calendar list is read by Calendar Assign and the Attendance page's calendar info.
  "/api/hrm/calendar-assign/calendars": { feature: "/hrm/calendar-assign", read: { anyViewIn: ["hrm"] } },
  "/api/hrm/overtime": { feature: "/hrm/overtime" },
  "/api/hrm/payroll-report": { feature: "/hrm/payroll-report" },
  // Releasing approved payslips to employees is an approver's decision.
  "/api/hrm/payroll/batches/*/publish": { feature: "/hrm/payroll", action: "approve" },
  "/api/hrm/bonus": { feature: "/hrm/compensation/bonus" },
  "/api/hrm/increments": { feature: "/hrm/talent/increment" },
  "/api/hrm/governance/checklist": { feature: "/hrm/governance/settings" },
  "/api/hrm/governance/policies": { feature: "/hrm/governance/settings" },
  "/api/hrm/governance/records": { feature: "/hrm/governance/settings" },
  "/api/hrm/governance/pending": { feature: "/hrm/governance/pending-approval" },
  "/api/hrm/self-service/leaves": { feature: "/hrm/self-service/leave-movement" },
  "/api/hrm/self-service/movements": { feature: "/hrm/self-service/leave-movement" },
  // An employee's own attendance change requests (always for themselves; HR decides in Pending Approval).
  "/api/hrm/self-service/attendance-requests": { feature: "/hrm/self-service/leave-movement" },
  "/api/hrm/self-service/attendance-requests/*/withdraw": { feature: "/hrm/self-service/leave-movement", action: "edit" },

  // ── Sales (masters are kept in Configuration › Sales Config › Sales Setup; lookups read by every sales page) ──
  "/api/sales/bills": { feature: "/sales/collections" },
  "/api/sales/commissions": { feature: "/sales/targets" },
  "/api/sales/customers": { feature: PAGE.salesSetup, read: { anyViewIn: SALES_READERS } },
  "/api/sales/items": { feature: PAGE.salesSetup, read: { anyViewIn: SALES_READERS } },
  "/api/sales/sales-persons": { feature: PAGE.salesSetup, read: { anyViewIn: SALES_READERS } },
  // Vehicle Create is also offered on the delivery form: Sales Delivery's Create allows it too.
  "/api/sales/vehicles": { feature: PAGE.salesSetup, alsoFeatures: ["/sales/deliveries"], read: { anyViewIn: SALES_READERS } },
  "/api/sales/stock": { feature: PAGE.salesSetup, read: { anyViewIn: SALES_READERS } },
  "/api/sales/setup": { feature: PAGE.salesSetup, read: { anyViewIn: SALES_READERS } },
  // Rates and offers for order / quotation / return forms: a calculation, not a change.
  "/api/sales/pricing": { read: { anyViewIn: SALES_READERS }, postIsRead: true },
  "/api/sales/drivers": { read: { anyViewIn: ["sales"] } },
  "/api/sales/gl-accounts": { read: { anyViewIn: ["sales"] } },
  "/api/sales/warehouses": { read: { anyViewIn: ["sales"] } },
  "/api/sales/lookups": { read: { anyViewIn: ["sales"] } },
  "/api/sales/table-export": { read: { anyViewIn: ["sales"] }, postIsRead: true },

  // ── POS ──
  // The business-unit picker on POS setup and R&C pages.
  "/api/pos/setup/business-units": { read: { anyViewIn: ["pos"] } },
  // The till's own setup lists (money notes, modifiers, combos), read by the web and desktop tills.
  "/api/pos/setup": { feature: "/pos/terminal", alsoFeatures: ["/pos/setup"], action: "view" },
  // Everything else under POS Setup stays with the POS Setup page.
  "/api/pos/setup/*": { feature: "/pos/setup" },
  // Fast single-call terminal bootstrap, live poll, and shift cash movement.
  "/api/pos/terminal/bootstrap": { feature: "/pos/terminal", action: "view" },
  "/api/pos/terminal/live": { feature: "/pos/terminal", action: "view" },
  "/api/pos/terminal/session/cash": { feature: "/pos/terminal", action: "create" },
  "/api/pos/terminal/due/collect": { feature: "/pos/terminal", action: "create" },
  // A price check on the terminal: nothing is saved.
  "/api/pos/terminal/quote": { feature: "/pos/terminal", action: "view" },
  // Kitchen tickets: worked from the Kitchen Display page or the terminal.
  "/api/pos/terminal/kitchen": { feature: "/pos/kitchen", alsoFeatures: ["/pos/terminal"] },
  // Orders: taken at the terminal, also listed / cancelled on Running Orders.
  "/api/pos/terminal/orders": { feature: "/pos/terminal", alsoFeatures: ["/pos/orders"] },
  // Guest QR orders: accepted / declined from the QR Menu page, Running Orders, the Waiter App or a till.
  "/api/pos/qr-menu/orders": { feature: "/pos/qr-menu", alsoFeatures: ["/pos/orders", "/pos/waiter", "/pos/terminal"] },

  // Executive summary (sales, approvals, bank balances per unit): anyone who can view an accounts page.
  "/api/executive/summary": { read: { anyViewIn: ["account"] } },

  // ── Accounts (every accounts page loads the shared store; all-data filters by page itself) ──
  "/api/accounts/all-data": { read: { anyViewIn: ["account"] } },
  "/api/accounts/dashboard": { feature: "/accounts", read: { anyViewIn: ["account"] } },
  "/api/accounts/seed": { masterOnly: true },
  "/api/accounts/party-ledger": { feature: "/accounts/financial-reports" },
  "/api/accounts/other-reports": { feature: "/accounts/other-reports" },
  // Names for the journal and expense forms: any accounts page may read them.
  "/api/accounts/parties": { read: { anyViewIn: ["account"] } },
  "/api/accounts/chart-of-accounts": { feature: "/accounts/chart-of-accounts", read: { anyViewIn: ["account"] } },
  "/api/accounts/coa-permissions": { feature: "/accounts/chart-of-accounts", read: { anyViewIn: ["account"] } },
  "/api/accounts/cost-centers": { feature: "/accounts/center-setup", read: { anyViewIn: ["account"] } },
  // Banking, cheque books / received cheques (Cheque Setup) and issued cheques (Cheque Issue)
  // share one API; the handler checks the page of each record type.
  "/api/accounts/banking": {
    feature: "/accounts/banking",
    alsoFeatures: ["/accounts/cheque-setup", "/accounts/cheque-issue"],
    read: { anyViewIn: ["account"] },
  },

  // ── Purchase (/api/v1) ──
  "/api/v1/master": { read: { anyViewIn: ["purchase", "inventory"] } },
  "/api/v1/master/suppliers": { feature: PAGE.supplier, read: { anyViewIn: ["purchase", "inventory"] } },
  "/api/v1/master/items": { feature: PAGE.item, read: { anyViewIn: ["purchase", "inventory"] } },
  "/api/v1/purchase/dashboard": { read: { anyViewIn: ["purchase"] } },
  "/api/v1/purchase/reports": { feature: "/purchase/reports" },
  "/api/v1/purchase/reports/export-csv": { feature: "/purchase/reports", action: "view" },
  "/api/v1/purchase/requisitions": { feature: "/purchase/requisitions" },
  "/api/v1/purchase/requisitions/*/cancel": { feature: "/purchase/requisitions", action: "delete" },
  "/api/v1/purchase/requisitions/*/reverse": { feature: "/purchase/requisitions", action: "edit" },
  "/api/v1/purchase/requisitions/*/method": { feature: "/purchase/requisitions", action: "edit" },
  "/api/v1/purchase/orders": { feature: "/purchase/orders" },
  "/api/v1/purchase/orders/*/cancel": { feature: "/purchase/orders", action: "delete" },
  "/api/v1/purchase/orders/*/close": { feature: "/purchase/orders", action: "edit" },
  "/api/v1/purchase/orders/*/reverse": { feature: "/purchase/orders", action: "edit" },
  "/api/v1/purchase/receive": { feature: "/purchase/receive" },
  "/api/v1/purchase/receive/*/cancel": { feature: "/purchase/receive", action: "delete" },
  "/api/v1/purchase/receipts": { feature: "/purchase/receive" },
  "/api/v1/purchase/receipts/*/cancel": { feature: "/purchase/receive", action: "delete" },
  "/api/v1/purchase/receive/*/accounting": { feature: "/purchase/receive" },
  "/api/v1/purchase/receipts/*/accounting": { feature: "/purchase/receive" },
  "/api/v1/purchase/analytics": { feature: "/purchase/analytics" },
  "/api/v1/purchase/returns": { feature: "/purchase/returns" },
  "/api/v1/purchase/returns/*/cancel": { feature: "/purchase/returns", action: "delete" },
  "/api/v1/purchase/supplier-payments": { feature: "/purchase/supplier-payments" },
  "/api/v1/purchase/supplier-payments/payables-pdf": { feature: "/purchase/supplier-payments", action: "view" },
  "/api/v1/purchase/supplier-payments/*/cancel": { feature: "/purchase/supplier-payments", action: "delete" },
  "/api/v1/purchase/supplier-bills": { feature: "/purchase/supplier-payments" },
  // Approving bills releases them for payment.
  "/api/v1/purchase/supplier-bills/*/approve": { feature: "/purchase/supplier-payments", action: "approve" },
  "/api/v1/purchase/supplier-bills/approve-pending": { feature: "/purchase/supplier-payments", action: "approve" },
  "/api/v1/purchase/supplier-bills/*/cancel": { feature: "/purchase/supplier-payments", action: "delete" },

  // ── RTM (/api/rtm/<page>/… maps to its page automatically) ──
  "/api/rtm/lookups": { read: { anyViewIn: ["rtm"] } },
  "/api/rtm/offices": { read: { anyViewIn: ["rtm"] } },
  "/api/rtm/stock": { read: { anyViewIn: ["rtm"] } },
  // Issuing moves stock that was already approved: the Issue page edits the transfer.
  "/api/rtm/distributor-stock-transfer-issue/*/issue": { feature: "/rtm/distributor-stock-transfer-issue", action: "edit" },
  "/api/rtm/distributor-stock-transfer-request/*/cancel": { feature: "/rtm/distributor-stock-transfer-request", action: "edit" },
  // The request form picks items (with stock) from the Issue page's item list.
  "/api/rtm/distributor-stock-transfer-issue/items": { feature: "/rtm/distributor-stock-transfer-issue", alsoFeatures: ["/rtm/distributor-stock-transfer-request"], action: "view" },
  "/api/rtm/retail-order/*/cancel": { feature: "/rtm/retail-order", action: "edit" },
  "/api/rtm/collection/*/cancel": { feature: "/rtm/collection", action: "edit" },
  "/api/rtm/sales-return/*/cancel": { feature: "/rtm/sales-return", action: "edit" },
  // Undoing "No Order" belongs with taking the order, not with deleting records.
  "/api/rtm/retail-order/no-order/*": { feature: "/rtm/retail-order", action: "create" },
  "/api/rtm/retail-order/no-order/*/image": { feature: "/rtm/retail-order", action: "view" },
  "/api/rtm/territory": { read: { anyViewIn: ["rtm"] } },
  // Employee cash memos are a tab of RTM Sales Target.
  "/api/rtm/cash-memos": { feature: "/rtm/sales-target" },
  "/api/rtm/cash-memos/*": { feature: "/rtm/sales-target" },
  // Excel of the list on screen: reading the page's data, behind its Export permission.
  "/api/rtm/retail-order/export": { feature: "/rtm/retail-order", action: "view" },
  "/api/rtm/delivery/export": { feature: "/rtm/delivery", action: "view" },
  "/api/rtm/collection/export": { feature: "/rtm/collection", action: "view" },
  "/api/rtm/employee-tracking/export": { feature: "/rtm/employee-tracking", action: "view" },
  "/api/rtm/sales-return/export": { feature: "/rtm/sales-return", action: "view" },
  "/api/rtm/direct-delivery/export": { feature: "/rtm/direct-delivery", action: "view" },
  "/api/rtm/outlet-setup/export": { feature: "/rtm/outlet-setup", action: "view" },
  "/api/rtm/outlet-setup/bulk": { feature: "/rtm/outlet-setup", action: "create" },
  "/api/rtm/outlet-setup/bulk/template": { feature: "/rtm/outlet-setup", action: "create" },
  "/api/rtm/outlet-setup/*/status": { feature: "/rtm/outlet-setup", action: "edit" },
  "/api/rtm/outlet-setup/*/resubmit": { feature: "/rtm/outlet-setup", action: "edit" },
  // Rolling back reverses posted stock, like cancelling a document.
  "/api/rtm/distributor-stock-adjustment/*/rollback": { feature: "/rtm/distributor-stock-adjustment", action: "delete" },
  "/api/rtm/distributor-stock-adjustment/bulk": { feature: "/rtm/distributor-stock-adjustment", action: "create" },
  "/api/rtm/distributor-stock-adjustment/bulk/template": { feature: "/rtm/distributor-stock-adjustment", action: "create" },
  "/api/rtm/distributor-stock-adjustment/opening-stock": { feature: "/rtm/distributor-stock-adjustment", action: "create" },
  "/api/rtm/distributor-stock-adjustment/opening-stock/template": { feature: "/rtm/distributor-stock-adjustment", action: "create" },
  "/api/rtm/distributor-stock-adjustment/opening-stock/upload": { feature: "/rtm/distributor-stock-adjustment", action: "create" },
  "/api/rtm/distributor-stock-adjustment/opening-stock/items": { feature: "/rtm/distributor-stock-adjustment", action: "create" },

  // ── Inventory (/api/inventory/<page>/… maps to its page automatically) ──
  "/api/inventory/stock": { read: { anyViewIn: ["inventory"] } },
  "/api/inventory/masters": { read: { anyViewIn: ["inventory"] } },
  "/api/inventory/stock-ledger": { feature: "/inventory/inventory-reports" },
  "/api/inventory/transfer/*/receive": { feature: "/inventory/transfer", action: "edit" },
  "/api/inventory/gate-in-out/*/complete": { feature: "/inventory/gate-in-out", action: "edit" },

  // ── Asset Management (/api/assets/<page>/… maps to its page automatically) ──
  "/api/assets/masters": { read: { anyViewIn: ["assets"] } },
  // Files on asset records (asset, requisition, PO, work order, warranty, disposal).
  "/api/assets/attachments": { feature: "/assets/registry", alsoFeatures: ["/assets/requisitions", "/assets/purchase-orders", "/assets/maintenance", "/assets/warranty-insurance", "/assets/disposal"], read: { anyViewIn: ["assets"] } },
  "/api/assets/attachments/*": { feature: "/assets/registry", alsoFeatures: ["/assets/requisitions", "/assets/purchase-orders", "/assets/maintenance", "/assets/warranty-insurance", "/assets/disposal"], read: { anyViewIn: ["assets"] } },
  "/api/assets/overview": { feature: "/assets", read: { anyViewIn: ["assets"] } },
  "/api/assets/allocations": { feature: "/assets/allocations", alsoFeatures: ["/assets/returns"] },
  "/api/assets/purchase-orders/*/receive": { feature: "/assets/purchase-orders", action: "edit" },
  "/api/assets/purchase-orders/*/cancel": { feature: "/assets/purchase-orders", action: "edit" },
};

const segments = (path: string) => path.split("/").filter(Boolean);

/** The most specific rule whose pattern is a prefix of `pathname` (more segments first, then fewer wildcards). */
export function findApiRule(pathname: string): ApiRule | undefined {
  const parts = segments(pathname);
  let best: { rule: ApiRule; length: number; wildcards: number } | undefined;
  for (const [pattern, rule] of Object.entries(API_RULES)) {
    const p = segments(pattern);
    if (p.length > parts.length || !p.every((s, i) => s === "*" || s === parts[i])) continue;
    const wildcards = p.filter((s) => s === "*").length;
    if (!best || p.length > best.length || (p.length === best.length && wildcards < best.wildcards)) best = { rule, length: p.length, wildcards };
  }
  return best?.rule;
}

const APPROVE = new Set(["approve", "reject", "approval", "decision"]);
const EXPORT = new Set(["export", "excel", "pdf", "advice"]);
/** State changes on an existing record; approval transitions are checked again by the service. */
const EDIT = new Set(["status", "running", "active", "cancel", "revoke", "submit"]);
const READ_METHODS = new Set(["GET", "HEAD"]);

/** The action a request performs, from its method and last path segments. */
export function actionForRequest(method: string, pathname: string): PermissionAction {
  const parts = segments(pathname);
  const last = parts.at(-1)?.toLowerCase() ?? "";
  const verb = method.toUpperCase();
  if (parts.some((p) => APPROVE.has(p.toLowerCase()))) return "approve";
  // Uploads need Create; downloads (Excel, PDF …) need View.
  if (last === "import") return "create";
  if (EXPORT.has(last)) return "view";
  if (READ_METHODS.has(verb)) return "view";
  if (EDIT.has(last)) return "edit";
  if (verb === "DELETE") return "delete";
  if (verb === "POST") return "create";
  return "edit";
}

/** The API rule for a request, falling back to the page whose path the API path starts with. */
export function ruleForRequest(pathname: string): ApiRule | undefined {
  const rule = findApiRule(pathname);
  if (rule) return rule;
  const feature = featureForPath(pathname.replace(/^\/api(?=\/)/, ""));
  return feature ? { feature: feature.key } : undefined;
}

export interface AccessCheck {
  allowed: boolean;
  /** What was required, for the 403 message and tests. */
  required?: { feature?: string; action: PermissionAction };
}

/** Whether a non-master principal with `grants` may perform `method` on `pathname`. */
export function checkApiAccess(grants: AccessGrants | undefined, method: string, pathname: string): AccessCheck {
  const rule = ruleForRequest(pathname);
  if (!rule || rule.masterOnly) return { allowed: false, required: { action: "manage" } };
  // Read-only API tokens never act as an employee.
  if (rule.self) {
    const signedIn = !!grants && !grants.readOnly;
    const pages = rule.feature ? [rule.feature, ...(rule.alsoFeatures ?? [])] : [];
    return { allowed: signedIn && (pages.length === 0 || pages.some((page) => grantsAllow(grants, page, "view"))), required: { feature: rule.feature, action: "view" } };
  }
  const action = rule.action ?? actionForRequest(method, pathname);
  const isRead = READ_METHODS.has(method.toUpperCase()) || (rule.postIsRead && method.toUpperCase() === "POST");
  if (isRead && rule.read && !rule.action) {
    if (rule.read === "signed-in") return { allowed: !!grants, required: { action: "view" } };
    const allowed = rule.read.anyViewIn.some((m) => grantsAllowInModule(grants, m, "view")) || (!!rule.feature && grantsAllow(grants, rule.feature, action));
    return { allowed, required: { feature: rule.feature, action: "view" } };
  }
  if (!rule.feature) return { allowed: false, required: { action } };
  const pages = [rule.feature, ...(rule.alsoFeatures ?? [])];
  return { allowed: pages.some((page) => grantsAllow(grants, page, action)), required: { feature: rule.feature, action } };
}
