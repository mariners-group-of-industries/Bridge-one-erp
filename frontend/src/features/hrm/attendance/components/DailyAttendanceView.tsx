"use client";

import { useState, useMemo, useEffect } from "react";
import {
  FileText,
  CalendarDays,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  CalendarOff,
  Trash2,
} from "lucide-react";
import { AttendanceFilterBar } from "./AttendanceFilterBar";
import { AttendanceTable } from "./AttendanceTable";
import { AttendanceEditModal } from "./AttendanceEditModal";
import { AttendanceViewModal } from "./AttendanceViewModal";
import { CalendarInfoModal } from "@/features/hrm/calendar-assign/components/CalendarInfoModal";
import { useToast } from "@/components/ui/toast";
import { useSession } from "@/lib/auth/session";
import { hrmPaths } from "../../paths";
import type { AttendanceRecord, AttendanceFilterState, EmployeeOption } from "../types";

// Days are Dhaka days, so the server and the browser agree on "today".
const dhakaDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit" });
/** The page always opens on today's attendance (From and To = today). */
function defaultRange() {
  const today = dhakaDay.format(Date.now());
  return { fromDate: today, toDate: today };
}

interface DailyAttendanceViewProps {
  initialRecords: AttendanceRecord[];
  initialEmployees: EmployeeOption[];
}

