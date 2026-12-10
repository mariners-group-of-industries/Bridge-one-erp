"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowRight, ChevronDown, Eraser, RefreshCw } from "lucide-react";
import type { CalendarDefinition, EmployeeRosterItem, RosterGridData } from "../types";
import { useCalendars } from "../use-calendars";

interface DateInfo {
  dateStr: string; // YYYY-MM-DD
  dayNum: number;
  dayName: string; // Mon, Tue, etc.
  /** An off day for every employee in view (HR Governance › Off Day). */
  isWeekend: boolean;
}

/** Who last changed an employee's calendar, and when (ISO). */
export type LastActions = Record<string, { by: string | null; at: string }>;

interface DynamicCalendarGridProps {
  employees: EmployeeRosterItem[];
  dates: DateInfo[];
  gridData: RosterGridData;
  lastActions: LastActions;
  onCellChange: (employeeId: string, dateStr: string, newShiftCode: string) => void;
  onColumnBulkAssign: (dateStr: string, calendar: CalendarDefinition) => void;
  /** Row-wise assign: one shift on every date of one employee (optionally skipping off days). */
  onRowBulkAssign: (employeeId: string, shiftCode: string, skipWeekends: boolean) => void;
  onLoadMore?: () => void;
  isLoadingMore?: boolean;
  hasMore?: boolean;
  totalCount?: number;
  /** View only (no HRM › Calendar Assign › Create): shifts are shown, nothing can be changed. */
  readOnly?: boolean;
}

/** "17-10-2026 09:52 AM", Dhaka time. */
const actionTime = (iso: string) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true })
      .formatToParts(new Date(iso))
      .map((p) => [p.type, p.value]),
  );
  return `${parts.day}-${parts.month}-${parts.year} ${parts.hour}:${parts.minute} ${String(parts.dayPeriod ?? "").toUpperCase()}`;
};

const TH = "bg-grid-head px-3 py-2 text-center text-[13px] font-semibold text-grid-head-ink border-r border-grid-line whitespace-nowrap";
const TD = "bg-surface px-3 py-2 text-center text-[13px] text-ink border-r border-grid-line whitespace-nowrap";

