/** SR Attendance Config types, shared by the server and the page. */

export type CheckInPlace = "ANYWHERE" | "FIXED_POINT" | "NEAR_OUTLET";
export type OutsideAction = "BLOCK" | "FLAG";
export type AutoCheckOut = "OFF" | "OUT_TIME" | "LAST_ACTIVITY";

export interface AttendanceConfigRow {
  id: string;
  officeId: string | null;
  officeName: string | null;
  designation: string | null;
  inTime: string;
  lateGraceMin: number;
  outTime: string;
  earlyLeaveGraceMin: number;
  halfDayAfter: string | null;
  absentAfter: string | null;
  minWorkHours: number | null;
  checkInPlace: CheckInPlace;
  latitude: number | null;
  longitude: number | null;
  radiusM: number | null;
  outsideAction: OutsideAction;
  maxAccuracyM: number | null;
  selfieOnCheckIn: boolean;
  selfieOnCheckOut: boolean;
  firstVisitWithinMin: number | null;
  autoCheckOut: AutoCheckOut;
  manualAllowed: boolean;
  manualNeedsApproval: boolean;
  isActive: boolean;
  actionBy: string;
  updatedAt: string;
}
