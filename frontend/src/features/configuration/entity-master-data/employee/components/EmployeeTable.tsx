"use client";

import { ArrowDown, ArrowUp, ChevronsUpDown, Columns3 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { formatCompanyDate } from "@/lib/format";
import type { EmployeeActionDefinition, EmployeeActionTarget } from "../actions/employee-actions";
import { USER_ROLE_LABELS, type EmployeeListRow, type EmployeeSortField } from "../schemas/employee.schema";
import { EmployeeActionMenu } from "./EmployeeActionMenu";

interface Column {
  id: string;
  header: string;
  /** Server sort key; no key = not sortable. */
  sort?: EmployeeSortField;
  cell: (row: EmployeeListRow, onOpen: (row: EmployeeListRow) => void) => ReactNode;
  className?: string;
}

/** Long text is cut to the column width; the full value shows on hover. */
const clip = (value: string | null, width: string) =>
  value ? (
    <span title={value} className={cn("block truncate", width)}>
      {value}
    </span>
  ) : null;

const date = (value: string | null, row: EmployeeListRow) =>
  value ? <time dateTime={value}>{formatCompanyDate(value, row.dateFormat)}</time> : null;

/** Columns between SL and Action, in the required order. */
const COLUMNS: readonly Column[] = [
  { id: "employeeCode", header: "Employee Id", sort: "employeeCode", cell: (row) => row.employeeCode, className: "tabular-nums" },
  { id: "attendanceId", header: "Attendance Id", sort: "attendanceId", cell: (row) => row.attendanceId, className: "tabular-nums" },
  {
    id: "name",
    header: "Employee Name",
    sort: "name",
    cell: (row, onOpen) => (
      <button
        type="button"
        title={row.name}
        onClick={() => onOpen(row)}
        className="line-clamp-2 w-36 rounded text-left leading-snug whitespace-normal hover:text-accent-strong hover:underline focus-visible:outline-2 dark:hover:text-accent"
      >
        {row.name}
      </button>
    ),
  },
  { id: "designation", header: "Designation", sort: "designation", cell: (row) => clip(row.designation, "max-w-28") },
  { id: "department", header: "Department", sort: "department", cell: (row) => clip(row.department, "max-w-28") },
  { id: "office", header: "Office Name", sort: "office", cell: (row) => clip(row.officeName, "max-w-28") },
  { id: "joiningDate", header: "Joining Date", sort: "joiningDate", cell: (row) => date(row.joiningDate, row), className: "tabular-nums" },
  { id: "terminationDate", header: "Termination Date", cell: (row) => date(row.terminationDate, row), className: "tabular-nums" },
  { id: "mobile", header: "Mobile/User", sort: "mobile", cell: (row) => row.mobile, className: "tabular-nums" },
  { id: "type", header: "Type", sort: "employeeType", cell: (row) => row.employeeType },
  { id: "userRole", header: "User Role", sort: "userRole", cell: (row) => (row.userRole ? USER_ROLE_LABELS[row.userRole] : null) },
];

export const EMPLOYEE_COLUMN_HEADERS = ["SL", ...COLUMNS.map((column) => column.header), "Action"];

export interface EmployeeSort {
  field: EmployeeSortField;
  order: "asc" | "desc";
}

interface EmployeeTableProps {
  rows: readonly EmployeeListRow[];
  /** Serial number of the first row (continuous across pages). */
  firstSerial: number;
  /** A newer page is loading; current rows stay visible but dimmed. */
  busy?: boolean;
  sort: EmployeeSort;
  onSortChange: (sort: EmployeeSort) => void;
  onAction: (action: EmployeeActionDefinition, employee: EmployeeActionTarget) => void;
  onToggleActive: (employee: EmployeeActionTarget) => void;
  /** Id of the employee whose Active switch is saving. */
  togglingId?: string | null;
  onRowClick: (row: EmployeeListRow) => void;
  /** Rendered inside the scroll box after the table (the infinite-scroll sentinel). */
  end?: ReactNode;
}

const TH =
  "sticky top-0 z-10 border-r border-b border-line bg-control px-2 py-2 text-left align-middle text-[13px] leading-tight font-semibold text-ink";
// Compact cells so the whole list (12+ columns) fits a desktop screen without scrolling sideways.
const TD = "border-r border-b border-line px-2 py-1.5";
// SL stays visible on the left and Action on the right while scrolling sideways.
const PIN_SL = "sticky left-0 z-[1] w-10";
const PIN_ACTION = "sticky right-0 z-[1] border-l";

const HIDDEN_KEY = "employee-list-hidden-columns";

/** Column ids the user has hidden, kept in this browser. */
function useHiddenColumns() {
  const [hidden, setHidden] = useState<string[]>([]);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? "[]");
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read once after mount (no localStorage on the server)
      if (Array.isArray(saved)) setHidden(saved.filter((id): id is string => typeof id === "string"));
    } catch {
      /* ignore a bad saved value */
    }
  }, []);
  const toggle = (id: string) =>
    setHidden((current) => {
      const next = current.includes(id) ? current.filter((value) => value !== id) : [...current, id];
      localStorage.setItem(HIDDEN_KEY, JSON.stringify(next));
      return next;
    });
  return { hidden, toggle };
}

