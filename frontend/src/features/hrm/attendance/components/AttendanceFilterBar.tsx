"use client";

import { RefreshCw } from "lucide-react";
import { DateInput } from "@/components/ui/date-input";
import { Combobox } from "@/features/production/components/Combobox";
import type { AttendanceFilterState, EmployeeOption } from "../types";

interface AttendanceFilterBarProps {
  filters: AttendanceFilterState;
  onChange: (patch: Partial<AttendanceFilterState>) => void;
  onView: () => void;
  employees: EmployeeOption[];
  /** Calendar filter choices (from the last load). */
  calendars: string[];
  loading?: boolean;
}

type ViewBy = AttendanceFilterState["viewBy"];
type AttrKey = "department" | "departmentSection" | "designation";

const VIEW_BY: readonly ViewBy[] = ["Employee", "Department", "Office"];

/** The employee attribute dropdowns each View By shows (Office adds the office dropdown before them). */
const VIEW_ATTRS: Record<ViewBy, readonly { key: AttrKey; label: string; all: string }[]> = {
  Employee: [],
  Department: [
    { key: "department", label: "Department", all: "All Departments" },
    { key: "departmentSection", label: "Department Section", all: "All Sections" },
    { key: "designation", label: "Designation", all: "All Designations" },
  ],
  Office: [{ key: "designation", label: "Designation", all: "All Designations" }],
};

const STATUSES = ["Present", "Late", "Absent", "Offday", "Holiday", "Leave"] as const;

const LABEL = "text-[12px] font-semibold text-ink";
const CONTROL =
  "w-full h-8 text-xs rounded border border-line-strong bg-surface px-2.5 text-ink focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary shadow-2xs";

/** Clears every View By filter (office, department, section, designation). */
const CLEAR_GROUP = { officeId: "ALL", department: "ALL", departmentSection: "ALL", designation: "ALL" } as const;

export function AttendanceFilterBar({ filters, onChange, onView, employees, calendars, loading = false }: AttendanceFilterBarProps) {
  const viewBy: ViewBy = VIEW_BY.includes(filters.viewBy) ? filters.viewBy : "Employee";
  const attrs = VIEW_ATTRS[viewBy];

  // Offices of the employees on the list, and the employees of the chosen office.
  const offices = [...new Map(employees.filter((e) => e.officeId).map((e) => [e.officeId, e.officeName])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const officeEmployees = viewBy === "Office" && filters.officeId !== "ALL" ? employees.filter((e) => e.officeId === filters.officeId) : employees;

  const chosen = (key: AttrKey) => (filters[key] && filters[key] !== "ALL" ? filters[key]! : "");
  /** Employees matching every shown attribute, optionally ignoring one (for that dropdown's own options). */
  const matching = (except?: AttrKey) => officeEmployees.filter((e) => attrs.every((f) => f.key === except || !chosen(f.key) || e[f.key] === chosen(f.key)));
  const attrOptions = (key: AttrKey) => [...new Set(matching(key).map((e) => e[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const employeeOptions = matching();

  /** Keeps the picked employee only while they still match the filters. */
  const keepEmployee = (next: Partial<AttendanceFilterState>, pool: EmployeeOption[]) =>
    filters.employeeId !== "ALL" && !pool.some((e) => e.employeeCode === filters.employeeId) ? { ...next, employeeId: "ALL" } : next;

  function setAttr(key: AttrKey, value: string) {
    const next = { ...filters, [key]: value };
    const pool = officeEmployees.filter((e) => attrs.every((f) => !next[f.key] || next[f.key] === "ALL" || e[f.key] === next[f.key]));
    onChange(keepEmployee({ [key]: value }, pool));
  }

  function setOffice(officeId: string) {
    const pool = officeId === "ALL" ? employees : employees.filter((e) => e.officeId === officeId);
    onChange(keepEmployee({ officeId, designation: "ALL" }, pool));
  }

  return (
    <div className="rounded border border-line bg-surface p-3 shadow-[0_1px_2px_rgb(0_0_0/0.04)]">
      <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 md:grid-cols-4 xl:grid-cols-6">
        <div className="space-y-1">
          <label className={LABEL}>From Date</label>
          <DateInput aria-label="From Date" value={filters.fromDate} onChange={(iso) => onChange({ fromDate: iso })} className={CONTROL} />
        </div>

        <div className="space-y-1">
          <label className={LABEL}>To Date</label>
          <DateInput aria-label="To Date" value={filters.toDate} onChange={(iso) => onChange({ toDate: iso })} className={CONTROL} />
        </div>

        <div className="space-y-1">
          <label htmlFor="attendance-view-by" className={LABEL}>View By</label>
          <select
            id="attendance-view-by"
            value={viewBy}
            // Each View By has its own filters: the previous one's choices are cleared.
            onChange={(e) => onChange({ viewBy: e.target.value as ViewBy, ...CLEAR_GROUP })}
            className={CONTROL}
          >
            {VIEW_BY.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </div>

        {viewBy === "Office" && (
          <div className="space-y-1">
            <label htmlFor="attendance-office" className={LABEL}>Office</label>
            <select id="attendance-office" value={filters.officeId} onChange={(e) => setOffice(e.target.value)} className={CONTROL}>
              <option value="ALL">All Offices</option>
              {offices.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </div>
        )}

        {attrs.map((f) => (
          <div key={f.key} className="space-y-1">
            <label htmlFor={`attendance-${f.key}`} className={LABEL}>{f.label}</label>
            <select id={`attendance-${f.key}`} value={chosen(f.key) || "ALL"} onChange={(e) => setAttr(f.key, e.target.value)} className={CONTROL}>
              <option value="ALL">{f.all}</option>
              {attrOptions(f.key).map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </div>
        ))}

        <Combobox
          className="[&>label]:text-[12px] [&>label]:text-ink"
          label={`Employee (${employeeOptions.length})`}
          placeholder="All Employees: type to search"
          value={filters.employeeId === "ALL" ? "" : filters.employeeId}
          options={employeeOptions.map((emp) => ({ value: emp.employeeCode, label: `${emp.employeeCode} - ${emp.name}` }))}
          emptyText="No matching employee."
          onChange={(value) => onChange({ employeeId: value || "ALL" })}
        />

        <div className="space-y-1">
          <label htmlFor="attendance-status" className={LABEL}>Status</label>
          <select id="attendance-status" value={filters.status} onChange={(e) => onChange({ status: e.target.value })} className={CONTROL}>
            <option value="ALL">All</option>
            {STATUSES.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label htmlFor="attendance-calendar" className={LABEL}>Calendar</label>
          <select
            id="attendance-calendar"
            value={filters.calendar ?? "ALL"}
            onChange={(e) => onChange({ calendar: e.target.value })}
            className={CONTROL}
          >
            <option value="ALL">All Calendars</option>
            {calendars.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </div>

        <div>
          <button
            type="button"
            onClick={onView}
            disabled={loading}
            className="inline-flex h-8 w-full cursor-pointer items-center justify-center rounded bg-primary px-5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-hover disabled:opacity-60"
          >
            {loading ? (
              <span className="flex items-center gap-1.5">
                <RefreshCw className="size-3.5 animate-spin" />
                Loading...
              </span>
            ) : (
              "View"
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