export function DynamicCalendarGrid({
  employees,
  dates,
  gridData,
  lastActions,
  onCellChange,
  onColumnBulkAssign,
  onRowBulkAssign,
  onLoadMore,
  isLoadingMore = false,
  hasMore = false,
  totalCount,
  readOnly = false,
}: DynamicCalendarGridProps) {
  const { calendars, forOffice, forCode } = useCalendars();
  // Column assign offers only the calendars the offices in view may use.
  const officesInView = new Set(employees.map((e) => e.officeName));
  const columnCalendars = calendars.filter((c) => c.office === "All" || officesInView.has(c.office));

  // Column (date) and row (employee) assign menus: anchored to their arrow and drawn
  // above the table (position: fixed), so the scroll area can never clip them.
  const [colMenu, setColMenu] = useState<{ dateStr: string; top: number; left: number } | null>(null);
  const [rowMenu, setRowMenu] = useState<{ employeeId: string; top: number; left: number } | null>(null);
  const [rowSkipWeekends, setRowSkipWeekends] = useState(true);
  const rowMenuEmployee = rowMenu ? employees.find((e) => e.id === rowMenu.employeeId) : undefined;
  const popoverRef = useRef<HTMLDivElement>(null);

  const openColMenu = (dateStr: string, button: HTMLElement) => {
    setRowMenu(null);
    if (colMenu?.dateStr === dateStr) return setColMenu(null);
    const rect = button.getBoundingClientRect();
    const width = 224;
    setColMenu({ dateStr, left: Math.max(8, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - 8)), top: rect.bottom + 4 });
  };

  const openRowMenu = (employeeId: string, button: HTMLElement) => {
    setColMenu(null);
    if (rowMenu?.employeeId === employeeId) return setRowMenu(null);
    const rect = button.getBoundingClientRect();
    const width = 240;
    const height = 340;
    setRowMenu({
      employeeId,
      left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
      top: rect.bottom + height + 8 > window.innerHeight ? Math.max(8, rect.top - height - 4) : rect.bottom + 4,
    });
  };

  // A fixed menu would drift from its arrow when the page scrolls or resizes: close it instead.
  useEffect(() => {
    if (!rowMenu && !colMenu) return;
    const close = () => {
      setRowMenu(null);
      setColMenu(null);
    };
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [rowMenu, colMenu]);

  // Close the menus on an outside click (the arrows toggle their own menu).
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if ((e.target as Element | null)?.closest?.("[data-row-assign], [data-col-assign]")) return;
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setColMenu(null);
        setRowMenu(null);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const arrowButton = (active: boolean) =>
    `inline-flex size-7 items-center justify-center rounded transition-colors ${active ? "bg-primary text-white" : "text-ink hover:bg-hover hover:text-primary"}`;

  return (
    <div className="space-y-3">
      <div
        onScroll={(e) => {
          if (!hasMore || isLoadingMore || !onLoadMore) return;
          const el = e.currentTarget;
          if (el.scrollHeight - el.scrollTop - el.clientHeight < 120) onLoadMore();
        }}
        className="relative max-h-[620px] overflow-auto rounded-md border border-grid-line bg-surface"
      >
        <table className="w-full border-collapse text-left">
          <thead className="sticky top-0 z-30">
            <tr>
              <th rowSpan={2} className={`${TH} sticky left-0 z-40 w-[64px] min-w-[64px]`}>SL</th>
              <th rowSpan={2} className={`${TH} sticky left-[64px] z-40 w-[140px] min-w-[140px]`}>Employee ID</th>
              <th rowSpan={2} className={`${TH} sticky left-[204px] z-40 w-[160px] min-w-[160px]`}>Employee</th>
              <th rowSpan={2} className={`${TH} min-w-[160px]`}>Designation</th>
              <th rowSpan={2} className={`${TH} min-w-[160px]`}>Last Action By</th>
              <th rowSpan={2} className={`${TH} min-w-[170px]`}>Last Action Time</th>
              <th rowSpan={2} className={`${TH} w-[60px] min-w-[60px]`} aria-label="Assign a row" />
              {dates.map((date) => (
                <th key={date.dateStr} className={`${TH} min-w-[115px] leading-tight`}>
                  {date.dayNum}-{Number(date.dateStr.slice(5, 7))}
                  <br />
                  {date.dayName}
                </th>
              ))}
            </tr>
            <tr>
              {dates.map((date) => (
                <th key={date.dateStr} className="border-r border-b border-grid-line bg-surface px-1 py-1.5 text-center">
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={(e) => openColMenu(date.dateStr, e.currentTarget)}
                      data-col-assign
                      aria-haspopup="menu"
                      aria-expanded={colMenu?.dateStr === date.dateStr}
                      aria-label={`Assign one shift to every employee on ${date.dateStr}`}
                      title={`Assign one shift to every employee on ${date.dateStr}`}
                      className={arrowButton(colMenu?.dateStr === date.dateStr)}
                    >
                      <ArrowDown className="size-4" aria-hidden="true" />
                    </button>
                  )}
                </th>
              ))}
            </tr>
          </thead>

          <tbody>
            {employees.length === 0 ? (
              <tr>
                <td colSpan={dates.length + 7} className="py-12 text-center text-sm font-medium text-ink-muted">
                  No employees found matching the filter criteria.
                </td>
              </tr>
            ) : (
              employees.map((emp, index) => {
                const empGrid = gridData[emp.id] || {};
                const last = lastActions[emp.id];
                const options = forOffice(emp.officeName);
                return (
                  <tr key={emp.id} className="border-b border-grid-line hover:[&>td]:bg-grid-hover">
                    <td className={`${TD} sticky left-0 z-20`}>{index + 1}</td>
                    <td className={`${TD} sticky left-[64px] z-20`}>{emp.employeeCode}</td>
                    <td className={`${TD} sticky left-[204px] z-20 max-w-[160px] truncate`} title={`${emp.name} · ${emp.officeName}`}>
                      {emp.name}
                    </td>
                    <td className={`${TD} max-w-[160px] truncate`} title={emp.designation}>{emp.designation || "—"}</td>
                    <td className={`${TD} max-w-[160px] truncate`} title={last?.by ?? undefined}>{last?.by ?? "—"}</td>
                    <td className={`${TD} max-w-[170px] truncate`}>{last ? actionTime(last.at) : "—"}</td>
                    <td className={`${TD} px-1`}>
                      {!readOnly && (
                        <button
                          type="button"
                          onClick={(e) => openRowMenu(emp.id, e.currentTarget)}
                          data-row-assign
                          aria-haspopup="menu"
                          aria-expanded={rowMenu?.employeeId === emp.id}
                          aria-label={`Assign one shift to all dates for ${emp.name}`}
                          title={`Assign one shift to all dates for ${emp.name}`}
                          className={arrowButton(rowMenu?.employeeId === emp.id)}
                        >
                          <ArrowRight className="size-4" aria-hidden="true" />
                        </button>
                      )}
                    </td>
                    {dates.map((date) => {
                      const code = empGrid[date.dateStr] || "";
                      const cal = code ? forCode(code, emp.officeName) : undefined;
                      return (
                        <td key={date.dateStr} className="border-r border-grid-line bg-surface px-2 py-1.5">
                          <select
                            value={code}
                            disabled={readOnly}
                            onChange={(e) => onCellChange(emp.id, date.dateStr, e.target.value)}
                            aria-label={`${emp.name} on ${date.dateStr}`}
                            title={cal ? `${cal.calendarName}${cal.startTime !== "-" ? ` (${cal.startTime} - ${cal.endTime})` : ""}` : code || "Not assigned"}
                            className="h-8 w-[96px] cursor-pointer truncate rounded border border-line-strong bg-surface pl-2 pr-6 text-[13px] text-ink focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary disabled:cursor-default disabled:opacity-100"
                          >
                            <option value="" />
                            {options.map((c) => (
                              <option key={c.id} value={c.shortCode}>
                                {c.calendarName}
                              </option>
                            ))}
                            {code && !cal && <option value={code}>{code}</option>}
                          </select>
                        </td>
                      );
                    })}
                  </tr>
                );
              })
            )}

            {isLoadingMore && (
              <tr>
                <td colSpan={dates.length + 7} className="border-t border-grid-line bg-canvas py-3 text-center text-xs font-semibold text-primary">
                  <span className="inline-flex items-center gap-2">
                    <RefreshCw className="size-3.5 animate-spin" />
                    Loading more employees...
                  </span>
                </td>
              </tr>
            )}
            {!isLoadingMore && hasMore && (
              <tr>
                <td colSpan={dates.length + 7} className="border-t border-grid-line bg-canvas/60 py-2.5 text-center">
                  <button type="button" onClick={onLoadMore} className="inline-flex items-center gap-1.5 rounded px-3 py-1 text-xs font-medium text-ink-muted hover:bg-hover hover:text-primary">
                    Scroll or click to load more employees
                    <ChevronDown className="size-3.5" />
                  </button>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Column-wise assign menu */}
      {colMenu && (
        <div
          ref={popoverRef}
          role="menu"
          aria-label={`Assign shift for ${colMenu.dateStr}`}
          style={{ position: "fixed", top: colMenu.top, left: colMenu.left }}
          className="z-[60] w-56 rounded-lg border border-line bg-surface p-2 text-left shadow-2xl"
        >
          <div className="mb-1.5 border-b border-line pb-1.5">
            <div className="text-[12px] font-bold text-ink">{colMenu.dateStr}</div>
            <div className="text-[11px] text-ink-muted">Assign one shift to every employee on this date</div>
          </div>
          <div className="max-h-56 space-y-0.5 overflow-y-auto">
            {columnCalendars.map((c) => (
              <button
                key={c.id}
                type="button"
                role="menuitem"
                onClick={() => {
                  onColumnBulkAssign(colMenu.dateStr, c);
                  setColMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-xs text-ink hover:bg-hover"
                title={c.office === "All" ? c.calendarName : `${c.calendarName} (${c.office} only)`}
              >
                <span className={`flex h-5 min-w-[26px] shrink-0 items-center justify-center rounded border px-1 text-[11px] font-bold ${c.badgeBg} ${c.badgeText} ${c.badgeBorder}`}>
                  {c.shortCode}
                </span>
                <span className="min-w-0 truncate">
                  {c.calendarName}
                  {c.office !== "All" && <span className="text-ink-faint"> · {c.office}</span>}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Row-wise assign menu */}
      {rowMenu && rowMenuEmployee && (
        <div
          ref={popoverRef}
          role="menu"
          aria-label={`Assign shift for ${rowMenuEmployee.name}`}
          style={{ position: "fixed", top: rowMenu.top, left: rowMenu.left }}
          className="z-[60] w-60 rounded-lg border border-line bg-surface p-2 text-left shadow-2xl"
        >
          <div className="mb-1.5 border-b border-line pb-1.5">
            <div className="text-[12px] font-bold text-ink truncate">{rowMenuEmployee.name}</div>
            <div className="text-[11px] text-ink-muted">
              Assign one shift to every date ({dates[0]?.dateStr ?? ""} – {dates[dates.length - 1]?.dateStr ?? ""})
            </div>
          </div>
          <label className="flex cursor-pointer items-center gap-1.5 px-1 py-1 text-[12px] text-ink">
            <input
              type="checkbox"
              checked={rowSkipWeekends}
              onChange={(e) => setRowSkipWeekends(e.target.checked)}
              className="size-3 accent-primary"
            />
            Skip off days &amp; holidays
          </label>
          <div className="max-h-56 space-y-0.5 overflow-y-auto">
            {forOffice(rowMenuEmployee.officeName).map((c) => (
              <button
                key={c.id}
                type="button"
                role="menuitem"
                onClick={() => {
                  onRowBulkAssign(rowMenuEmployee.id, c.shortCode, rowSkipWeekends);
                  setRowMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-xs text-ink hover:bg-hover"
              >
                <span className={`flex h-5 min-w-[26px] items-center justify-center rounded border px-1 text-[11px] font-bold ${c.badgeBg} ${c.badgeText} ${c.badgeBorder}`}>
                  {c.shortCode}
                </span>
                <span className="truncate">{c.calendarName}</span>
                {c.startTime !== "-" && <span className="ml-auto shrink-0 text-[11px] text-ink-faint">{c.startTime}</span>}
              </button>
            ))}
          </div>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onRowBulkAssign(rowMenuEmployee.id, "", false);
              setRowMenu(null);
            }}
            className="mt-1.5 flex w-full items-center gap-1.5 rounded border-t border-line px-1.5 pt-1.5 pb-1 text-xs text-danger hover:bg-danger/10"
          >
            <Eraser className="size-3.5" aria-hidden="true" />
            Clear this row
          </button>
        </div>
      )}

      {totalCount !== undefined && (
        <p className="px-1 text-xs text-ink-muted">
          Showing {employees.length} of {totalCount} employees{hasMore ? ". Scroll the table to load more." : "."}
        </p>
      )}
    </div>
  );
}
