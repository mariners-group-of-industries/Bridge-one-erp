/**
 * Business modules a business unit can switch off (Configuration › Business
 * Unit › Modules). With that unit picked in the top bar, a switched-off module
 * is hidden from the menus, its pages show "not used in this business unit",
 * and its APIs are refused. Ids are the workspace ids in src/features/<module>/navigation.ts.
 */
export const BUSINESS_UNIT_MODULES = [
  { id: "hrm", label: "HRM" },
  { id: "inventory", label: "Inventory" },
  { id: "assets", label: "Assets" },
  { id: "purchase", label: "Purchase" },
  { id: "account", label: "Accounts" },
  { id: "production", label: "Production" },
  { id: "sales", label: "Sales" },
  { id: "rtm", label: "RTM" },
  { id: "crm", label: "CRM" },
  { id: "pos", label: "POS" },
] as const;

export type BusinessUnitModuleId = (typeof BUSINESS_UNIT_MODULES)[number]["id"];
export const BUSINESS_UNIT_MODULE_IDS = BUSINESS_UNIT_MODULES.map((m) => m.id) as [BusinessUnitModuleId, ...BusinessUnitModuleId[]];

/** API path prefixes owned by each module. */
const API_PREFIXES: Record<BusinessUnitModuleId, readonly string[]> = {
  hrm: ["/api/hrm/"],
  inventory: ["/api/inventory/"],
  assets: ["/api/assets/"],
  purchase: ["/api/v1/purchase/", "/api/purchase/"],
  account: ["/api/accounts/"],
  production: ["/api/production/"],
  sales: ["/api/sales/"],
  rtm: ["/api/rtm/"],
  crm: [],
  pos: ["/api/pos/"],
};

/** The module an API path belongs to, if it is one a business unit can switch off. */
export function moduleOfApiPath(pathname: string): BusinessUnitModuleId | null {
  for (const id of BUSINESS_UNIT_MODULE_IDS) if (API_PREFIXES[id].some((p) => pathname.startsWith(p) || `${pathname}/` === p)) return id;
  return null;
}

export const moduleLabel = (id: string) => BUSINESS_UNIT_MODULES.find((m) => m.id === id)?.label ?? id;