export function DailyAttendanceView({
  initialRecords,
  initialEmployees,
}: DailyAttendanceViewProps) {
  const toast = useToast();
  // Viewing is the page permission; each change needs its own action (the server checks the same).
  const { can } = useSession();
  const canAdjust = can(hrmPaths.attendance, "create");
  const canWithdraw = can(hrmPaths.attendance, "delete");
  const canExport = can(hrmPaths.attendance, "view");

  const [records, setRecords] = useState<AttendanceRecord[]>(initialRecords);
  const [employees, setEmployees] = useState<EmployeeOption[]>(initialEmployees);
  const [calendars, setCalendars] = useState<string[]>([]);
  // The page loads today's attendance as soon as it opens.
  const [loading, setLoading] = useState(true);

  const [filters, setFilters] = useState<AttendanceFilterState>(() => ({
    ...defaultRange(),
    viewBy: "Employee",
    employeeId: "ALL",
    officeId: "ALL",
    department: "ALL",
    departmentSection: "ALL",
    designation: "ALL",
    status: "ALL",
    calendar: "ALL",
    pageSize: 50,
    page: 1,
  }));

  // Selected rows
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Modals state
  const [editingRecord, setEditingRecord] = useState<AttendanceRecord | null>(null);
  const [viewingRecord, setViewingRecord] = useState<AttendanceRecord | null>(null);
  const [calendarInfoOpen, setCalendarInfoOpen] = useState(false);
  const [selectedCalendarOffice, setSelectedCalendarOffice] = useState<string>("ALL");

  // Summary counts
  const stats = useMemo(() => {
    let present = 0;
    let late = 0;
    let absent = 0;
    let offday = 0;
    let holiday = 0;
    records.forEach((r) => {
      if (r.actualAttendance === "Present") present++;
      else if (r.actualAttendance === "Late") late++;
      else if (r.actualAttendance === "Absent") absent++;
      else if (r.actualAttendance === "Offday") offday++;
      else if (r.actualAttendance === "Holiday") holiday++;
    });
    return { total: records.length, present, late, absent, offday, holiday };
  }, [records]);

  // Handle Fetch on View button click
  const handleView = () => {
    setLoading(true);
    // New results start on the first page.
    setFilters((prev) => ({ ...prev, page: 1 }));
    void load(false);
  };

  // Fetches the records; state is only set once the response arrives.
  const load = async (quiet: boolean) => {
    try {
      const searchParams = new URLSearchParams();
      searchParams.set("fromDate", filters.fromDate);
      searchParams.set("toDate", filters.toDate);
      searchParams.set("viewBy", filters.viewBy);
      searchParams.set("employeeId", filters.employeeId);
      searchParams.set("officeId", filters.officeId);
      for (const key of ["department", "departmentSection", "designation"] as const) searchParams.set(key, filters[key] || "ALL");
      searchParams.set("status", filters.status);
      searchParams.set("calendar", filters.calendar || "ALL");
      searchParams.set("pageSize", String(filters.pageSize));
      searchParams.set("page", String(filters.page));

      const res = await fetch(`/api/hrm/attendance?${searchParams.toString()}`);
      const data = await res.json();

      if (data.success && Array.isArray(data.records)) {
        setRecords(data.records);
        if (data.employees) setEmployees(data.employees);
        if (Array.isArray(data.calendars)) setCalendars(data.calendars);
        if (quiet) {
          // First load when the page opens: the table speaks for itself.
        } else if (data.records.length > 0) {
          toast.success(`Loaded ${data.records.length} attendance records.`);
        } else {
          toast.info("No attendance records found.");
        }
      } else {
        toast.error(data.error || "Failed to load records");
      }
    } catch (err: any) {
      console.error(err);
      toast.error("Failed to fetch attendance data.");
    } finally {
      setLoading(false);
    }
  };

  // Load the default range when the page opens.
  useEffect(() => {
    void load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on open
  }, []);

  // Withdraw adjustments still waiting for HR approval (device punches stay)
  const handleClearAll = async () => {
    try {
      const res = await fetch("/api/hrm/attendance", { method: "DELETE" });
      const data = await res.json();
      if (res.ok && data.success) {
        setSelectedIds(new Set());
        toast.success(data.message || "Pending adjustments withdrawn.");
        void load(true);
      } else {
        toast.error(data?.error?.message || "Failed to withdraw pending adjustments.");
      }
    } catch {
      toast.error("Failed to withdraw pending adjustments.");
    }
  };

  // Row selection
  const handleToggleSelectAll = () => {
    if (records.length > 0 && records.every((r) => selectedIds.has(r.id))) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(records.map((r) => r.id)));
    }
  };

  const handleToggleSelectRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Save edit adjustment
  // Sends the adjustment to HR; the status changes only once it is approved.
  const handleSaveEdit = async (updated: { inTime: string; outTime: string; requestedStatus: string; remarks: string }): Promise<boolean> => {
    if (!editingRecord) return false;
    try {
      const res = await fetch("/api/hrm/attendance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employeeId: editingRecord.employeeId,
          date: editingRecord.date,
          originalStatus: editingRecord.actualAttendance,
          ...updated,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        toast.error(data?.error?.message || "Failed to submit the adjustment.");
        return false;
      }
      toast.success("Adjustment sent to HR for approval.");
      void load(true);
      return true;
    } catch {
      toast.error("Failed to submit the adjustment.");
      return false;
    }
  };

  // PDF Export / Print Handler
  const handleExportPdf = () => {
    window.print();
  };

  // Open Calendar Info Modal
  const handleOpenCalendarInfo = (calendarName: string) => {
    if (calendarName.includes("General-g") || calendarName.includes("Morning") || calendarName.includes("Evening")) {
      setSelectedCalendarOffice("MG Sirajganj Factory");
    } else if (calendarName.includes("Restaurant")) {
      setSelectedCalendarOffice("Marinozz");
    } else {
      setSelectedCalendarOffice("Dhaka Head Office");
    }
    setCalendarInfoOpen(true);
  };

  return (
    <div className="space-y-3 pb-12">
      {/* Top Bar matching screenshot: "Daily Attendance" tab & PDF button */}
      <div className="flex flex-wrap items-center justify-between border-b border-line bg-canvas/80 pt-1">
        <div className="flex items-center">
          <div className="relative border-b-2 border-primary bg-surface px-5 py-2 text-xs font-bold text-primary shadow-2xs">
            Daily Attendance
          </div>
        </div>

        <div className="flex items-center gap-2 pb-1.5">
          {canWithdraw && records.length > 0 && (
            <button
              type="button"
              onClick={handleClearAll}
              className="inline-flex items-center gap-1.5 h-7 px-3 rounded text-xs font-semibold text-rose-600 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-900/40 border border-rose-200 dark:border-rose-800 shadow-2xs transition-colors cursor-pointer"
              title="Withdraw all adjustments still waiting for HR approval"
            >
              <Trash2 className="size-3.5" />
              Withdraw Pending
            </button>
          )}

          {canExport && (
          <button
            type="button"
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 h-7 px-3 rounded text-xs font-semibold text-white bg-primary hover:bg-primary-hover shadow-xs transition-colors cursor-pointer"
            title="Download / Print Attendance PDF"
          >
            <FileText className="size-3.5" />
            PDF
          </button>
          )}
        </div>
      </div>


      {/* Filter Bar matching screenshot */}
      <AttendanceFilterBar
        filters={filters}
        onChange={(patch) => setFilters((prev) => ({ ...prev, ...patch }))}
        onView={handleView}
        employees={employees}
        calendars={calendars}
        loading={loading}
      />

      {/* Quick Status Stats Summary Pills */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <div className="flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-ink font-semibold shadow-2xs">
          <span>Total Days:</span>
          <span className="font-bold">{stats.total}</span>
        </div>
        <div className="flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-300 px-3 py-1 font-semibold">
          <CheckCircle2 className="size-3" />
          <span>Present:</span>
          <span>{stats.present}</span>
        </div>
        <div className="flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:border-amber-800 dark:text-amber-300 px-3 py-1 font-semibold">
          <AlertTriangle className="size-3" />
          <span>Late:</span>
          <span>{stats.late}</span>
        </div>
        <div className="flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 text-red-700 dark:bg-red-950/40 dark:border-red-800 dark:text-red-300 px-3 py-1 font-semibold">
          <XCircle className="size-3" />
          <span>Absent:</span>
          <span>{stats.absent}</span>
        </div>
        <div className="flex items-center gap-1.5 rounded-full border border-purple-200 bg-purple-50 text-purple-700 dark:bg-purple-950/40 dark:border-purple-800 dark:text-purple-300 px-3 py-1 font-semibold">
          <CalendarOff className="size-3" />
          <span>Offday:</span>
          <span>{stats.offday}</span>
        </div>
        <div className="flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:border-blue-800 dark:text-blue-300 px-3 py-1 font-semibold">
          <CalendarDays className="size-3" />
          <span>Holiday:</span>
          <span>{stats.holiday}</span>
        </div>
      </div>

      {/* 20-Column Data Table matching screenshot */}
      <AttendanceTable
        records={records}
        selectedIds={selectedIds}
        onToggleSelectAll={handleToggleSelectAll}
        onToggleSelectRow={handleToggleSelectRow}
        onEdit={canAdjust ? (rec) => setEditingRecord(rec) : undefined}
        onView={(rec) => setViewingRecord(rec)}
        onOpenCalendarInfo={handleOpenCalendarInfo}
      />

      {/* Manual Adjustment Modal */}
      <AttendanceEditModal
        record={editingRecord}
        open={canAdjust && Boolean(editingRecord)}
        onClose={() => setEditingRecord(null)}
        onSave={handleSaveEdit}
      />

      {/* View Detail Modal */}
      <AttendanceViewModal
        record={viewingRecord}
        open={Boolean(viewingRecord)}
        onClose={() => setViewingRecord(null)}
      />

      {/* Calendar Info Modal */}
      <CalendarInfoModal
        open={calendarInfoOpen}
        onClose={() => setCalendarInfoOpen(false)}
        defaultOffice={selectedCalendarOffice}
      />
    </div>
  );
}
