"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, RefreshCw } from "lucide-react";
import { NativeDateInput } from "@/components/ui/date-input";
import { FilterMultiSelect } from "@/components/ui/filter-multi-select";
import type { CalendarAssignMeta } from "../services/calendar-assign.service";
import type { EmployeeRosterItem, FilterState } from "../types";

interface CalendarFilterSectionProps {
  filter: FilterState;
  onChange: (patch: Partial<FilterState>) => void;
  onView: () => void;
  onOpenCalendarInfo: () => void;
  employees: EmployeeRosterItem[];
  options: CalendarAssignMeta;
  loading?: boolean;
}

const LABEL = "text-sm font-medium text-ink";
const CONTROL =
  "h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary";
const BUTTON = "inline-flex h-10 items-center justify-center gap-1.5 rounded-md bg-primary px-4 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-primary-hover disabled:opacity-60";

export function CalendarFilterSection({ filter, onChange, onView, onOpenCalendarInfo, employees, options, loading = false }: CalendarFilterSectionProps) {
  const [collapsed, setCollapsed] = useState(false);

  // Employees of the picked offices and department.
  const empList = options.employeeOptions?.length ? options.employeeOptions : employees;
  const availableEmployees = empList.filter((emp) => {
    if (filter.offices.length && emp.officeName && !filter.offices.includes(emp.officeName)) return false;
    if (filter.department && emp.department && emp.department !== filter.department) return false;
    return true;
  });

  return (
    <div className={`relative rounded-lg border border-line bg-surface shadow-xs ${collapsed ? "h-6" : ""}`}>
      {!collapsed && (
        <div className="space-y-4 p-4 pb-6">
          <div className="grid grid-cols-1 gap-x-5 gap-y-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6">
            <div className="space-y-1.5">
              <label className={LABEL}>Office</label>
              <FilterMultiSelect
                options={options.offices.map((o) => ({ value: o, label: o }))}
                value={filter.offices}
                onChange={(offices) => onChange({ offices, employeeId: "" })}
                placeholder="Select Office"
                className="[&>button]:min-h-10 [&>button]:rounded-md [&>button]:px-3 [&>button]:text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="ca-department" className={LABEL}>Department</label>
              <select id="ca-department" value={filter.department} onChange={(e) => onChange({ department: e.target.value, employeeId: "" })} className={CONTROL}>
                <option value="">Select Department</option>
                {options.departments.map((opt) => (
                  <option key={opt} value={opt}>{opt}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="ca-designation" className={LABEL}>Designation</label>
              <select id="ca-designation" value={filter.designation} onChange={(e) => onChange({ designation: e.target.value, employeeId: "" })} className={CONTROL}>
                <option value="">Select Designation</option>
                {options.designations.map((opt) => (
                  <option key={opt} value={opt}>{opt}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="ca-employee" className={LABEL}>Employee</label>
              <select id="ca-employee" value={filter.employeeId} onChange={(e) => onChange({ employeeId: e.target.value })} className={CONTROL}>
                <option value="">Select/Search employee</option>
                {availableEmployees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.employeeCode} - {emp.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="ca-from" className={LABEL}>
                From Date <span className="text-danger">*</span>
              </label>
              <NativeDateInput id="ca-from" type="date" value={filter.fromDate} onChange={(e) => onChange({ fromDate: e.target.value })} className={CONTROL} required />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="ca-to" className={LABEL}>
                To Date <span className="text-danger">*</span>
              </label>
              <NativeDateInput id="ca-to" type="date" value={filter.toDate} onChange={(e) => onChange({ toDate: e.target.value })} className={CONTROL} required />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <label className="inline-flex min-h-10 cursor-pointer items-center gap-2.5 text-sm font-medium text-ink select-none" title="View loads every matching employee at once, so a column assign covers them all.">
              <input type="checkbox" checked={filter.isAssignAll} onChange={(e) => onChange({ isAssignAll: e.target.checked })} className="size-4 cursor-pointer rounded border-line-strong accent-primary" />
              isAssignAll
            </label>
            <div className="flex items-center gap-2.5">
              <button type="button" onClick={onView} disabled={loading} className={BUTTON}>
                {loading && <RefreshCw className="size-4 animate-spin" aria-hidden="true" />}
                View
              </button>
              <button type="button" onClick={onOpenCalendarInfo} className={BUTTON}>
                Calendar Info
              </button>
            </div>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setCollapsed((v) => !v)}
        aria-label={collapsed ? "Show the filter" : "Hide the filter"}
        aria-expanded={!collapsed}
        className="absolute right-4 -bottom-3.5 z-10 inline-flex h-7 w-12 items-center justify-center rounded-full border border-line bg-surface text-ink shadow-xs hover:bg-hover"
      >
        {collapsed ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
      </button>
    </div>
  );
}
