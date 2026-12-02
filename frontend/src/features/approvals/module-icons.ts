import { Boxes, Factory, Landmark, ListChecks, Route, ShoppingBag, ShoppingCart, Store, Users, type LucideIcon } from "lucide-react";

/** Sidebar icon of each approval module. */
const ICONS: Record<string, LucideIcon> = {
  "HR & Payroll": Users,
  Inventory: Store,
  "Asset Management": Boxes,
  Purchase: ShoppingBag,
  Accounts: Landmark,
  Production: Factory,
  Sales: ShoppingCart,
  RTM: Route,
};

export const approvalModuleIcon = (module: string): LucideIcon => ICONS[module] ?? ListChecks;
