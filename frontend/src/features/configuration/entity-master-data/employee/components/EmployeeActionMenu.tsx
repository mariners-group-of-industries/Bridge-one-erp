"use client";

import Link from "next/link";
import { buttonClasses } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/cn";
import { entityMasterDataPaths } from "../../paths";
import {
  EMPLOYEE_ACTIONS,
  type EmployeeActionDefinition,
  type EmployeeActionTarget,
} from "../actions/employee-actions";

interface EmployeeActionMenuProps {
  employee: EmployeeActionTarget;
  onSelect: (action: EmployeeActionDefinition, employee: EmployeeActionTarget) => void;
  /** Flips the employee between Active and Inactive. */
  onToggleActive: (employee: EmployeeActionTarget) => void;
  /** The Active switch is saving for this employee. */
  toggling?: boolean;
}

// 28px icon buttons: compact enough for the list to show 12+ columns, above the 24px hit-target minimum.
const ACTION_BUTTON = cn(buttonClasses("ghost", "icon"), "size-7 text-ink-muted hover:bg-accent-soft hover:text-accent-strong");
const DANGER_BUTTON = cn(buttonClasses("ghost", "icon"), "size-7 hover:bg-danger/10 hover:text-danger");

/** Row actions: every action as an icon button, in the required order. */
export function EmployeeActionMenu({ employee, onSelect, onToggleActive, toggling }: EmployeeActionMenuProps) {
  const active = employee.isActive !== false;
  return (
    <div role="group" aria-label={`Actions for ${employee.name}`} className="flex items-center justify-center gap-0">
      {EMPLOYEE_ACTIONS.map((action) => {
        const Icon = action.icon;
        const label = `${action.label}: ${employee.name}`;
        const href = action.href ? action.href(employee.employeeId) : action.profileTab ? `${entityMasterDataPaths.employeeProfile(employee.employeeId)}?tab=${action.profileTab}` : null;
        return href ? (
          <Link
            key={action.id}
            href={href}
            title={action.label}
            aria-label={label}
            className={ACTION_BUTTON}
          >
            <Icon aria-hidden="true" />
          </Link>
        ) : (
          <button
            key={action.id}
            type="button"
            title={action.label}
            aria-label={label}
            onClick={() => onSelect(action, employee)}
            className={action.danger ? DANGER_BUTTON : ACTION_BUTTON}
          >
            <Icon aria-hidden="true" />
          </button>
        );
      })}
      <button
        type="button"
        role="switch"
        aria-checked={active}
        aria-label={`${employee.name} is ${active ? "active" : "inactive"}; click to ${active ? "deactivate" : "activate"}`}
        title={active ? "Active: click to make inactive" : "Inactive: click to make active"}
        disabled={toggling}
        onClick={() => onToggleActive(employee)}
        className="ml-0.5 inline-flex h-7 items-center rounded px-0.5 focus-visible:outline-2 disabled:cursor-wait"
      >
        <span
          aria-hidden="true"
          className={cn(
            "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors",
            active ? "border-success bg-success" : "border-line-strong bg-control",
            toggling && "opacity-60",
          )}
        >
          <span
            className={cn(
              "inline-flex size-3.5 items-center justify-center rounded-full bg-white text-ink-muted shadow-xs transition-transform",
              active ? "translate-x-[18px]" : "translate-x-0.5",
            )}
          >
            {toggling && <Spinner className="size-2.5" />}
          </span>
        </span>
      </button>
    </div>
  );
}
