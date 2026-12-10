/** Attendance (Day Wise) types and labels, shared by the server and the page. */

/** In the order the report lists them. */
export const ATTENDANCE_STATUSES = ["ABSENT", "HALF_DAY", "LATE", "PRESENT", "NOT_IN_YET", "LEAVE", "OFF_DAY"] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export const STATUS_LABELS: Record<AttendanceStatus, string> = {
  PRESENT: "Present",
  LATE: "Late",
  HALF_DAY: "Half Day",
  ABSENT: "Absent",
  NOT_IN_YET: "Not In Yet",
  LEAVE: "Leave",
  OFF_DAY: "Off Day",
};

export type AttendanceFlag =
  | "OUT_OF_AREA"
  | "EARLY_LEAVE"
  | "SHORT_HOURS"
  | "NO_CHECK_OUT"
  | "AUTO_CHECK_OUT"
  | "LATE_FIRST_VISIT"
  | "NO_VISIT"
  | "WORKED_ON_OFF_DAY"
  | "WORKED_ON_LEAVE"
  | "MANUAL"
  | "MANUAL_PENDING";

export const FLAG_LABELS: Record<AttendanceFlag, string> = {
  OUT_OF_AREA: "Out of area",
  EARLY_LEAVE: "Early leave",
  SHORT_HOURS: "Short hours",
  NO_CHECK_OUT: "No check-out",
  AUTO_CHECK_OUT: "Auto check-out",
  LATE_FIRST_VISIT: "Late first visit",
  NO_VISIT: "No outlet visit",
  WORKED_ON_OFF_DAY: "Worked on off day",
  WORKED_ON_LEAVE: "Worked on leave",
  MANUAL: "Manual entry",
  MANUAL_PENDING: "Manual entry pending",
};

export interface ManualEntry {
  id: string;
  checkIn: string | null;
  checkOut: string | null;
  reason: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  requestedBy: string;
  requestedById: string | null;
  decidedBy: string | null;
  decisionNote: string | null;
}

export interface DayAttendanceRow {
  employeeId: string;
  code: string;
  name: string;
  designation: string | null;
  office: string;
  status: AttendanceStatus;
  flags: AttendanceFlag[];
  /** "HH:MM" (Dhaka): the phone's, or the approved manual entry's. */
  checkIn: string | null;
  checkOut: string | null;
  /** Minutes after In Time (null when on time). */
  lateMin: number | null;
  workMin: number | null;
  inTime: string;
  outTime: string | null;
  visits: number;
  hasConfig: boolean;
  manualAllowed: boolean;
  manual: ManualEntry | null;
}

export interface DayAttendance {
  date: string;
  rows: DayAttendanceRow[];
  counts: Record<AttendanceStatus, number>;
}