function SortHeader({ column, sort, onSortChange }: { column: Column; sort: EmployeeSort; onSortChange: (sort: EmployeeSort) => void }) {
  if (!column.sort) return <>{column.header}</>;
  const field = column.sort;
  const current = sort.field === field ? sort.order : null;
  const Icon = current === "asc" ? ArrowUp : current === "desc" ? ArrowDown : ChevronsUpDown;
  return (
    <button
      type="button"
      onClick={() => onSortChange({ field, order: current === "asc" ? "desc" : "asc" })}
      title={`Sort by ${column.header}`}
      className="-mx-1 inline-flex min-h-6 items-center gap-1 rounded px-1 text-left hover:text-accent-strong focus-visible:outline-2 dark:hover:text-accent"
    >
      {column.header}
      <Icon aria-hidden="true" className={cn("size-3.5 shrink-0", current ? "text-accent-strong dark:text-accent" : "text-ink-faint")} />
    </button>
  );
}

function ColumnChooser({ hidden, onToggle }: { hidden: string[]; onToggle: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-label="Show or hide columns"
        aria-expanded={open}
        title="Columns"
        onClick={() => setOpen(!open)}
        className="inline-flex size-7 items-center justify-center rounded text-accent-strong hover:bg-accent-soft focus-visible:outline-2 dark:text-accent"
      >
        <Columns3 aria-hidden="true" className="size-4" />
      </button>
      {open && (
        <div className="absolute top-full right-0 z-30 mt-1 w-52 rounded-md border border-line bg-surface py-1 text-left font-normal shadow-dropdown">
          <p className="px-3 py-1.5 text-xs font-medium text-ink-muted">Columns</p>
          {COLUMNS.map((column) => (
            <label key={column.id} className="flex min-h-8 cursor-pointer items-center gap-2 px-3 text-[13px] text-ink hover:bg-hover">
              <input
                type="checkbox"
                checked={!hidden.includes(column.id)}
                onChange={() => onToggle(column.id)}
                className="size-3.5 accent-(--accent-strong)"
              />
              {column.header}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

export function EmployeeTable({ rows, firstSerial, busy, sort, onSortChange, onAction, onToggleActive, togglingId, onRowClick, end }: EmployeeTableProps) {
  const { hidden, toggle } = useHiddenColumns();
  const columns = COLUMNS.filter((column) => !hidden.includes(column.id));
  return (
    <div
      className={cn("max-h-[min(70vh,52rem)] overflow-auto transition-opacity", busy && "opacity-60")}
      aria-busy={busy || undefined}
    >
      <table className="w-full min-w-max border-separate border-spacing-0 text-[13px]">
        <caption className="sr-only">Employees</caption>
        <thead>
          <tr>
            <th scope="col" className={cn(TH, PIN_SL, "z-20 w-10 text-center")}>
              SL
            </th>
            {columns.map((column) => (
              <th
                key={column.id}
                scope="col"
                aria-sort={column.sort && sort.field === column.sort ? (sort.order === "asc" ? "ascending" : "descending") : undefined}
                className={TH}
              >
                <SortHeader column={column} sort={sort} onSortChange={onSortChange} />
              </th>
            ))}
            <th scope="col" className={cn(TH, PIN_ACTION, "z-20 border-r-0 py-1 whitespace-nowrap")}>
              <div className="flex items-center gap-2">
                <span className="flex-1 text-center">Action</span>
                <ColumnChooser hidden={hidden} onToggle={toggle} />
              </div>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={row.id} className="group">
              <td className={cn(PIN_SL, TD, "bg-surface text-center text-ink-muted tabular-nums group-hover:bg-grid-hover")}>
                {firstSerial + index}
              </td>
              {columns.map((column) => (
                <td key={column.id} className={cn(TD, "whitespace-nowrap text-ink group-hover:bg-grid-hover", column.className)}>
                  {column.cell(row, onRowClick)}
                </td>
              ))}
              <td className={cn(PIN_ACTION, TD, "border-r-0 bg-surface px-1 py-0.5 group-hover:bg-grid-hover")}>
                <EmployeeActionMenu
                  employee={{ employeeId: row.id, employeeCode: row.employeeCode, name: row.name, isActive: row.isActive }}
                  onSelect={onAction}
                  onToggleActive={onToggleActive}
                  toggling={togglingId === row.id}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {end}
    </div>
  );
}
