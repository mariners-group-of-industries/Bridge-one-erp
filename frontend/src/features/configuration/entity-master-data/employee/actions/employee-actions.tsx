import {
  Briefcase,
  CalendarClock,
  IdCard,
  KeyRound,
  Trash2,
  UserRound,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { ComponentType } from "react";
import { ActionPlaceholder } from "./ActionPlaceholder";
import { PermissionGroupsPanel } from "./PermissionGroupsPanel";
import { entityMasterDataPaths } from "../../paths";

export interface EmployeeActionTarget {
  employeeId: string;
  employeeCode: string;
  name: string;
  /** Known when opened from the list; used by Delete to offer "Mark Inactive". */
  isActive?: boolean;
}

export type EmployeeActionId =
  | "profile-view"
  | "personal-information"
  | "official-information"
  | "salary-information"
  | "update-leave-balance"
  | "permissions"
  | "permission-groups"
  | "delete";

/** Tab key on the profile page this action opens. Undefined = opens a panel instead. */
export type ProfileTab =
  | "personal-info"
  | "update-document"
  | "official-info"
  | "salary-info"
  | "academic-info"
  | "employment-history";

export interface EmployeeActionPanelProps {
  action: EmployeeActionDefinition;
  employee: EmployeeActionTarget;
}

export interface EmployeeActionDefinition {
  id: EmployeeActionId;
  label: string;
  icon: LucideIcon;
  /** If set, clicking navigates to the profile page at this tab. */
  profileTab?: ProfileTab;
  /** If set, clicking opens this page (for the employee) instead of a panel. */
  href?: (employeeId: string) => string;
  Panel: ComponentType<EmployeeActionPanelProps>;
  /** Shown in the danger colour (destructive action). */
  danger?: boolean;
}

const profileView: EmployeeActionDefinition        = { id: "profile-view",        label: "Profile View",        icon: UserRound,                                               Panel: ActionPlaceholder };
const personalInformation: EmployeeActionDefinition = { id: "personal-information", label: "Personal Information", icon: IdCard,       profileTab: "personal-info",       Panel: ActionPlaceholder };
const officialInformation: EmployeeActionDefinition = { id: "official-information", label: "Official Information", icon: Briefcase,    profileTab: "official-info",       Panel: ActionPlaceholder };
const salaryInformation: EmployeeActionDefinition   = { id: "salary-information",   label: "Salary Information",   icon: Wallet,       profileTab: "salary-info",         Panel: ActionPlaceholder };
const updateLeaveBalance: EmployeeActionDefinition  = { id: "update-leave-balance", label: "Update Leave Balance", icon: CalendarClock,                                   Panel: ActionPlaceholder };
const permissions: EmployeeActionDefinition         = { id: "permissions",          label: "Permissions",          icon: KeyRound,       href: entityMasterDataPaths.employeePermissions, Panel: ActionPlaceholder };
const permissionGroups: EmployeeActionDefinition    = { id: "permission-groups",    label: "Permission Groups",    icon: Users,                                           Panel: PermissionGroupsPanel };
const deleteEmployee: EmployeeActionDefinition      = { id: "delete",               label: "Delete Employee",      icon: Trash2,       danger: true,                      Panel: ActionPlaceholder };

export const EMPLOYEE_ACTIONS: readonly EmployeeActionDefinition[] = [
  profileView,
  personalInformation,
  officialInformation,
  salaryInformation,
  updateLeaveBalance,
  permissions,
  permissionGroups,
  deleteEmployee,
];
