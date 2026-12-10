"use client";

import { useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { CalendarFilterSection } from "./CalendarFilterSection";
import { DynamicCalendarGrid, type LastActions } from "./DynamicCalendarGrid";
import { CalendarInfoModal } from "./CalendarInfoModal";
import { useToast } from "@/components/ui/toast";
import { apiRequest, errorMessage } from "@/lib/api/client";
import { useSession } from "@/lib/auth/session";
import { hrmPaths } from "../../paths";
import type { CalendarDefinition, EmployeeRosterItem, FilterState, RosterGridData } from "../types";
import type { CalendarAssignMeta } from "../services/calendar-assign.service";

interface DynamicCalendarViewProps {
  initialEmployees: EmployeeRosterItem[];
  initialOptions: CalendarAssignMeta;
}

interface PageResult {
  success: boolean;
  error?: string;
  employees: EmployeeRosterItem[];
  options?: CalendarAssignMeta;
  assignments?: RosterGridData;
  offDays?: Record<string, string[]>;
  lastActions?: LastActions;
  pagination?: { total: number; hasMore: boolean };
}

const PAGE_SIZE = 40;
/** isAssignAll loads every matching employee, this many per request. */
const ALL_PAGE_SIZE = 100;

export function DynamicCalendarView({ initialEmployees, initialOptions }: DynamicCalendarViewProps) {
  const toast = useToast();
  // Viewing is the page permission; saving assignments is Create (the server checks the same).
  const { can, user } = useSession();
  const canAssign = can(hrmPaths.calendarAssign, "create");

  const [employees, setEmployees] = useState<EmployeeRosterItem[]>(initialEmployees);
  const [options, setOptions] = useState<CalendarAssignMeta>(initialOptions);
  const [isLoading, setIsLoading] = useState(false);

  // Scroll pagination
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [totalCount, setTotalCount] = useState(initialEmployees.length);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasFiltered, setHasFiltered] = useState(initialEmployees.length > 0);

  // Filters (the current month by default)
  const [filter, setFilter] = useState<FilterState>(() => {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const last = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    return {
      offices: [],
      department: "",
      departmentSection: "",
      designation: "",
      employeeId: "",
      fromDate: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`,
      toDate: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(last)}`,
      isAssignAll: false,
    };
  });

  const [calendarInfoOpen, setCalendarInfoOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [unsavedChanges, setUnsavedChanges] = useState(0);

  // The days of the range.
  const dates = useMemo(() => {
    const list: { dateStr: string; dayNum: number; dayName: string; isWeekend: boolean }[] = [];
    if (!filter.fromDate || !filter.toDate) return list;
    const start = new Date(filter.fromDate);
    const end = new Date(filter.toDate);
    if (isNaN(start.getTime()) || isNaN(end.getTime()) || start > end) return list;
    const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    for (const current = new Date(start); current <= end; current.setDate(current.getDate() + 1)) {
      const dateStr = `${current.getFullYear()}-${String(current.getMonth() + 1).padStart(2, "0")}-${String(current.getDate()).padStart(2, "0")}`;
      list.push({ dateStr, dayNum: current.getDate(), dayName: dayNames[current.getDay()], isWeekend: current.getDay() === 5 });
    }
    return list;
  }, [filter.fromDate, filter.toDate]);

  // Loaded employees, narrowed by the filters on screen.
  const filteredEmployees = useMemo(
    () =>
      employees.filter((emp) => {
        if (filter.offices.length && !filter.offices.includes(emp.officeName)) return false;
        if (filter.department && emp.department !== filter.department) return false;
        if (filter.designation && emp.designation !== filter.designation) return false;
        if (filter.employeeId && emp.id !== filter.employeeId) return false;
        return true;
      }),
    [employees, filter],
  );

  // The days saved in the database for the loaded employees and range, as edited on screen.
  const [gridData, setGridData] = useState<RosterGridData>({});
  // Weekly off days per employee, from HR Governance › Off Day (Friday where an office has no rule).
  const [offDays, setOffDays] = useState<Record<string, string[]>>({});
  const [lastActions, setLastActions] = useState<LastActions>({});
  const isOffDay = (employeeId: string, dateStr: string) =>
    offDays[employeeId] ? offDays[employeeId].includes(dateStr) : new Date(`${dateStr}T00:00:00Z`).getUTCDay() === 5;

  const query = (pageNo: number, limit: number) => {
    const params = new URLSearchParams();
    for (const office of filter.offices) params.append("office", office);
    if (filter.department) params.set("department", filter.department);
    if (filter.designation) params.set("designation", filter.designation);
    if (filter.employeeId) params.set("employeeId", filter.employeeId);
    params.set("fromDate", filter.fromDate);
    params.set("toDate", filter.toDate);
    params.set("page", String(pageNo));
    params.set("limit", String(limit));
    return fetch(`/api/hrm/calendar-assign?${params.toString()}`).then((res) => res.json() as Promise<PageResult>);
  };

  // View: the first page, or every page with isAssignAll.
  const handleView = async () => {
    setIsLoading(true);
    setPage(1);
    try {
      const limit = filter.isAssignAll ? ALL_PAGE_SIZE : PAGE_SIZE;
      let data = await query(1, limit);
      if (!data.success || !Array.isArray(data.employees)) {
        toast.error(data.error || "Failed to load employees from database");
        return;
      }
      const all = { employees: [...data.employees], assignments: { ...data.assignments }, offDays: { ...data.offDays }, lastActions: { ...data.lastActions } };
      let pageNo = 1;
      while (filter.isAssignAll && data.pagination?.hasMore) {
        pageNo += 1;
        data = await query(pageNo, limit);
        if (!data.success || !Array.isArray(data.employees)) break;
        all.employees.push(...data.employees);
        Object.assign(all.assignments, data.assignments);
        Object.assign(all.offDays, data.offDays);
        Object.assign(all.lastActions, data.lastActions);
      }
      setEmployees(all.employees);
      setGridData(all.assignments);
      setOffDays(all.offDays);
      setLastActions(all.lastActions);
      setUnsavedChanges(0);
      setPage(pageNo);
      setHasMore(Boolean(data.pagination?.hasMore));
      setTotalCount(data.pagination?.total || all.employees.length);
      setHasFiltered(true);
      if (data.options) setOptions(data.options);
      if (all.employees.length === 0) toast.info("No employees found matching the selected filters.");
    } catch (err) {
      console.error(err);
      toast.error("Failed to load employees from database.");
    } finally {
      setIsLoading(false);
    }
  };

  // Scroll pagination: the next page.
  const handleLoadMore = async () => {
    if (isLoadingMore || !hasMore || isLoading) return;
    setIsLoadingMore(true);
    const nextPage = page + 1;
    try {
      const data = await query(nextPage, PAGE_SIZE);
      if (data.success && Array.isArray(data.employees)) {
        // Rows already on screen keep their edits.
        setGridData((prev) => ({ ...(data.assignments ?? {}), ...prev }));
        setOffDays((prev) => ({ ...prev, ...(data.offDays ?? {}) }));
        setLastActions((prev) => ({ ...prev, ...(data.lastActions ?? {}) }));
        setEmployees((prev) => {
          const existing = new Set(prev.map((e) => e.id));
          return [...prev, ...data.employees.filter((e) => !existing.has(e.id))];
        });
        setPage(nextPage);
        setHasMore(Boolean(data.pagination?.hasMore));
        setTotalCount(data.pagination?.total || 0);
      }
    } catch (err) {
      console.error("Failed to load more employees", err);
    } finally {
      setIsLoadingMore(false);
    }
  };

  const handleCellChange = (employeeId: string, dateStr: string, code: string) => {
    setGridData((prev) => ({ ...prev, [employeeId]: { ...(prev[employeeId] || {}), [dateStr]: code } }));
    setUnsavedChanges((c) => c + 1);
  };

  // Column assign: one date for every employee shown. An office's own calendar goes to that office's employees only.
  const handleColumnBulkAssign = (dateStr: string, calendar: CalendarDefinition) => {
    const shiftCode = calendar.shortCode;
    const targets = calendar.office === "All" ? filteredEmployees : filteredEmployees.filter((e) => e.officeName === calendar.office);
    const skipped = filteredEmployees.length - targets.length;
    if (targets.length === 0) {
      toast.error(filteredEmployees.length ? `None of these employees belong to ${calendar.office}.` : "No employees to assign.");
      return;
    }
    setGridData((prev) => {
      const next = { ...prev };
      for (const emp of targets) next[emp.id] = { ...(next[emp.id] || {}), [dateStr]: shiftCode };
      return next;
    });
    setUnsavedChanges((c) => c + 1);
    toast.success(
      `Assigned ${calendar.calendarName} for ${dateStr} to ${targets.length} employees.` + (skipped ? ` ${skipped} employee(s) outside ${calendar.office} were skipped.` : ""),
    );
  };

  // Row assign: one employee, every date of the range.
  const handleRowBulkAssign = (employeeId: string, shiftCode: string, skipOffDays: boolean) => {
    const emp = filteredEmployees.find((e) => e.id === employeeId);
    const targetDates = dates.filter((d) => !(skipOffDays && isOffDay(employeeId, d.dateStr)));
    if (!emp || targetDates.length === 0) return;
    setGridData((prev) => {
      const row = { ...(prev[employeeId] || {}) };
      for (const d of targetDates) {
        // Skipping also keeps holidays (HR Governance › Holidays show as HOL).
        if (skipOffDays && row[d.dateStr] === "HOL") continue;
        // "" clears the day.
        if (shiftCode) row[d.dateStr] = shiftCode;
        else delete row[d.dateStr];
      }
      return { ...prev, [employeeId]: row };
    });
    setUnsavedChanges((c) => c + 1);
    toast.success(shiftCode ? `Assigned shift [${shiftCode}] to ${emp.name} for ${targetDates.length} day(s).` : `Cleared ${emp.name}'s shifts for ${targetDates.length} day(s).`);
  };

  // Save: every shown employee and day is saved exactly as on screen (an empty cell clears the day).
  const handleSave = async () => {
    if (!dates.length) {
      toast.error("Choose a valid date range.");
      return;
    }
    setIsSaving(true);
    try {
      const assignments: RosterGridData = {};
      for (const emp of filteredEmployees) {
        assignments[emp.id] = Object.fromEntries(dates.map((d) => [d.dateStr, gridData[emp.id]?.[d.dateStr] ?? ""]));
      }
      const result = await apiRequest<{ saved: number; cleared: number }>("/api/hrm/calendar-assign", {
        method: "POST",
        body: JSON.stringify({ fromDate: filter.fromDate, toDate: filter.toDate, assignments }),
      });
      setUnsavedChanges(0);
      const at = new Date().toISOString();
      setLastActions((prev) => ({ ...prev, ...Object.fromEntries(filteredEmployees.map((e) => [e.id, { by: user?.name ?? null, at }])) }));
      toast.success(`Saved ${result.saved} calendar day(s) for ${filteredEmployees.length} employee(s).`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-4 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface px-4 py-3 shadow-xs">
        <h1 className="text-lg font-bold text-ink">Dynamic Calendar</h1>
        <div className="flex items-center gap-3">
          {unsavedChanges > 0 && <span className="text-xs font-medium text-warning">{unsavedChanges} unsaved change{unsavedChanges === 1 ? "" : "s"}</span>}
          {!canAssign && <span className="text-xs font-medium text-ink-muted">View only: you have no permission to assign calendars.</span>}
          {canAssign && (
            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving || filteredEmployees.length === 0}
              className="inline-flex h-10 items-center justify-center gap-1.5 rounded-md bg-primary px-5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSaving && <RefreshCw className="size-4 animate-spin" aria-hidden="true" />}
              {isSaving ? "Saving…" : "Save"}
            </button>
          )}
        </div>
      </div>

      <CalendarFilterSection
        filter={filter}
        onChange={(patch) => setFilter((prev) => ({ ...prev, ...patch }))}
        onView={handleView}
        onOpenCalendarInfo={() => setCalendarInfoOpen(true)}
        employees={employees}
        options={options}
        loading={isLoading}
      />

      <div className="rounded-lg border border-line bg-surface p-4 shadow-xs">
        {!hasFiltered ? (
          <p className="py-10 text-center text-sm text-ink-muted">
            Pick the offices, department, designation or employee above, then click <span className="font-semibold text-primary">View</span>.
          </p>
        ) : (
          <DynamicCalendarGrid
            readOnly={!canAssign}
            employees={filteredEmployees}
            dates={dates}
            gridData={gridData}
            lastActions={lastActions}
            onCellChange={handleCellChange}
            onColumnBulkAssign={handleColumnBulkAssign}
            onRowBulkAssign={handleRowBulkAssign}
            onLoadMore={handleLoadMore}
            isLoadingMore={isLoadingMore}
            hasMore={hasMore}
            totalCount={totalCount}
          />
        )}
      </div>

      <CalendarInfoModal open={calendarInfoOpen} onClose={() => setCalendarInfoOpen(false)} defaultOffice={filter.offices.length === 1 ? filter.offices[0] : "ALL"} />
    </div>
  );
}
