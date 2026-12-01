import { Boxes } from "lucide-react";
import type { NavLink, Workspace } from "@/lib/navigation/types";
import { assetPaths } from "./paths";

export const assetDashboardLink: NavLink = {
  label: "Dashboard",
  href: assetPaths.dashboard,
  description: "Asset KPIs, valuation summary, category breakdown, and expiry alerts.",
  keywords: ["asset", "dashboard", "fixed asset", "valuation", "nbv"],
};

export const assetRegistryLink: NavLink = {
  label: "Asset Registry",
  href: assetPaths.registry,
  description: "Central master database of all company assets, serial numbers, and profiles.",
  keywords: ["asset registry", "master", "fixed assets", "serial number", "register"],
};

export const assetRequisitionsLink: NavLink = {
  label: "Asset Requisitions",
  href: assetPaths.requisitions,
  description: "Employee and department asset requests, availability check, and multilayer approval workflow.",
  keywords: ["asset requisition", "request", "procurement", "approval"],
};

export const assetPurchaseOrdersLink: NavLink = {
  label: "Asset Purchase Orders",
  href: assetPaths.purchaseOrders,
  description: "Issue asset purchase orders to vendors with multilayer approval and direct receive into Asset Registry.",
  keywords: ["asset purchase order", "po", "procurement", "vendor", "approval"],
};

export const assetAllocationLink: NavLink = {
  label: "Asset Allocation",
  href: assetPaths.allocations,
  description: "Assign assets to employees, departments, or locations with handover slips.",
  keywords: ["asset allocation", "assign", "custodian", "check-out", "handover"],
};

export const assetTransfersLink: NavLink = {
  label: "Asset Transfers",
  href: assetPaths.transfers,
  description: "Track employee, department, branch, and location asset transfers.",
  keywords: ["asset transfer", "movement", "inter-branch", "transit"],
};

export const assetReturnsLink: NavLink = {
  label: "Asset Returns",
  href: assetPaths.returns,
  description: "Process employee asset returns, condition inspection, and clearance.",
  keywords: ["asset return", "clearance", "check-in", "handover"],
};

export const assetMaintenanceLink: NavLink = {
  label: "Maintenance & Repairs",
  href: assetPaths.maintenance,
  description: "Maintenance work orders, spare parts, labor cost, and downtime tracking.",
  keywords: ["maintenance", "repair", "work order", "servicing", "downtime"],
};

export const assetMaintenanceScheduleLink: NavLink = {
  label: "Maintenance Schedule",
  href: assetPaths.maintenanceSchedule,
  description: "Preventive maintenance calendars and routine service reminders.",
  keywords: ["maintenance schedule", "preventive", "routine", "service calendar"],
};

export const assetWarrantyInsuranceLink: NavLink = {
  label: "Warranty & Insurance",
  href: assetPaths.warrantyInsurance,
  description: "Warranty records, insurance policies, claims, and expiry alerts.",
  keywords: ["warranty", "insurance", "policy", "claim", "expiry"],
};

export const assetAuditLink: NavLink = {
  label: "Asset Audit",
  href: assetPaths.audit,
  description: "Physical verification sessions, discrepancy tracking, and reconciliation.",
  keywords: ["asset audit", "physical verification", "missing", "reconciliation"],
};

export const assetLabelsLink: NavLink = {
  label: "Barcode / QR Labels",
  href: assetPaths.labels,
  description: "Generate and bulk-print QR & property identification labels for assets.",
  keywords: ["qr", "barcode", "label", "print", "tag"],
};

export const assetCapitalizationLink: NavLink = {
  label: "Asset Capitalization",
  href: assetPaths.capitalization,
  description: "Capitalize fixed assets, CWIP, additional costs, and post GL journal entries.",
  keywords: ["capitalization", "cwip", "gl", "journal", "fixed asset"],
};

export const assetDepreciationLink: NavLink = {
  label: "Depreciation",
  href: assetPaths.depreciation,
  description: "Depreciation calculator, periodic batch runs, preview, posting, and reversal.",
  keywords: ["depreciation", "straight line", "reducing balance", "nbv", "book"],
};

export const assetRevaluationLink: NavLink = {
  label: "Revaluation & Impairment",
  href: assetPaths.revaluation,
  description: "Asset revaluation, impairment loss adjustments, and valuation history.",
  keywords: ["revaluation", "impairment", "valuation", "recoverable value"],
};

export const assetDisposalLink: NavLink = {
  label: "Asset Disposal",
  href: assetPaths.disposal,
  description: "Asset sale, scrap, write-off, gain/loss calculation, and retirement.",
  keywords: ["disposal", "retirement", "scrap", "write-off", "gain loss"],
};

export const assetReportsLink: NavLink = {
  label: "Asset Reports",
  href: assetPaths.reports,
  description: "Fixed Asset Register, category summaries, custody, and valuation exports.",
  keywords: ["asset report", "register", "valuation", "export", "excel"],
};

export const assetCategoriesLink: NavLink = {
  label: "Asset Categories",
  href: assetPaths.categories,
  description: "Configure asset categories and default depreciation rules.",
  keywords: ["asset category", "depreciation", "useful life", "setup"],
};

export const assetLocationsLink: NavLink = {
  label: "Asset Locations",
  href: assetPaths.locations,
  description: "Manage offices, buildings, floors, and rooms for asset tracking.",
  keywords: ["asset location", "building", "floor", "room", "branch"],
};

export const assetWorkspace: Workspace = {
  id: "assets",
  label: "Asset Management",
  icon: Boxes,
  href: assetPaths.dashboard,
  description: "Complete fixed asset lifecycle: registry, requisitions, allocation, maintenance, audit, and reports.",
  status: "active",
  shortcuts: [assetDashboardLink, assetRequisitionsLink, assetRegistryLink, assetMaintenanceLink],
  routes: [
    {
      pattern: "/assets/registry/[id]",
      label: "Asset Profile",
      parent: assetPaths.registry,
    },
  ],
  cards: [
    {
      label: "",
      links: [assetDashboardLink],
    },
    {
      label: "Asset Operations",
      links: [
        assetRequisitionsLink,
        assetPurchaseOrdersLink,
        assetRegistryLink,
        assetCapitalizationLink,
        assetAllocationLink,
        assetTransfersLink,
        assetReturnsLink,
        assetDisposalLink,
      ],
    },
    {
      label: "Asset Maintenance",
      links: [
        assetMaintenanceLink,
        assetMaintenanceScheduleLink,
        assetWarrantyInsuranceLink,
        assetAuditLink,
        assetLabelsLink,
      ],
    },
    {
      label: "Reports & Analytics",
      links: [
        assetDepreciationLink,
        assetRevaluationLink,
        assetReportsLink,
      ],
    },
    {
      label: "Configuration",
      links: [assetCategoriesLink, assetLocationsLink],
    },
  ],
};
