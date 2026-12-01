/** Approval modules in sidebar order (registry.ts); unknown modules sort after these. */
export const APPROVAL_MODULE_ORDER: readonly string[] = [
  "Configuration",
  "HR & Payroll",
  "Inventory",
  "Asset",
  "Asset Management",
  "Purchase",
  "Accounts",
  "Production",
  "Sales",
  "RTM",
];

export const approvalModuleRank = (module: string) => {
  const i = APPROVAL_MODULE_ORDER.indexOf(module);
  return i === -1 ? APPROVAL_MODULE_ORDER.length : i;
};
